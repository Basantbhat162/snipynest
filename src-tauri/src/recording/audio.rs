//! System sound (loopback of the default output) and the default microphone through WASAPI.
//! Windows converts both to 48 kHz float stereo; each packet goes into the mixer at the
//! position its performance-counter timestamp gives on the recording's clock.
use super::clock::{sample_at, Clock};
use super::mixer::{Mixer, CHANNELS, RATE};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;
use windows::core::{w, Result};
use windows::Win32::Media::Audio::*;
use windows::Win32::Media::KernelStreaming::{SPEAKER_FRONT_LEFT, SPEAKER_FRONT_RIGHT, WAVE_FORMAT_EXTENSIBLE};
use windows::Win32::Media::Multimedia::KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED};
use windows::Win32::System::Threading::{AvRevertMmThreadCharacteristics, AvSetMmThreadCharacteristicsW};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Source {
    System,
    Mic,
}

impl Source {
    pub fn index(self) -> usize {
        match self {
            Source::System => 0,
            Source::Mic => 1,
        }
    }
}

pub struct Shared {
    pub clock: Mutex<Clock>,
    pub mixer: Mutex<Mixer>,
    pub stop: AtomicBool,
}

/// Starts capturing `source` on its own thread until `running` is cleared or the recording
/// stops. The device is open only while its switch is on, so Windows' microphone indicator
/// goes off when the person turns the mic off. `failed` is set when the device can't be
/// opened or disappears.
pub fn spawn(source: Source, shared: Arc<Shared>, running: Arc<AtomicBool>, failed: Arc<AtomicBool>) -> JoinHandle<()> {
    std::thread::Builder::new()
        .name(format!("snipynest-audio-{source:?}"))
        .spawn(move || {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            }
            let mut task = 0u32;
            let priority = unsafe { AvSetMmThreadCharacteristicsW(w!("Audio"), &mut task) };
            if run(source, &shared, &running).is_err() {
                failed.store(true, Ordering::SeqCst);
            }
            if let Ok(handle) = priority {
                unsafe {
                    let _ = AvRevertMmThreadCharacteristics(handle);
                }
            }
            unsafe { CoUninitialize() };
        })
        .expect("audio thread")
}

fn format() -> WAVEFORMATEXTENSIBLE {
    let mut format = WAVEFORMATEXTENSIBLE::default();
    format.Format.wFormatTag = WAVE_FORMAT_EXTENSIBLE as u16;
    format.Format.nChannels = CHANNELS as u16;
    format.Format.nSamplesPerSec = RATE;
    format.Format.wBitsPerSample = 32;
    format.Format.nBlockAlign = (CHANNELS * 4) as u16;
    format.Format.nAvgBytesPerSec = RATE * (CHANNELS as u32) * 4;
    format.Format.cbSize = (std::mem::size_of::<WAVEFORMATEXTENSIBLE>() - std::mem::size_of::<WAVEFORMATEX>()) as u16;
    format.Samples.wValidBitsPerSample = 32;
    format.dwChannelMask = SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT;
    format.SubFormat = KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
    format
}

fn run(source: Source, shared: &Shared, running: &AtomicBool) -> Result<()> {
    let enumerator: IMMDeviceEnumerator = unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)? };
    let flow = if source == Source::System { eRender } else { eCapture };
    let device = unsafe { enumerator.GetDefaultAudioEndpoint(flow, eConsole)? };
    let client: IAudioClient = unsafe { device.Activate(CLSCTX_ALL, None)? };
    let format = format();
    let mut flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    if source == Source::System {
        flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
    }
    // 200 ms of buffer; packets are read every 10 ms.
    unsafe { client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2_000_000, 0, &format.Format, None)? };
    let capture: IAudioCaptureClient = unsafe { client.GetService()? };
    unsafe { client.Start()? };
    let track = source.index();
    shared.mixer.lock().reset(track);
    while running.load(Ordering::SeqCst) && !shared.stop.load(Ordering::SeqCst) {
        loop {
            let pending = unsafe { capture.GetNextPacketSize()? };
            if pending == 0 {
                break;
            }
            let mut data = std::ptr::null_mut();
            let mut frames = 0u32;
            let mut buffer_flags = 0u32;
            let mut qpc = 0u64;
            unsafe { capture.GetBuffer(&mut data, &mut frames, &mut buffer_flags, None, Some(&mut qpc))? };
            if frames > 0 {
                let media = shared.clock.lock().media_time(qpc as i64);
                if let Some(media) = media {
                    let count = frames as usize * CHANNELS;
                    let silent = buffer_flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null();
                    let samples: Vec<f32> = if silent { vec![0.0; count] } else { unsafe { std::slice::from_raw_parts(data as *const f32, count) }.to_vec() };
                    shared.mixer.lock().add(track, sample_at(media, RATE), &samples);
                }
            }
            unsafe { capture.ReleaseBuffer(frames)? };
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    unsafe {
        let _ = client.Stop();
    }
    Ok(())
}
