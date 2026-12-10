//! Export: an edited copy of a video (ADR 0038). Media Foundation decodes the original (on
//! the graphics card when it can), the GPU video processor cuts out the crop and scales it,
//! and the same H.264/AAC encoder as recording writes a normal MP4. Kept parts are joined
//! frame-exact; the sound is cut to the same times sample by sample. The original file is
//! only read.
use super::d3d::{Converter, Gpu};
use super::edit::ExportPlan;
use super::encode::{self, Encoder, VideoSettings, AUDIO_RATE};
use super::plan;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use windows::core::{Interface, GUID, HSTRING};
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct3D11::{ID3D11Texture2D, D3D11_TEXTURE2D_DESC};
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;

pub const CANCELLED: &str = "Export cancelled.";
const UNITS: i64 = super::clock::UNITS;
const VIDEO: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
const AUDIO: u32 = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
/// At most one second of silence is written at a time.
const SILENCE_CHUNK: i64 = AUDIO_RATE as i64;

/// What an export needs to know about the original.
#[derive(Debug, Clone, Copy)]
pub struct Source {
    pub size: (u32, u32),
    pub fps: u32,
    pub duration_ms: u64,
}

enum Failure {
    /// The decoder handed over frames in memory instead of on the graphics card.
    NeedsCpu,
    Message(String),
}

impl From<windows::core::Error> for Failure {
    fn from(error: windows::core::Error) -> Self {
        Failure::Message(error.to_string())
    }
}

impl From<Failure> for String {
    fn from(failure: Failure) -> Self {
        match failure {
            Failure::NeedsCpu => "The video decoder stopped unexpectedly.".into(),
            Failure::Message(message) => message,
        }
    }
}

fn attributes(count: u32) -> windows::core::Result<IMFAttributes> {
    let mut attributes = None;
    unsafe { MFCreateAttributes(&mut attributes, count)? };
    attributes.ok_or_else(windows::core::Error::empty)
}

/// The original's picture size, frame rate and length. Needs COM and Media Foundation.
pub fn probe(path: &Path) -> Result<Source, String> {
    let unreadable = |_| "SnipyNest can't read this video. It may be damaged or in a format Windows can't open.".to_string();
    let (width, height, fps) = encode::video_format(path).map_err(unreadable)?;
    let duration = encode::duration(path).map_err(unreadable)?;
    Ok(Source { size: (width, height), fps: if fps == 0 { 30 } else { fps.min(60) }, duration_ms: (duration / 10_000).max(0) as u64 })
}

/// Writes the edited copy of `source` to `target`. `hardware`: encode on the graphics card.
/// On an error or Cancel `target` may be left half written; the caller removes it.
pub fn export(source: &Path, target: &Path, plan: &ExportPlan, fps: u32, hardware: bool, cancel: &AtomicBool, progress: &mut dyn FnMut(f64)) -> Result<(), String> {
    match run(source, target, plan, fps, hardware, true, cancel, progress) {
        Err(Failure::NeedsCpu) => {
            let _ = std::fs::remove_file(target);
            run(source, target, plan, fps, hardware, false, cancel, progress).map_err(String::from)
        }
        result => result.map_err(String::from),
    }
}

fn device_manager(gpu: &Gpu) -> windows::core::Result<IMFDXGIDeviceManager> {
    let mut token = 0u32;
    let mut manager = None;
    unsafe { MFCreateDXGIDeviceManager(&mut token, &mut manager)? };
    let manager = manager.ok_or_else(windows::core::Error::empty)?;
    unsafe { manager.ResetDevice(&gpu.device, token)? };
    Ok(manager)
}

