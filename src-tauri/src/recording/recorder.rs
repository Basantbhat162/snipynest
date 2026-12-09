//! One recording, from Start to Stop, on its own thread.
//!
//! Each tick the thread takes the newest display picture (if the screen changed), cuts and
//! converts it on the GPU into the last-frame texture, and writes frames on a fixed grid
//! (30 or 60 a second), repeating the last frame while the screen is still. Every 100 ms it
//! writes the mixed sound up to 200 ms ago, so late audio packets still land in place.
use super::audio::{self, Shared, Source};
use super::capture::DisplayCapture;
use super::clock::{due_frame, sample_at, Clock, UNITS};
use super::d3d::{Converter, Gpu};
use super::highlight::{Highlighter, Mapping};
use super::input;
use super::encode::{self, Encoder, VideoSettings};
use super::mixer::{to_pcm16, Mixer, RATE};
use super::plan;
use super::ComGuard;
use crate::screen_capture::ScreenRect;
use parking_lot::Mutex;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;
use windows::core::HSTRING;
use windows::Win32::Foundation::{POINT, RECT};
use windows::Win32::Graphics::Direct3D11::{ID3D11Texture2D, D3D11_BOX, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_NV12};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_ABOVE_NORMAL};

/// Below this much free space the recording stops on its own and keeps what it has.
const MIN_FREE_BYTES: u64 = 500 * 1024 * 1024;
/// Sound is written up to this long ago, so late packets still find their place.
const AUDIO_DELAY: i64 = UNITS / 5;

#[derive(Clone, Debug)]
pub struct Options {
    /// The area to record, in physical desktop pixels.
    pub region: ScreenRect,
    pub fps: u32,
    pub high_quality: bool,
    pub system_audio: bool,
    pub mic: bool,
    pub cursor: bool,
    pub folder: PathBuf,
    /// Clicks and keys drawn into the video (ADR 0037); can change while recording.
    pub show_input: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Finished {
    pub path: PathBuf,
    pub width: u32,
    pub height: u32,
    pub duration_ms: u64,
    pub bytes: u64,
    #[serde(skip)]
    pub poster_png: Option<Vec<u8>>,
    pub software: bool,
    pub dropped_frames: u64,
    /// Why the recording stopped on its own, if it did.
    pub notice: Option<String>,
}

impl std::fmt::Debug for Finished {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Finished")
            .field("path", &self.path)
            .field("size", &(self.width, self.height))
            .field("duration_ms", &self.duration_ms)
            .field("bytes", &self.bytes)
            .field("poster_bytes", &self.poster_png.as_ref().map(Vec::len))
            .field("software", &self.software)
            .field("dropped_frames", &self.dropped_frames)
            .field("notice", &self.notice)
            .finish()
    }
}

#[derive(Clone, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub elapsed_ms: u64,
    pub paused: bool,
    pub software: bool,
    pub has_audio: bool,
    pub system_audio: bool,
    pub mic: bool,
    pub system_failed: bool,
    pub mic_failed: bool,
    pub dropped_frames: u64,
    pub running: bool,
    /// Clicks and keys are being drawn into the video.
    pub input: bool,
}

#[derive(Default)]
struct Control {
    stop: AtomicBool,
    discard: AtomicBool,
    pause: AtomicBool,
    system: Arc<AtomicBool>,
    mic: Arc<AtomicBool>,
    system_failed: Arc<AtomicBool>,
    mic_failed: Arc<AtomicBool>,
    elapsed_ms: AtomicU64,
    dropped: AtomicU64,
    software: AtomicBool,
    has_audio: AtomicBool,
    paused: AtomicBool,
    input: AtomicBool,
}

pub struct Recorder {
    control: Arc<Control>,
    worker: Option<JoinHandle<Result<Finished, String>>>,
}

/// 100 ns units on the performance counter, the clock Windows stamps frames and sound with.
pub fn now() -> i64 {
    let mut count = 0i64;
    let mut frequency = 1i64;
    unsafe {
        let _ = QueryPerformanceCounter(&mut count);
        let _ = QueryPerformanceFrequency(&mut frequency);
    }
    ((count as i128 * UNITS as i128) / frequency.max(1) as i128) as i64
}

fn monitor_at(region: ScreenRect) -> (HMONITOR, ScreenRect) {
    let center = POINT { x: region.x + region.width / 2, y: region.y + region.height / 2 };
    let monitor = unsafe { MonitorFromPoint(center, MONITOR_DEFAULTTONEAREST) };
    let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    unsafe {
        let _ = GetMonitorInfoW(monitor, &mut info);
    }
    let r = info.rcMonitor;
    (monitor, ScreenRect { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top })
}