/// A reader for the first video stream: NV12 on the graphics card, or BGRA in memory.
fn open_video(path: &Path, manager: Option<&IMFDXGIDeviceManager>) -> windows::core::Result<IMFSourceReader> {
    let attrs = attributes(3)?;
    unsafe {
        match manager {
            Some(manager) => {
                attrs.SetUnknown(&MF_SOURCE_READER_D3D_MANAGER, manager)?;
                attrs.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, 1)?;
            }
            None => attrs.SetUINT32(&MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1)?,
        }
        let reader = MFCreateSourceReaderFromURL(&HSTRING::from(path.as_os_str()), &attrs)?;
        reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false)?;
        reader.SetStreamSelection(VIDEO, true)?;
        let wanted = MFCreateMediaType()?;
        wanted.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        wanted.SetGUID(&MF_MT_SUBTYPE, if manager.is_some() { &MFVideoFormat_NV12 } else { &MFVideoFormat_RGB32 })?;
        reader.SetCurrentMediaType(VIDEO, None, &wanted)?;
        Ok(reader)
    }
}

/// A reader for the first sound stream as 48 kHz 16-bit stereo, or none when the video has
/// no sound (or sound Windows can't decode).
fn open_audio(path: &Path) -> Option<IMFSourceReader> {
    unsafe {
        let reader = MFCreateSourceReaderFromURL(&HSTRING::from(path.as_os_str()), None).ok()?;
        reader.GetNativeMediaType(AUDIO, 0).ok()?;
        reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false).ok()?;
        reader.SetStreamSelection(AUDIO, true).ok()?;
        let wanted = MFCreateMediaType().ok()?;
        wanted.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio).ok()?;
        wanted.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_PCM).ok()?;
        wanted.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16).ok()?;
        wanted.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, AUDIO_RATE).ok()?;
        wanted.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2).ok()?;
        wanted.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 4).ok()?;
        wanted.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, AUDIO_RATE * 4).ok()?;
        reader.SetCurrentMediaType(AUDIO, None, &wanted).ok()?;
        Some(reader)
    }
}

/// Whether the original has a sound track.
pub fn has_audio(path: &Path) -> bool {
    unsafe { MFCreateSourceReaderFromURL(&HSTRING::from(path.as_os_str()), None).and_then(|reader| reader.GetNativeMediaType(AUDIO, 0)).is_ok() }
}

fn seek(reader: &IMFSourceReader, at: i64) -> windows::core::Result<()> {
    unsafe { reader.SetCurrentPosition(&GUID::zeroed(), &PROPVARIANT::from(at)) }
}

struct Read {
    ended: bool,
    changed: bool,
    time: i64,
    sample: Option<IMFSample>,
}

fn read(reader: &IMFSourceReader, stream: u32) -> windows::core::Result<Read> {
    let (mut flags, mut time, mut sample) = (0u32, 0i64, None);
    unsafe { reader.ReadSample(stream, 0, None, Some(&mut flags), Some(&mut time), Some(&mut sample))? };
    Ok(Read {
        ended: flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0,
        changed: flags & MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED.0 as u32 != 0,
        time,
        sample,
    })
}

/// The decoded picture on the graphics card, in the texture the converter reads.
struct Input {
    texture: Option<ID3D11Texture2D>,
    converter: Option<Converter>,
    size: (u32, u32),
    /// Memory frames only: the picture size and row stride the decoder reports.
    format: Option<(u32, u32, i32)>,
    rows: Vec<u8>,
}

impl Input {
    fn prepare(&mut self, gpu: &Gpu, size: (u32, u32), format: DXGI_FORMAT, plan: &ExportPlan, fps: u32) -> windows::core::Result<()> {
        if self.texture.is_some() && self.size == size {
            return Ok(());
        }
        let space = if format == DXGI_FORMAT_NV12 { DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709 } else { DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709 };
        self.texture = Some(gpu.texture(size.0, size.1, format, false)?);
        self.converter = Some(Converter::with_input(gpu, size, plan.output, fps, space)?);
        self.size = size;
        Ok(())
    }

    /// A frame the decoder left on the graphics card: copied out of its pool on the GPU.
    fn load_gpu(&mut self, gpu: &Gpu, sample: &IMFSample, plan: &ExportPlan, fps: u32) -> Result<(), Failure> {
        let buffer = unsafe { sample.GetBufferByIndex(0)? };
        let Ok(dxgi) = buffer.cast::<IMFDXGIBuffer>() else { return Err(Failure::NeedsCpu) };
        let mut raw = std::ptr::null_mut();
        unsafe { dxgi.GetResource(&ID3D11Texture2D::IID, &mut raw)? };
        let decoded = unsafe { ID3D11Texture2D::from_raw(raw) };
        let index = unsafe { dxgi.GetSubresourceIndex()? };
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { decoded.GetDesc(&mut desc) };
        if desc.Format != DXGI_FORMAT_NV12 {
            return Err(Failure::NeedsCpu);
        }
        self.prepare(gpu, (desc.Width, desc.Height), DXGI_FORMAT_NV12, plan, fps)?;
        let texture = self.texture.as_ref().ok_or(Failure::NeedsCpu)?;
        unsafe { gpu.context.CopySubresourceRegion(texture, 0, 0, 0, 0, &decoded, index, None) };
        Ok(())
    }

    /// A BGRA frame in memory: uploaded to the graphics card, top row first.
    fn load_memory(&mut self, gpu: &Gpu, reader: &IMFSourceReader, sample: &IMFSample, plan: &ExportPlan, fps: u32) -> Result<(), Failure> {
        if self.format.is_none() {
            let current = unsafe { reader.GetCurrentMediaType(VIDEO)? };
            let size = unsafe { current.GetUINT64(&MF_MT_FRAME_SIZE)? };
            let (width, height) = ((size >> 32) as u32, size as u32);
            let stride = unsafe { current.GetUINT32(&MF_MT_DEFAULT_STRIDE) }.map(|value| value as i32).unwrap_or(width as i32 * 4);
            self.format = Some((width, height, stride));
        }
        let (width, height, stride) = self.format.ok_or(Failure::NeedsCpu)?;
        self.prepare(gpu, (width, height), DXGI_FORMAT_B8G8R8A8_UNORM, plan, fps)?;
        let texture = self.texture.as_ref().ok_or(Failure::NeedsCpu)?;
        let buffer = unsafe { sample.ConvertToContiguousBuffer()? };
        let (mut data, mut length) = (std::ptr::null_mut(), 0u32);
        unsafe { buffer.Lock(&mut data, None, Some(&mut length))? };
        let row = width as usize * 4;
        let pitch = stride.unsigned_abs() as usize;
        let needed = pitch * height.saturating_sub(1) as usize + row;
        let result = if (length as usize) < needed {
            Err(Failure::Message("The decoder returned a damaged frame.".into()))
        } else {
            let bytes = unsafe { std::slice::from_raw_parts(data, length as usize) };
            if stride < 0 {
                // Bottom row first: flip into top-down rows.
                self.rows.clear();
                for line in (0..height as usize).rev() {
                    self.rows.extend_from_slice(&bytes[line * pitch..line * pitch + row]);
                }
                unsafe { gpu.context.UpdateSubresource(texture, 0, None, self.rows.as_ptr() as *const _, row as u32, 0) };
            } else {
                unsafe { gpu.context.UpdateSubresource(texture, 0, None, bytes.as_ptr() as *const _, pitch as u32, 0) };
            }
            Ok(())
        };
        unsafe { buffer.Unlock()? };
        result
    }
}

fn pcm_of(sample: &IMFSample) -> windows::core::Result<Vec<u8>> {
    let buffer = unsafe { sample.ConvertToContiguousBuffer()? };
    let (mut data, mut length) = (std::ptr::null_mut(), 0u32);
    unsafe { buffer.Lock(&mut data, None, Some(&mut length))? };
    let bytes = unsafe { std::slice::from_raw_parts(data, length as usize) }.to_vec();
    unsafe { buffer.Unlock()? };
    Ok(bytes)
}