/// The display's scale (1.0 at 100%), for sizes that look the same on every display.
fn display_scale(monitor: HMONITOR) -> f64 {
    let (mut x, mut y) = (96u32, 96u32);
    let ok = unsafe { windows_sys::Win32::UI::HiDpi::GetDpiForMonitor(monitor.0 as _, windows_sys::Win32::UI::HiDpi::MDT_EFFECTIVE_DPI, &mut x, &mut y) } == 0;
    if ok && x > 0 { x as f64 / 96.0 } else { 1.0 }
}

fn free_bytes(folder: &Path) -> Option<u64> {
    let mut free = 0u64;
    unsafe { GetDiskFreeSpaceExW(&HSTRING::from(folder.as_os_str()), Some(&mut free), None, None) }.ok()?;
    Some(free)
}

impl Recorder {
    /// Starts recording. Returns once the first picture is in (about one frame), or with the
    /// reason it couldn't start.
    pub fn start(options: Options) -> Result<Self, String> {
        let control = Arc::new(Control::default());
        control.system.store(options.system_audio, Ordering::SeqCst);
        control.mic.store(options.mic, Ordering::SeqCst);
        control.input.store(options.show_input, Ordering::SeqCst);
        let (ready, started) = mpsc::channel();
        let worker_control = control.clone();
        let worker = std::thread::Builder::new()
            .name("snipynest-recorder".into())
            .spawn(move || {
                let _com = ComGuard::new();
                unsafe {
                    let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
                }
                record(options, worker_control, ready)
            })
            .map_err(|error| error.to_string())?;
        match started.recv_timeout(Duration::from_secs(10)) {
            Ok(Ok(())) => Ok(Self { control, worker: Some(worker) }),
            Ok(Err(message)) => {
                let _ = worker.join();
                Err(message)
            }
            Err(_) => {
                control.discard.store(true, Ordering::SeqCst);
                control.stop.store(true, Ordering::SeqCst);
                Err("The screen didn't start recording. Try again.".into())
            }
        }
    }

    pub fn pause(&self, paused: bool) {
        self.control.pause.store(paused, Ordering::SeqCst);
    }

    /// Turns system sound and the mic on or off. Only works when the recording has a sound
    /// track (one of them was on at Start).
    pub fn set_sources(&self, system_audio: bool, mic: bool) {
        self.control.system.store(system_audio, Ordering::SeqCst);
        self.control.mic.store(mic, Ordering::SeqCst);
    }

    /// Shows or hides clicks and keys in the video from the next frame.
    pub fn set_input(&self, on: bool) {
        self.control.input.store(on, Ordering::SeqCst);
    }

    pub fn status(&self) -> Status {
        let c = &self.control;
        Status {
            elapsed_ms: c.elapsed_ms.load(Ordering::SeqCst),
            paused: c.paused.load(Ordering::SeqCst),
            software: c.software.load(Ordering::SeqCst),
            has_audio: c.has_audio.load(Ordering::SeqCst),
            system_audio: c.system.load(Ordering::SeqCst),
            mic: c.mic.load(Ordering::SeqCst),
            system_failed: c.system_failed.load(Ordering::SeqCst),
            mic_failed: c.mic_failed.load(Ordering::SeqCst),
            dropped_frames: c.dropped.load(Ordering::SeqCst),
            running: self.worker.as_ref().is_some_and(|worker| !worker.is_finished()),
            input: c.input.load(Ordering::SeqCst),
        }
    }

    /// Ends the recording and returns the finished file.
    pub fn stop(mut self) -> Result<Finished, String> {
        self.control.stop.store(true, Ordering::SeqCst);
        match self.worker.take() {
            Some(worker) => worker.join().unwrap_or_else(|_| Err("The recording stopped unexpectedly.".into())),
            None => Err("The recording has already ended.".into()),
        }
    }

    /// Ends the recording and deletes what was recorded.
    pub fn discard(mut self) {
        self.control.discard.store(true, Ordering::SeqCst);
        self.control.stop.store(true, Ordering::SeqCst);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        // Dropped without Stop (the app is closing): keep what was recorded.
        self.control.stop.store(true, Ordering::SeqCst);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

/// A small PNG of the first picture, for the Library and the toast.
fn poster(gpu: &Gpu, source: &ID3D11Texture2D, region: RECT) -> Option<Vec<u8>> {
    let (width, height) = ((region.right - region.left) as u32, (region.bottom - region.top) as u32);
    let staging = gpu.texture(width, height, DXGI_FORMAT_B8G8R8A8_UNORM, true).ok()?;
    let area = D3D11_BOX { left: region.left as u32, top: region.top as u32, front: 0, right: region.right as u32, bottom: region.bottom as u32, back: 1 };
    let mut bgra = Vec::with_capacity((width * height * 4) as usize);
    unsafe {
        gpu.context.CopySubresourceRegion(&staging, 0, 0, 0, 0, source, 0, Some(&area));
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        gpu.context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).ok()?;
        for row in 0..height as usize {
            let line = std::slice::from_raw_parts((mapped.pData as *const u8).add(row * mapped.RowPitch as usize), width as usize * 4);
            bgra.extend_from_slice(line);
        }
        gpu.context.Unmap(&staging, 0);
    }
    for pixel in bgra.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        pixel[3] = 255;
    }
    let image = image::RgbaImage::from_raw(width, height, bgra)?;
    let scale = (640.0 / width.max(height) as f32).min(1.0);
    let small = image::imageops::thumbnail(&image, ((width as f32 * scale) as u32).max(1), ((height as f32 * scale) as u32).max(1));
    let mut png = Vec::new();
    image::DynamicImage::ImageRgba8(small).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
    Some(png)
}