fn write_silence(encoder: &mut Encoder, from: i64, frames: i64) -> windows::core::Result<()> {
    let mut written = 0;
    while written < frames {
        let count = (frames - written).min(SILENCE_CHUNK);
        encoder.write_audio(&vec![0u8; count as usize * 4], from + written)?;
        written += count;
    }
    Ok(())
}

/// Audio frames (at 48 kHz) in `units` of 100 ns, rounded down.
fn frames_in(units: i64) -> i64 {
    (units as i128 * AUDIO_RATE as i128).div_euclid(UNITS as i128) as i64
}

#[allow(clippy::too_many_arguments)]
fn run(source: &Path, target: &Path, plan: &ExportPlan, fps: u32, hardware: bool, gpu_decode: bool, cancel: &AtomicBool, progress: &mut dyn FnMut(f64)) -> Result<(), Failure> {
    let gpu = Gpu::new()?;
    let manager = if gpu_decode { Some(device_manager(&gpu)?) } else { None };
    let video = open_video(source, manager.as_ref()).map_err(|error| if gpu_decode { Failure::NeedsCpu } else { error.into() })?;
    let audio = if plan.mute { None } else { open_audio(source) };
    let (width, height) = plan.output;
    let settings = VideoSettings { width, height, fps, bitrate: plan::bitrate(width, height, fps, true), fragmented: false };
    let mut encoder = Encoder::create(target, &gpu, &settings, audio.is_some(), hardware)?;
    let frame = gpu.texture(width, height, DXGI_FORMAT_NV12, false)?;
    let (left, top, region_w, region_h) = plan.region;
    let region = RECT { left: left as i32, top: top as i32, right: (left + region_w) as i32, bottom: (top + region_h) as i32 };
    let mut input = Input { texture: None, converter: None, size: (0, 0), format: None, rows: Vec::new() };
    let frame_units = UNITS / fps.max(1) as i64;
    let stopped = || cancel.load(Ordering::SeqCst);

    // `done`: the length of the result written so far, in 100 ns units.
    let mut done = 0i64;
    let mut last_video = -1i64;
    let mut audio_position = 0i64;
    for &(start, end) in &plan.segments {
        seek(&video, start)?;
        if let Some(audio) = &audio {
            seek(audio, start)?;
        }
        let mut video_done = false;
        let mut audio_done = audio.is_none();
        let mut video_at = done;
        while !(video_done && audio_done) {
            if stopped() {
                return Err(Failure::Message(CANCELLED.into()));
            }
            // Whichever stream is behind goes next, so the file stays interleaved.
            let audio_at = audio_position * UNITS / AUDIO_RATE as i64;
            if !video_done && (audio_done || video_at <= audio_at) {
                let read = read(&video, VIDEO)?;
                if read.changed {
                    input.format = None;
                }
                if read.ended {
                    video_done = true;
                    continue;
                }
                let Some(sample) = read.sample else { continue };
                let length = unsafe { sample.GetSampleDuration() }.ok().filter(|value| *value > 0).unwrap_or(frame_units);
                if read.time >= end {
                    video_done = true;
                    continue;
                }
                // A frame belongs to the part its middle falls in.
                let middle = read.time + length / 2;
                if middle < start || middle >= end {
                    continue;
                }
                if gpu_decode {
                    input.load_gpu(&gpu, &sample, plan, fps)?;
                } else {
                    input.load_memory(&gpu, &video, &sample, plan, fps)?;
                }
                drop(sample);
                let (Some(texture), Some(converter)) = (&input.texture, &input.converter) else { return Err(Failure::NeedsCpu) };
                converter.convert(texture, region, &frame)?;
                let at = (done + read.time - start).max(last_video + 1).max(0);
                while !encoder.write_frame_at(&gpu, &frame, at, length)? {
                    if stopped() {
                        return Err(Failure::Message(CANCELLED.into()));
                    }
                    std::thread::sleep(Duration::from_millis(2));
                }
                last_video = at;
                video_at = at;
                progress(((done + read.time - start) as f64 / plan.length.max(1) as f64).clamp(0.0, 1.0));
            } else {
                let Some(reader) = &audio else { audio_done = true; continue };
                let read = read(reader, AUDIO)?;
                if read.ended {
                    audio_done = true;
                    continue;
                }
                let Some(sample) = read.sample else { continue };
                if read.time >= end {
                    audio_done = true;
                    continue;
                }
                let pcm = pcm_of(&sample)?;
                let count = (pcm.len() / 4) as i64;
                let skip = if read.time < start { (frames_in(start - read.time) + 1).min(count) } else { 0 };
                let stop = frames_in(end - read.time).min(count);
                let mut from = skip;
                // Where the first kept sample lands in the result.
                let mut at = frames_in(done) + frames_in((read.time - start).max(0));
                // A gap (sound that started late) is filled so later sound stays in sync.
                if at > audio_position {
                    write_silence(&mut encoder, audio_position, at - audio_position)?;
                    audio_position = at;
                }
                if at < audio_position {
                    from += audio_position - at;
                    at = audio_position;
                }
                if from >= stop {
                    continue;
                }
                encoder.write_audio(&pcm[from as usize * 4..stop as usize * 4], at)?;
                audio_position = at + (stop - from);
            }
        }
        done += end - start;
    }
    if audio.is_some() && frames_in(done) > audio_position {
        write_silence(&mut encoder, audio_position, frames_in(done) - audio_position)?;
    }
    if last_video < 0 {
        return Err(Failure::Message("No video frames were found in the kept parts.".into()));
    }
    encoder.finish()?;
    progress(1.0);
    Ok(())
}