fn record(options: Options, control: Arc<Control>, ready: mpsc::Sender<Result<(), String>>) -> Result<Finished, String> {
    let fail = |message: String, ready: &mpsc::Sender<Result<(), String>>| {
        let _ = ready.send(Err(message.clone()));
        Err::<Finished, String>(message)
    };
    if !DisplayCapture::supported() {
        return fail("This version of Windows can't record the screen.".into(), &ready);
    }
    let (monitor, bounds) = monitor_at(options.region);
    let Some(region) = plan::region_on_monitor(options.region, bounds) else {
        return fail("Choose an area of at least 32 × 32 pixels on one display.".into(), &ready);
    };
    if std::fs::create_dir_all(&options.folder).is_err() {
        return fail(format!("SnipyNest can't save to {}.", options.folder.display()), &ready);
    }
    if free_bytes(&options.folder).is_some_and(|free| free < MIN_FREE_BYTES) {
        return fail("The disk is almost full. Free some space and try again.".into(), &ready);
    }
    let gpu = match Gpu::new() {
        Ok(gpu) => gpu,
        Err(_) => return fail("The graphics driver can't record the screen.".into(), &ready),
    };
    let fps = plan::frame_rate(options.fps);
    let capture = match DisplayCapture::start(&gpu, monitor, options.cursor, fps) {
        Ok(capture) => capture,
        Err(error) => return fail(format!("Windows didn't let SnipyNest record this display ({error})."), &ready),
    };
    // The capture is in the display's own pixels; the region was measured in desktop pixels.
    let (display_w, display_h) = capture.size();
    let sx = display_w as f64 / bounds.width.max(1) as f64;
    let sy = display_h as f64 / bounds.height.max(1) as f64;
    let source = RECT {
        left: (region.x as f64 * sx) as i32,
        top: (region.y as f64 * sy) as i32,
        right: ((region.x + region.width) as f64 * sx) as i32,
        bottom: ((region.y + region.height) as f64 * sy) as i32,
    };
    let audio_track = options.system_audio || options.mic;
    let id = uuid::Uuid::new_v4().to_string();
    let working = plan::working_name(&options.folder, &id);
    let region_size = ((source.right - source.left) as u32, (source.bottom - source.top) as u32);

    // A hardware encoder first; the software one if there is none or it refuses.
    let attempt = |software: bool| -> Result<(Encoder, Converter, (u32, u32)), String> {
        let size = plan::output_size(region_size.0, region_size.1, software);
        let settings = VideoSettings { width: size.0, height: size.1, fps, bitrate: plan::bitrate(size.0, size.1, fps, options.high_quality) };
        let encoder = Encoder::create(&working, &gpu, &settings, audio_track, !software).map_err(|error| error.to_string())?;
        let converter = Converter::new(&gpu, (display_w, display_h), size, fps).map_err(|error| error.to_string())?;
        Ok((encoder, converter, size))
    };
    let hardware = encode::hardware_encoder_available();
    let built = if hardware { attempt(false).or_else(|_| { let _ = std::fs::remove_file(&working); attempt(true) }) } else { attempt(true) };
    let (mut encoder, converter, size) = match built {
        Ok(built) => built,
        Err(error) => {
            let _ = std::fs::remove_file(&working);
            return fail(format!("The video encoder didn't start ({error})."), &ready);
        }
    };
    let software = !encoder.uses_hardware();
    control.software.store(software, Ordering::SeqCst);
    control.has_audio.store(encoder.has_audio(), Ordering::SeqCst);
    let last = match gpu.texture(size.0, size.1, DXGI_FORMAT_NV12, false) {
        Ok(texture) => texture,
        Err(error) => return fail(error.to_string(), &ready),
    };

    // The first picture starts the clock, so the video never begins with black frames.
    let started_waiting = std::time::Instant::now();
    let first = loop {
        if let Some(picture) = capture.latest() {
            break picture;
        }
        if started_waiting.elapsed() > Duration::from_secs(3) {
            let _ = std::fs::remove_file(&working);
            return fail("The display didn't send a picture. Try again.".into(), &ready);
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    if let Err(error) = converter.convert(&first.texture, source, &last) {
        return fail(error.to_string(), &ready);
    }
    let poster_png = poster(&gpu, &first.texture, source);
    // Clicks and keys: the hooks run only while the switch is on; the drawing surface is
    // made the first time it is on (here when it is on at Start) and kept until Stop.
    let mapping = Mapping { display_x: bounds.x, display_y: bounds.y, sx, sy, left: source.left, top: source.top };
    let scale = display_scale(monitor) as f32 * sx as f32;
    let animate = input::animations_on();
    let mut highlighter: Option<Highlighter> = None;
    if options.show_input {
        highlighter = Highlighter::new(&gpu, region_size, mapping, scale).ok();
        if let Some(highlighter) = &highlighter {
            highlighter.keep(&gpu, &first.texture, source);
        }
    }
    drop(first);

    let shared = Arc::new(Shared { clock: Mutex::new(Clock::new(now())), mixer: Mutex::new(Mixer::new(2)), stop: AtomicBool::new(false) });
    let _ = ready.send(Ok(()));

    // Sound sources run only while their switch is on.
    struct Live {
        running: Arc<AtomicBool>,
        thread: JoinHandle<()>,
    }
    let mut live: [Option<Live>; 2] = [None, None];
    let mut finished_threads = Vec::new();
    let frame_units = UNITS / fps as i64;
    let mut next_frame = 0u64;
    let mut audio_written = 0i64;
    let mut last_audio = 0i64;
    let mut last_disk_check = now();
    let mut notice = None;
    let mut failure = None;
    let mut hooks: Option<input::Hooks> = None;
    // The last frame handed to the encoder has rings or a label on it.
    let mut drawn = false;

    while !control.stop.load(Ordering::SeqCst) {
        let tick = now();
        {
            let mut clock = shared.clock.lock();
            let wanted = control.pause.load(Ordering::SeqCst);
            if wanted && !clock.is_paused() {
                clock.pause(tick);
            } else if !wanted && clock.is_paused() {
                clock.resume(tick);
            }
            control.paused.store(clock.is_paused(), Ordering::SeqCst);
            control.elapsed_ms.store((clock.elapsed(tick) / 10_000) as u64, Ordering::SeqCst);
        }
        if encoder.has_audio() {
            for (slot, source, wanted, failed) in [
                (0usize, Source::System, &control.system, &control.system_failed),
                (1usize, Source::Mic, &control.mic, &control.mic_failed),
            ] {
                let on = wanted.load(Ordering::SeqCst);
                if !on {
                    // Turning a source off and on again tries a device that failed once more.
                    failed.store(false, Ordering::SeqCst);
                }
                match (&live[slot], on) {
                    (None, true) if !failed.load(Ordering::SeqCst) => {
                        let running = Arc::new(AtomicBool::new(true));
                        let thread = audio::spawn(source, shared.clone(), running.clone(), failed.clone());
                        live[slot] = Some(Live { running, thread });
                    }
                    (Some(_), false) => {
                        if let Some(old) = live[slot].take() {
                            old.running.store(false, Ordering::SeqCst);
                            finished_threads.push(old.thread);
                        }
                    }
                    _ => {}
                }
            }
        }

        let input_on = control.input.load(Ordering::SeqCst);
        if input_on && hooks.is_none() {
            if highlighter.is_none() {
                // Turned on while recording: drawing starts with the next picture (moving the
                // pointer sends one), which becomes its clean copy.
                highlighter = Highlighter::new(&gpu, region_size, mapping, scale).ok();
            }
            hooks = if highlighter.is_some() { input::Hooks::start() } else { None };
            if hooks.is_none() {
                // No hooks (or no drawing surface): the switch goes back off.
                control.input.store(false, Ordering::SeqCst);
            }
        } else if !input_on && hooks.is_some() {
            hooks = None;
        }

        if let Some(picture) = capture.latest() {
            if (picture.width, picture.height) != (display_w, display_h) {
                notice = Some("Recording stopped: the display's resolution changed.".to_string());
                break;
            }
            if let Err(error) = converter.convert(&picture.texture, source, &last) {
                failure = Some(format!("convert: {error}"));
                break;
            }
            if let Some(highlighter) = &highlighter {
                highlighter.keep(&gpu, &picture.texture, source);
            }
            drawn = false;
        }

        let media = shared.clock.lock().media_time(tick);
        if let Some(media) = media {
            let (due, skipped) = due_frame(media, next_frame, frame_units);
            if let Some(index) = due {
                control.dropped.fetch_add(skipped, Ordering::SeqCst);
                if let Some(highlighter) = highlighter.as_ref().filter(|highlighter| highlighter.has_picture()) {
                    let shapes = match &hooks {
                        Some(hooks) => hooks.state.lock().shapes(tick / 10_000, animate),
                        None => Default::default(),
                    };
                    let result = if !shapes.is_empty() {
                        drawn = true;
                        highlighter.draw(&gpu, &shapes).and_then(|_| converter.convert(&highlighter.canvas, highlighter.area(), &last))
                    } else if drawn {
                        // The last ring or label has gone: back to the clean picture.
                        drawn = false;
                        converter.convert(&highlighter.base, highlighter.area(), &last)
                    } else {
                        Ok(())
                    };
                    if let Err(error) = result {
                        failure = Some(format!("clicks and keys: {error}"));
                        break;
                    }
                }
                match encoder.write_frame(&gpu, &last, index) {
                    Ok(true) => {}
                    Ok(false) => {
                        control.dropped.fetch_add(1, Ordering::SeqCst);
                    }
                    Err(error) => {
                        failure = Some(format!("frame: {error}"));
                        break;
                    }
                }
                next_frame = index + 1;
            }
            if encoder.has_audio() && tick - last_audio >= UNITS / 10 {
                last_audio = tick;
                let until = sample_at((media - AUDIO_DELAY).max(0), RATE);
                let mixed = shared.mixer.lock().take_until(until);
                if !mixed.is_empty() {
                    if let Err(error) = encoder.write_audio(&to_pcm16(&mixed), audio_written) {
                        failure = Some(error.to_string());
                        break;
                    }
                    audio_written = until;
                }
            }
        }

        if tick - last_disk_check > 5 * UNITS {
            last_disk_check = tick;
            if free_bytes(&options.folder).is_some_and(|free| free < MIN_FREE_BYTES) {
                notice = Some("Recording stopped: the disk is almost full.".to_string());
                break;
            }
        }

        // Sleep until the next frame is due, at most 15 ms so pause and stop answer quickly.
        let wait = match media {
            Some(media) => ((next_frame as i64 * frame_units - media) / 10_000).clamp(1, 15),
            None => 15,
        };
        std::thread::sleep(Duration::from_millis(wait as u64));
    }

    drop(hooks);
    drop(highlighter);
    shared.stop.store(true, Ordering::SeqCst);
    for slot in live.iter_mut() {
        if let Some(old) = slot.take() {
            finished_threads.push(old.thread);
        }
    }
    for thread in finished_threads {
        let _ = thread.join();
    }
    drop(capture);

    if control.discard.load(Ordering::SeqCst) {
        drop(encoder);
        let _ = std::fs::remove_file(&working);
        return Err("Discarded".into());
    }
    if encoder.has_audio() && failure.is_none() {
        let until = sample_at(next_frame as i64 * frame_units, RATE);
        let mixed = shared.mixer.lock().take_until(until);
        let _ = encoder.write_audio(&to_pcm16(&mixed), audio_written);
    }
    let finalized = encoder.finish();
    if next_frame == 0 {
        let _ = std::fs::remove_file(&working);
        return Err(failure.unwrap_or_else(|| "Nothing was recorded.".into()));
    }
    if let Err(error) = finalized {
        failure.get_or_insert(error.to_string());
    }
    let stamp = chrono::Local::now().format("%Y-%m-%d %H-%M-%S").to_string();
    let path = plan::file_name(&options.folder, &stamp, |path| path.exists());
    finish_file(&working, &path)?;
    let bytes = std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
    let duration_ms = (next_frame as i64 * frame_units / 10_000) as u64;
    if let Some(error) = failure {
        notice.get_or_insert(format!("Recording stopped early: {error}"));
    }
    Ok(Finished { path, width: size.0, height: size.1, duration_ms, bytes, poster_png, software, dropped_frames: control.dropped.load(Ordering::SeqCst), notice })
}

/// Turns the working file into the final MP4: copied into a normal MP4 when that works, or
/// kept as it is (fragmented MP4, which plays everywhere SnipyNest's editor and browsers do).
pub fn finish_file(working: &Path, path: &Path) -> Result<(), String> {
    match encode::finish_mp4(working, path) {
        Ok(_) => {
            let _ = std::fs::remove_file(working);
            Ok(())
        }
        Err(_) => {
            let _ = std::fs::remove_file(path);
            std::fs::rename(working, path).map_err(|error| error.to_string())
        }
    }
}

/// Finishes recordings left behind by a crash or power loss. Returns the files it saved.
pub fn recover(folder: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(folder) else { return Vec::new() };
    let leftovers: Vec<PathBuf> = entries
        .flatten()
        .filter(|entry| entry.file_name().to_str().is_some_and(plan::is_working_file))
        .map(|entry| entry.path())
        .collect();
    if leftovers.is_empty() {
        return Vec::new();
    }
    let _com = ComGuard::new();
    let mut saved = Vec::new();
    for working in leftovers {
        let modified = std::fs::metadata(&working).and_then(|meta| meta.modified()).ok();
        let stamp = modified.map(chrono::DateTime::<chrono::Local>::from).unwrap_or_else(chrono::Local::now).format("%Y-%m-%d %H-%M-%S").to_string();
        let path = plan::file_name(folder, &stamp, |path| path.exists());
        // An empty or unreadable leftover is removed.
        if std::fs::metadata(&working).map(|meta| meta.len()).unwrap_or(0) == 0 {
            let _ = std::fs::remove_file(&working);
            continue;
        }
        if finish_file(&working, &path).is_ok() {
            saved.push(path);
        }
    }
    saved
}

#[cfg(test)]
mod tests {
    use super::*;

    fn primary() -> ScreenRect {
        let desktop = crate::screen_capture::desktop_rect().expect("desktop");
        let monitors = crate::screen_capture::desktop_monitors(desktop);
        monitors.iter().copied().find(|m| m.x <= 0 && 0 < m.x + m.width && m.y <= 0 && 0 < m.y + m.height).or(monitors.first().copied()).expect("a display")
    }

    fn folder() -> PathBuf {
        std::env::temp_dir().join(format!("snipynest-recording-{}", uuid::Uuid::new_v4()))
    }

    /// Records 640 x 360 in the middle of the main display with clicks and keys on, adds a held
    /// left click in the middle and Ctrl+C (straight into the hooks' state, so the real mouse
    /// and keyboard are untouched), then decodes the last frame of the MP4: the amber ring and
    /// the dark label are in the video.
    #[test]
    #[ignore = "records the real screen; run on a desktop session"]
    fn clicks_and_keys_end_up_in_the_video() {
        let screen = primary();
        let region = ScreenRect { x: screen.x + screen.width / 2 - 320, y: screen.y + screen.height / 2 - 180, width: 640, height: 360 };
        let folder = folder();
        let recorder = Recorder::start(Options { region, fps: 30, high_quality: true, system_audio: false, mic: false, cursor: false, folder: folder.clone(), show_input: true }).expect("start");
        std::thread::sleep(Duration::from_millis(500));
        let state = input::ACTIVE.lock().clone().expect("the hooks started");
        let (cx, cy) = (region.x + 320, region.y + 180);
        {
            let mut state = state.lock();
            let at = now() / 10_000;
            state.mouse(input::Button::Left, true, cx, cy, at);
            state.key(0xA2, true, false, at);
            state.key(0x43, true, false, at);
            state.key(0x43, false, false, at + 1);
            state.key(0xA2, false, false, at + 2);
        }
        std::thread::sleep(Duration::from_millis(900));
        assert!(recorder.status().input);
        let finished = recorder.stop().expect("stop");
        let _com = ComGuard::new();
        let (width, height, bgra) = encode::frame_at(&finished.path, (finished.duration_ms as i64 - 150) * 10_000).expect("a decoded frame");
        assert_eq!((width, height), (640, 360));
        let pixel = |x: u32, y: u32| { let i = ((y * width + x) * 4) as usize; (bgra[i + 2] as i32, bgra[i + 1] as i32, bgra[i] as i32) };
        let scale = display_scale(monitor_at(region).0) as f32;
        let radius = (18.0 * scale).round() as i32;
        let amber = (-2..=2).flat_map(|d| [pixel((320 + radius + d) as u32, 180), pixel((320 - radius + d) as u32, 180)]).filter(|(r, g, b)| *r > 190 && *g > 130 && *b < 110).count();
        assert!(amber >= 2, "the ring's amber stroke at radius {radius}: {:?}", (-2..=2).map(|d| pixel((320 + radius + d) as u32, 180)).collect::<Vec<_>>());
        let dark = (200..440).filter(|x| { let (r, g, b) = pixel(*x, height - 30); r < 70 && g < 70 && b < 70 }).count();
        let white = (200..440).filter(|x| { let (r, g, b) = pixel(*x, height - 34); r > 200 && g > 200 && b > 200 }).count();
        assert!(dark > 20, "the dark label near the bottom: {dark} dark pixels");
        assert!(white > 0 || dark > 60, "label text or a wide label: {white} white pixels");
        let _ = std::fs::remove_dir_all(folder);
    }

    /// Records the main display for 3 s, pauses for 1 s in the middle, and reads the file back.
    #[test]
    #[ignore = "records the real screen; run on a desktop session"]
    fn records_the_main_display_into_an_mp4_that_reads_back() {
        let folder = folder();
        let display = primary();
        let region = ScreenRect { x: display.x + 100, y: display.y + 100, width: 641, height: 361 };
        let recorder = Recorder::start(Options { region, fps: 30, high_quality: false, system_audio: false, mic: false, cursor: true, folder: folder.clone(), show_input: false }).expect("start");
        std::thread::sleep(Duration::from_millis(1500));
        recorder.pause(true);
        std::thread::sleep(Duration::from_millis(1000));
        let paused = recorder.status();
        assert!(paused.running, "ended early: {:?}", recorder.stop());
        assert!(paused.paused);
        recorder.pause(false);
        std::thread::sleep(Duration::from_millis(1500));
        let finished = recorder.stop().expect("stop");
        let _com = ComGuard::new();
        let (width, height, fps) = encode::video_format(&finished.path).expect("format");
        let length = encode::duration(&finished.path).expect("duration");
        eprintln!("{finished:?} format {width}x{height}@{fps} length {} ms", length / 10_000);
        assert_eq!((width, height, fps), (640, 360, 30));
        assert!((2_800..=3_400).contains(&(length / 10_000)), "about 3 s without the pause: {} ms", length / 10_000);
        assert!(finished.poster_png.is_some());
        assert!(std::fs::read_dir(&folder).unwrap().flatten().all(|entry| !plan::is_working_file(entry.file_name().to_str().unwrap())), "no working file left");
        let _ = std::fs::remove_dir_all(folder);
    }

    /// With system sound on, the file has a sound track and still reads back.
    #[test]
    #[ignore = "records the real screen and sound; run on a desktop session"]
    fn records_with_system_sound() {
        let folder = folder();
        let display = primary();
        let region = ScreenRect { x: display.x, y: display.y, width: display.width, height: display.height };
        let recorder = Recorder::start(Options { region, fps: 60, high_quality: false, system_audio: true, mic: false, cursor: true, folder: folder.clone(), show_input: false }).expect("start");
        std::thread::sleep(Duration::from_millis(2000));
        let status = recorder.status();
        let finished = recorder.stop().expect("stop");
        let _com = ComGuard::new();
        let length = encode::duration(&finished.path).expect("duration");
        eprintln!("{status:?}
{finished:?} length {} ms", length / 10_000);
        assert!(status.has_audio);
        assert!((1_800..=2_400).contains(&(length / 10_000)));
        let _ = std::fs::remove_dir_all(folder);
    }

    /// The child half of the crash test: records until the parent kills the process.
    #[test]
    #[ignore = "started by a_recording_cut_off_by_a_crash_is_recovered"]
    fn recording_until_killed() {
        let Some(folder) = std::env::var_os("SNIPYNEST_CRASH_FOLDER") else { return };
        let display = primary();
        let region = ScreenRect { x: display.x, y: display.y, width: 640, height: 360 };
        let _recorder = Recorder::start(Options { region, fps: 30, high_quality: false, system_audio: true, mic: false, cursor: true, folder: PathBuf::from(folder), show_input: false }).expect("start");
        eprintln!("recording");
        std::thread::sleep(Duration::from_secs(60));
    }

    /// Kills a process 4 s into a recording, as a crash or power cut would, and checks that
    /// the next start turns what was written into a playable MP4.
    #[test]
    #[ignore = "records the real screen; run on a desktop session"]
    fn a_recording_cut_off_by_a_crash_is_recovered() {
        let folder = folder();
        std::fs::create_dir_all(&folder).unwrap();
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--ignored", "--exact", "recording::recorder::tests::recording_until_killed", "--nocapture"])
            .env("SNIPYNEST_CRASH_FOLDER", &folder)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        std::thread::sleep(Duration::from_secs(5));
        child.kill().unwrap();
        let _ = child.wait();
        let leftovers: Vec<_> = std::fs::read_dir(&folder).unwrap().flatten().map(|entry| entry.file_name()).collect();
        eprintln!("left after the crash: {leftovers:?}");
        let saved = recover(&folder);
        assert_eq!(saved.len(), 1, "one recording recovered");
        let _com = ComGuard::new();
        let length = encode::duration(&saved[0]).unwrap_or(0) / 10_000;
        let format = encode::video_format(&saved[0]);
        eprintln!("recovered {:?}: {format:?} {length} ms", saved[0]);
        assert!(length >= 1_000, "at least a second kept: {length} ms");
        assert_eq!(format.ok(), Some((640, 360, 30)));
        assert!(recover(&folder).is_empty(), "nothing left to recover");
        let _ = std::fs::remove_dir_all(folder);
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn QueryProcessCycleTime(process: windows::Win32::Foundation::HANDLE, cycles: *mut u64) -> i32;
        fn QueryThreadCycleTime(thread: windows::Win32::Foundation::HANDLE, cycles: *mut u64) -> i32;
    }

    /// CPU cycles used by this process so far. Counted cycles, unlike the process times
    /// Task Manager samples on clock ticks, include threads that wake briefly and sleep.
    fn process_cycles() -> u64 {
        let mut cycles = 0;
        unsafe { QueryProcessCycleTime(windows::Win32::System::Threading::GetCurrentProcess(), &mut cycles) };
        cycles
    }

    /// Cycles one busy core runs in a second, measured by spinning for 300 ms.
    fn cycles_per_second() -> f64 {
        let thread = unsafe { windows::Win32::System::Threading::GetCurrentThread() };
        let (mut before, mut after) = (0u64, 0u64);
        let started = std::time::Instant::now();
        unsafe { QueryThreadCycleTime(thread, &mut before) };
        while started.elapsed() < Duration::from_millis(300) {
            std::hint::spin_loop();
        }
        unsafe { QueryThreadCycleTime(thread, &mut after) };
        (after - before) as f64 / started.elapsed().as_secs_f64()
    }

    /// Records the whole main display for 10 s and prints the recorder's share of the CPU.
    /// Run with --release; the numbers go in docs/VERIFICATION.md.
    #[test]
    #[ignore = "a measurement; run with --release on a desktop session"]
    fn measure_the_recorders_cpu_use() {
        let display = primary();
        let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1) as f64;
        let core = cycles_per_second();
        let (cycles, wall) = (process_cycles(), std::time::Instant::now());
        std::thread::sleep(Duration::from_secs(5));
        let idle = (process_cycles() - cycles) as f64 / core / wall.elapsed().as_secs_f64();
        eprintln!("not recording: {:.2}% of one core", idle * 100.0);
        // (fps, system sound, clicks and keys on, a click and Ctrl+C every 300 ms)
        for (fps, sound, input, pressing) in [(30, false, false, false), (30, true, false, false), (60, true, false, false), (30, false, true, false), (30, false, true, true)] {
            let folder = folder();
            let options = Options { region: display, fps, high_quality: false, system_audio: sound, mic: false, cursor: true, folder: folder.clone(), show_input: input };
            let starting = std::time::Instant::now();
            let recorder = Recorder::start(options).expect("start");
            let start_ms = starting.elapsed().as_millis();
            let presses = Arc::new(AtomicBool::new(pressing));
            let presser = {
                let presses = presses.clone();
                let state = if pressing { input::ACTIVE.lock().clone() } else { None };
                std::thread::spawn(move || {
                    let mut step = 0;
                    while presses.load(Ordering::SeqCst) {
                        if let Some(state) = &state {
                            let mut state = state.lock();
                            let at = now() / 10_000;
                            let (x, y) = (display.x + 200 + (step % 10) * 80, display.y + 300);
                            state.mouse(input::Button::Left, true, x, y, at);
                            state.mouse(input::Button::Left, false, x, y, at + 120);
                            state.key(0xA2, true, false, at);
                            state.key(0x43, true, false, at);
                            state.key(0x43, false, false, at + 1);
                            state.key(0xA2, false, false, at + 2);
                        }
                        step += 1;
                        std::thread::sleep(Duration::from_millis(300));
                    }
                })
            };
            let (cycles, wall) = (process_cycles(), std::time::Instant::now());
            std::thread::sleep(Duration::from_secs(10));
            let busy = (process_cycles() - cycles) as f64 / core / wall.elapsed().as_secs_f64();
            presses.store(false, Ordering::SeqCst);
            let _ = presser.join();
            let started = std::time::Instant::now();
            let finished = recorder.stop().expect("stop");
            eprintln!(
                "{}x{} {fps} fps sound={sound} clicks_and_keys={input} pressing={pressing}: {:.1}% of one core, {:.2}% of all {threads} threads; dropped {}; start to first frame {start_ms} ms; stop to file {} ms; {:.1} MB/min",
                finished.width,
                finished.height,
                busy * 100.0,
                busy * 100.0 / threads,
                finished.dropped_frames,
                started.elapsed().as_millis(),
                finished.bytes as f64 / 1_048_576.0 * 60_000.0 / finished.duration_ms.max(1) as f64,
            );
            let _ = std::fs::remove_dir_all(folder);
        }
    }

    #[test]
    fn an_empty_leftover_is_removed_and_nothing_else_is_touched() {
        let folder = folder();
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(".recording-empty.mp4"), b"").unwrap();
        std::fs::write(folder.join("SnipyNest 2026-01-01 10-00-00.mp4"), b"kept").unwrap();
        assert!(recover(&folder).is_empty());
        let names: Vec<_> = std::fs::read_dir(&folder).unwrap().flatten().map(|entry| entry.file_name().into_string().unwrap()).collect();
        assert_eq!(names, vec!["SnipyNest 2026-01-01 10-00-00.mp4".to_string()]);
        let _ = std::fs::remove_dir_all(folder);
    }

    #[test]
    fn a_region_off_every_display_is_refused_before_anything_starts() {
        let error = Recorder::start(Options { region: ScreenRect { x: 0, y: 0, width: 10, height: 10 }, fps: 30, high_quality: false, system_audio: false, mic: false, cursor: true, folder: folder(), show_input: false }).err();
        assert!(error.is_some_and(|message| message.contains("32") || message.contains("Windows")));
    }
}