/// The picture at `at` (100 ns units) as RGBA. Needs COM and Media Foundation.
pub fn picture_at(path: &Path, at: i64) -> Result<image::RgbaImage, String> {
    // The last frame starts a little before the end: step back once if `at` is past it.
    let (width, height, mut pixels) = encode::frame_at(path, at)
        .or_else(|_| encode::frame_at(path, (at - 5_000_000).max(0)))
        .map_err(|_| "SnipyNest couldn't read a picture at that point of the video.".to_string())?;
    for pixel in pixels.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        pixel[3] = 255;
    }
    pixels.truncate(width as usize * height as usize * 4);
    image::RgbaImage::from_raw(width, height, pixels).ok_or_else(|| "The video picture had an unexpected size.".to_string())
}

/// A small PNG of the first picture, for the Library.
pub fn poster_png(path: &Path) -> Option<Vec<u8>> {
    let picture = picture_at(path, 0).ok()?;
    let scale = (640.0 / picture.width().max(picture.height()) as f32).min(1.0);
    let small = image::imageops::thumbnail(&picture, ((picture.width() as f32 * scale) as u32).max(1), ((picture.height() as f32 * scale) as u32).max(1));
    png(image::DynamicImage::ImageRgba8(small)).ok()
}

pub fn png(picture: image::DynamicImage) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    picture.write_to(&mut std::io::Cursor::new(&mut bytes), image::ImageFormat::Png).map_err(|error| error.to_string())?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::recording::edit::{self, Crop, VideoEdit};
    use crate::recording::ComGuard;
    use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;

    /// Two seconds at 320 × 240, 30 fps: the first second red with a white square in the
    /// top-left quarter, the second blue; a 440 Hz tone in the first second, silence after.
    fn make_source(folder: &Path) -> std::path::PathBuf {
        let path = folder.join("source.mp4");
        let gpu = Gpu::new().expect("a Direct3D device");
        let (width, height) = (320u32, 240u32);
        let picture = gpu.texture(width, height, DXGI_FORMAT_B8G8R8A8_UNORM, false).unwrap();
        let frame = gpu.texture(width, height, DXGI_FORMAT_NV12, false).unwrap();
        let converter = Converter::new(&gpu, (width, height), (width, height), 30).unwrap();
        let settings = VideoSettings { width, height, fps: 30, bitrate: 2_000_000, fragmented: false };
        let mut encoder = Encoder::create(&path, &gpu, &settings, true, encode::hardware_encoder_available()).unwrap();
        let mut pixels = vec![0u8; (width * height * 4) as usize];
        for index in 0..60u64 {
            for (i, pixel) in pixels.chunks_exact_mut(4).enumerate() {
                let (x, y) = (i as u32 % width, i as u32 / width);
                let colour = if index < 30 { if x < 160 && y < 120 { [255, 255, 255, 255] } else { [0, 0, 255, 255] } } else { [255, 0, 0, 255] };
                pixel.copy_from_slice(&colour);
            }
            unsafe { gpu.context.UpdateSubresource(&picture, 0, None, pixels.as_ptr() as *const _, width * 4, 0) };
            converter.convert(&picture, RECT { left: 0, top: 0, right: width as i32, bottom: height as i32 }, &frame).unwrap();
            while !encoder.write_frame(&gpu, &frame, index).unwrap() {
                std::thread::sleep(Duration::from_millis(2));
            }
        }
        let mut pcm = Vec::with_capacity(AUDIO_RATE as usize * 8);
        for n in 0..AUDIO_RATE as usize * 2 {
            let value = if n < AUDIO_RATE as usize { ((n as f64 * 440.0 * std::f64::consts::TAU / AUDIO_RATE as f64).sin() * 12_000.0) as i16 } else { 0 };
            pcm.extend_from_slice(&value.to_le_bytes());
            pcm.extend_from_slice(&value.to_le_bytes());
        }
        encoder.write_audio(&pcm, 0).unwrap();
        encoder.finish().unwrap();
        path
    }

    fn colour_at(path: &Path, at_ms: i64, x: u32, y: u32) -> [u8; 3] {
        let picture = picture_at(path, at_ms * 10_000).unwrap();
        let pixel = picture.get_pixel(x, y).0;
        [pixel[0], pixel[1], pixel[2]]
    }

    fn near(colour: [u8; 3], wanted: [u8; 3]) -> bool {
        colour.iter().zip(wanted).all(|(a, b)| (*a as i32 - b as i32).abs() < 40)
    }

    fn cut_crop_and_read_back(gpu_decode: bool) {
        let _com = ComGuard::new();
        let folder = std::env::temp_dir().join(format!("snipynest-export-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let source = make_source(&folder);
        let info = probe(&source).unwrap();
        assert_eq!((info.size, info.fps), ((320, 240), 30));
        // Keep 0.2–0.7 s and 1.3–1.8 s, crop to the top-left quarter, keep the sound.
        let edit = VideoEdit { keep: vec![[200, 700], [1_300, 1_800]], crop: Some(Crop { x: 0, y: 0, width: 160, height: 120 }), mute: false, size: None };
        let hardware = encode::hardware_encoder_available();
        let plan = edit::plan(&edit, info.size, info.duration_ms, !hardware).unwrap();
        let target = folder.join("edited.mp4");
        let cancel = AtomicBool::new(false);
        let mut reports = Vec::new();
        let started = std::time::Instant::now();
        let result = run(&source, &target, &plan, info.fps, hardware, gpu_decode, &cancel, &mut |fraction| reports.push(fraction));
        let elapsed = started.elapsed();
        assert!(result.is_ok(), "export failed: {}", result.err().map(String::from).unwrap_or_default());
        let (w, h, fps) = encode::video_format(&target).unwrap();
        let length = encode::duration(&target).unwrap() / 10_000;
        eprintln!("gpu_decode={gpu_decode} hardware={hardware}: {w}x{h}@{fps} {length} ms in {elapsed:?}");
        assert_eq!((w, h, fps), (160, 120, 30));
        assert!((950..=1_050).contains(&length), "length {length} ms");
        assert!(has_audio(&target));
        // The crop is the white square in the first part; after the cut it is blue (the
        // source pixels are B, G, R, A).
        assert!(near(colour_at(&target, 250, 80, 60), [255, 255, 255]), "{:?}", colour_at(&target, 250, 80, 60));
        assert!(near(colour_at(&target, 750, 80, 60), [0, 0, 255]), "{:?}", colour_at(&target, 750, 80, 60));
        assert!(reports.windows(2).all(|pair| pair[0] <= pair[1]) && reports.last() == Some(&1.0));
        let _ = std::fs::remove_dir_all(folder);
    }

    #[test]
    #[ignore = "needs a graphics card and Windows' encoders; run on a desktop session"]
    fn an_export_cuts_crops_and_keeps_the_sound_with_gpu_decoding() {
        cut_crop_and_read_back(true);
    }

    #[test]
    #[ignore = "needs a graphics card and Windows' encoders; run on a desktop session"]
    fn an_export_also_works_with_frames_decoded_in_memory() {
        cut_crop_and_read_back(false);
    }

    /// `seconds` of 1080p30 with a tone: a box crossing a still background, like a cursor
    /// over a page, so the encoder sees screen-like content.
    fn make_long_source(path: &Path, seconds: u64) {
        let gpu = Gpu::new().expect("a Direct3D device");
        let (width, height) = (1920u32, 1080u32);
        let picture = gpu.texture(width, height, DXGI_FORMAT_B8G8R8A8_UNORM, false).unwrap();
        let frame = gpu.texture(width, height, DXGI_FORMAT_NV12, false).unwrap();
        let converter = Converter::new(&gpu, (width, height), (width, height), 30).unwrap();
        let hardware = encode::hardware_encoder_available();
        let settings = VideoSettings { width, height, fps: 30, bitrate: plan::bitrate(width, height, 30, false), fragmented: false };
        let mut encoder = Encoder::create(path, &gpu, &settings, true, hardware).unwrap();
        let background = [0xf2u8, 0xf2, 0xf2, 0xff];
        let mut pixels: Vec<u8> = background.iter().copied().cycle().take((width * height * 4) as usize).collect();
        let mut last: Option<(u32, u32)> = None;
        let tone: Vec<u8> = (0..AUDIO_RATE as usize).flat_map(|n| {
            let value = ((n as f64 * 440.0 * std::f64::consts::TAU / AUDIO_RATE as f64).sin() * 6_000.0) as i16;
            let bytes = value.to_le_bytes();
            [bytes[0], bytes[1], bytes[0], bytes[1]]
        }).collect();
        for index in 0..seconds * 30 {
            let paint = |pixels: &mut Vec<u8>, (x0, y0): (u32, u32), colour: [u8; 4]| {
                for y in y0..y0 + 120 {
                    let row = ((y * width + x0) * 4) as usize;
                    for pixel in pixels[row..row + 200 * 4].chunks_exact_mut(4) {
                        pixel.copy_from_slice(&colour);
                    }
                }
            };
            if let Some(previous) = last {
                paint(&mut pixels, previous, background);
            }
            let at = ((index as u32 * 7) % (width - 200), (index as u32 * 3) % (height - 120));
            paint(&mut pixels, at, [0x80, 0x40, 0x10, 0xff]);
            last = Some(at);
            unsafe { gpu.context.UpdateSubresource(&picture, 0, None, pixels.as_ptr() as *const _, width * 4, 0) };
            converter.convert(&picture, RECT { left: 0, top: 0, right: width as i32, bottom: height as i32 }, &frame).unwrap();
            while !encoder.write_frame(&gpu, &frame, index).unwrap() {
                std::thread::sleep(Duration::from_millis(2));
            }
            if index % 30 == 0 {
                encoder.write_audio(&tone, (index / 30) as i64 * AUDIO_RATE as i64).unwrap();
            }
        }
        encoder.finish().unwrap();
    }

    /// A one-minute 1080p30 video with sound, cut to 40 s in two parts and cropped to
    /// 1280 × 720: prints the time the export took and its share of the CPU. Run with
    /// --release; the numbers go in docs/VERIFICATION.md. With SNIPYNEST_KEEP_SAMPLE set to a
    /// folder, the source is kept there for checks in the app.
    #[test]
    #[ignore = "a measurement; run with --release on a desktop session"]
    fn measure_an_export() {
        use crate::recording::measure::{cycles_per_second, process_cycles};
        let _com = ComGuard::new();
        let folder = std::env::temp_dir().join(format!("snipynest-export-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let source = folder.join("source.mp4");
        make_long_source(&source, 60);
        let info = probe(&source).unwrap();
        let hardware = encode::hardware_encoder_available();
        let edit = VideoEdit { keep: vec![[5_000, 25_000], [35_000, 55_000]], crop: Some(Crop { x: 320, y: 180, width: 1280, height: 720 }), mute: false, size: None };
        let plan = edit::plan(&edit, info.size, info.duration_ms, !hardware).unwrap();
        let per_second = cycles_per_second();
        for gpu_decode in [true, false] {
            let target = folder.join(format!("edited-{gpu_decode}.mp4"));
            let (cycles, started) = (process_cycles(), std::time::Instant::now());
            run(&source, &target, &plan, info.fps, hardware, gpu_decode, &AtomicBool::new(false), &mut |_| {}).map_err(String::from).unwrap();
            let elapsed = started.elapsed().as_secs_f64();
            let cpu = (process_cycles() - cycles) as f64 / per_second / elapsed * 100.0;
            let length = encode::duration(&target).unwrap() as f64 / 10_000_000.0;
            eprintln!("gpu_decode={gpu_decode} hardware={hardware}: {length:.2} s of video in {elapsed:.2} s ({:.1}x real time), CPU {cpu:.0}% of one core, {} bytes", length / elapsed, std::fs::metadata(&target).unwrap().len());
            assert_eq!(encode::video_format(&target).unwrap(), (1280, 720, 30));
            assert!((39.9..=40.1).contains(&length), "length {length}");
        }
        if let Some(keep) = std::env::var_os("SNIPYNEST_KEEP_SAMPLE") {
            std::fs::copy(&source, Path::new(&keep).join("Synthetic sample.mp4")).unwrap();
        }
        let _ = std::fs::remove_dir_all(folder);
    }

    #[test]
    #[ignore = "needs a graphics card and Windows' encoders; run on a desktop session"]
    fn cancel_stops_an_export_and_mute_drops_the_sound() {
        let _com = ComGuard::new();
        let folder = std::env::temp_dir().join(format!("snipynest-export-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let source = make_source(&folder);
        let info = probe(&source).unwrap();
        let hardware = encode::hardware_encoder_available();
        let mut edit = VideoEdit { keep: vec![[0, 2_000]], crop: None, mute: true, size: None };
        let plan = edit::plan(&edit, info.size, info.duration_ms, !hardware).unwrap();
        let target = folder.join("muted.mp4");
        export(&source, &target, &plan, info.fps, hardware, &AtomicBool::new(false), &mut |_| {}).unwrap();
        assert!(!has_audio(&target));
        edit.mute = false;
        let plan = edit::plan(&edit, info.size, info.duration_ms, !hardware).unwrap();
        let cancel = AtomicBool::new(true);
        let error = export(&source, &folder.join("cancelled.mp4"), &plan, info.fps, hardware, &cancel, &mut |_| {}).unwrap_err();
        assert_eq!(error, CANCELLED);
        let png = poster_png(&target).expect("a poster");
        assert!(png.starts_with(b"\x89PNG"));
        let _ = std::fs::remove_dir_all(folder);
    }
}
