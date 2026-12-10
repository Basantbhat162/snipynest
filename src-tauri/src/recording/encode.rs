//! H.264 and AAC into MP4 with Media Foundation's sink writer.
//!
//! With a hardware encoder the frames go straight from the GPU into it; without one the
//! software encoder gets NV12 bytes. The recording is written as fragmented MP4, which keeps
//! everything written so far readable if SnipyNest or Windows stops; `finish_mp4` then copies
//! the streams (no re-encode) into a normal MP4 that every editor opens.
use super::d3d::{read_nv12, Gpu};
use std::path::Path;
use windows::core::{Interface, Result, GUID, HSTRING};
use windows::Win32::Graphics::Direct3D11::ID3D11Texture2D;
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_NV12;
use windows::Win32::Media::MediaFoundation::*;

pub const AUDIO_RATE: u32 = 48_000;

fn attributes(count: u32) -> Result<IMFAttributes> {
    let mut attributes = None;
    unsafe { MFCreateAttributes(&mut attributes, count)? };
    attributes.ok_or_else(windows::core::Error::empty)
}

fn pair(high: u32, low: u32) -> u64 {
    ((high as u64) << 32) | low as u64
}

/// Whether Windows lists a hardware H.264 encoder (NVIDIA, AMD or Intel).
pub fn hardware_encoder_available() -> bool {
    let output = MFT_REGISTER_TYPE_INFO { guidMajorType: MFMediaType_Video, guidSubtype: MFVideoFormat_H264 };
    let mut activates: *mut Option<IMFActivate> = std::ptr::null_mut();
    let mut count = 0u32;
    let found = unsafe {
        MFTEnumEx(MFT_CATEGORY_VIDEO_ENCODER, MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER, None, Some(&output), &mut activates, &mut count)
    };
    if !activates.is_null() {
        unsafe {
            for index in 0..count as usize {
                std::ptr::drop_in_place(activates.add(index));
            }
            windows::Win32::System::Com::CoTaskMemFree(Some(activates as *const _));
        }
    }
    found.is_ok() && count > 0
}

pub struct VideoSettings {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub bitrate: u32,
    /// Fragmented MP4 (a recording, readable after a crash) or a normal MP4 (an export).
    pub fragmented: bool,
}

pub struct Encoder {
    writer: IMFSinkWriter,
    video: u32,
    audio: Option<u32>,
    frame_units: i64,
    allocator: Option<IMFVideoSampleAllocatorEx>,
    /// Software path only: the frame read back from the GPU.
    staging: Option<ID3D11Texture2D>,
    bytes: Vec<u8>,
    size: (u32, u32),
    _manager: Option<IMFDXGIDeviceManager>,
}

impl Encoder {
    /// `gpu_frames`: hand frames to a hardware encoder as GPU textures.
    pub fn create(path: &Path, gpu: &Gpu, video: &VideoSettings, audio: bool, gpu_frames: bool) -> Result<Self> {
        let attrs = attributes(4)?;
        let mut manager = None;
        unsafe {
            attrs.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, if video.fragmented { &MFTranscodeContainerType_FMPEG4 } else { &MFTranscodeContainerType_MPEG4 })?;
            attrs.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, u32::from(gpu_frames))?;
            if gpu_frames {
                let mut token = 0u32;
                let mut created = None;
                MFCreateDXGIDeviceManager(&mut token, &mut created)?;
                let created = created.ok_or_else(windows::core::Error::empty)?;
                created.ResetDevice(&gpu.device, token)?;
                attrs.SetUnknown(&MF_SINK_WRITER_D3D_MANAGER, &created)?;
                manager = Some(created);
            }
        }
        let writer = unsafe { MFCreateSinkWriterFromURL(&HSTRING::from(path.as_os_str()), None, &attrs)? };

        // Video: H.264 High out, NV12 in.
        let out = unsafe { MFCreateMediaType()? };
        let input = unsafe { MFCreateMediaType()? };
        unsafe {
            out.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
            out.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
            out.SetUINT32(&MF_MT_AVG_BITRATE, video.bitrate)?;
            out.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
            out.SetUINT64(&MF_MT_FRAME_SIZE, pair(video.width, video.height))?;
            out.SetUINT64(&MF_MT_FRAME_RATE, pair(video.fps, 1))?;
            out.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pair(1, 1))?;
            out.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)?;
            input.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
            input.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12)?;
            input.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
            input.SetUINT64(&MF_MT_FRAME_SIZE, pair(video.width, video.height))?;
            input.SetUINT64(&MF_MT_FRAME_RATE, pair(video.fps, 1))?;
            input.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pair(1, 1))?;
            input.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
            input.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
        }
        let video_stream = unsafe { writer.AddStream(&out)? };
        // A keyframe every second keeps seeking and trimming quick.
        let params = attributes(4)?;
        unsafe { params.SetUINT32(&CODECAPI_AVEncMPVGOPSize, video.fps)? };
        if gpu_frames {
            // Graphics-card encoders left to their own rate control can ignore the frame
            // rate (an AMD RX 6700 XT wrote 1080p60 at twice the asked bit rate). Peak-limited
            // variable rate keeps files to the planned size.
            unsafe {
                params.SetUINT32(&CODECAPI_AVEncCommonRateControlMode, eAVEncCommonRateControlMode_PeakConstrainedVBR.0 as u32)?;
                params.SetUINT32(&CODECAPI_AVEncCommonMeanBitRate, video.bitrate)?;
                params.SetUINT32(&CODECAPI_AVEncCommonMaxBitRate, video.bitrate.saturating_mul(3) / 2)?;
            }
        }
        if unsafe { writer.SetInputMediaType(video_stream, &input, &params) }.is_err() {
            unsafe { writer.SetInputMediaType(video_stream, &input, None)? };
        }

        let audio_stream = if audio {
            let out = unsafe { MFCreateMediaType()? };
            let input = unsafe { MFCreateMediaType()? };
            unsafe {
                for (media, subtype) in [(&out, &MFAudioFormat_AAC), (&input, &MFAudioFormat_PCM)] {
                    media.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
                    media.SetGUID(&MF_MT_SUBTYPE, subtype)?;
                    media.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
                    media.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, AUDIO_RATE)?;
                    media.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2)?;
                }
                out.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 24_000)?;
                input.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 4)?;
                input.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, AUDIO_RATE * 4)?;
                let stream = writer.AddStream(&out)?;
                writer.SetInputMediaType(stream, &input, None)?;
                Some(stream)
            }
        } else {
            None
        };

        let allocator = match &manager {
            Some(manager) => {
                let mut raw = std::ptr::null_mut();
                unsafe { MFCreateVideoSampleAllocatorEx(&IMFVideoSampleAllocatorEx::IID, &mut raw)? };
                let allocator = unsafe { IMFVideoSampleAllocatorEx::from_raw(raw) };
                let pool = attributes(1)?;
                unsafe {
                    pool.SetUINT32(&MF_SA_D3D11_BINDFLAGS, windows::Win32::Graphics::Direct3D11::D3D11_BIND_RENDER_TARGET.0 as u32)?;
                    allocator.SetDirectXManager(manager)?;
                    allocator.InitializeSampleAllocatorEx(4, 12, &pool, &input)?;
                }
                Some(allocator)
            }
            None => None,
        };
        let staging = if manager.is_none() { Some(gpu.texture(video.width, video.height, DXGI_FORMAT_NV12, true)?) } else { None };
        unsafe { writer.BeginWriting()? };
        Ok(Self {
            writer,
            video: video_stream,
            audio: audio_stream,
            frame_units: super::clock::UNITS / video.fps as i64,
            allocator,
            staging,
            bytes: Vec::new(),
            size: (video.width, video.height),
            _manager: manager,
        })
    }

    pub fn has_audio(&self) -> bool {
        self.audio.is_some()
    }

    /// Whether the video encoder the sink writer chose runs on the graphics card.
    pub fn uses_hardware(&self) -> bool {
        let Ok(writer) = self.writer.cast::<IMFSinkWriterEx>() else { return false };
        for index in 0u32..8 {
            let mut category = GUID::zeroed();
            let mut transform = None;
            if unsafe { writer.GetTransformForStream(self.video, index, Some(&mut category), &mut transform) }.is_err() {
                break;
            }
            if category != MFT_CATEGORY_VIDEO_ENCODER {
                continue;
            }
            let Some(attributes) = transform.and_then(|transform| unsafe { transform.GetAttributes() }.ok()) else { return false };
            return unsafe { attributes.GetStringLength(&MFT_ENUM_HARDWARE_URL_Attribute) }.is_ok();
        }
        false
    }

    /// Writes `frame` (an NV12 texture of the output size) as frame number `index`.
    /// Returns false when the encoder is still busy with earlier frames (the frame is dropped).
    pub fn write_frame(&mut self, gpu: &Gpu, frame: &ID3D11Texture2D, index: u64) -> Result<bool> {
        let units = self.frame_units;
        self.write_frame_at(gpu, frame, index as i64 * units, units)
    }

    /// Writes `frame` at `time` for `duration` (100 ns units). False while the encoder is busy.
    pub fn write_frame_at(&mut self, gpu: &Gpu, frame: &ID3D11Texture2D, time: i64, duration: i64) -> Result<bool> {
        let sample = if let Some(allocator) = &self.allocator {
            let sample = match unsafe { allocator.AllocateSample() } {
                Ok(sample) => sample,
                Err(error) if error.code() == MF_E_SAMPLEALLOCATOR_EMPTY => return Ok(false),
                Err(error) => return Err(error),
            };
            let media_buffer = unsafe { sample.GetBufferByIndex(0)? };
            // A GPU buffer reports no length until told; encoders refuse an empty one.
            let length = unsafe { media_buffer.cast::<IMF2DBuffer>()?.GetContiguousLength()? };
            unsafe { media_buffer.SetCurrentLength(length)? };
            let buffer: IMFDXGIBuffer = media_buffer.cast()?;
            let mut raw = std::ptr::null_mut();
            unsafe { buffer.GetResource(&ID3D11Texture2D::IID, &mut raw)? };
            let texture = unsafe { ID3D11Texture2D::from_raw(raw) };
            let subresource = unsafe { buffer.GetSubresourceIndex()? };
            unsafe { gpu.context.CopySubresourceRegion(&texture, subresource, 0, 0, 0, frame, 0, None) };
            sample
        } else {
            let staging = self.staging.as_ref().ok_or_else(windows::core::Error::empty)?;
            read_nv12(gpu, frame, staging, self.size.0, self.size.1, &mut self.bytes)?;
            memory_sample(&self.bytes)?
        };
        unsafe {
            sample.SetSampleTime(time)?;
            sample.SetSampleDuration(duration)?;
            self.writer.WriteSample(self.video, &sample)?;
        }
        Ok(true)
    }

    /// Writes 16-bit stereo PCM starting at audio frame `at`.
    pub fn write_audio(&mut self, pcm: &[u8], at: i64) -> Result<()> {
        let Some(stream) = self.audio else { return Ok(()) };
        if pcm.is_empty() {
            return Ok(());
        }
        let frames = (pcm.len() / 4) as i64;
        let sample = memory_sample(pcm)?;
        unsafe {
            sample.SetSampleTime(at * super::clock::UNITS / AUDIO_RATE as i64)?;
            sample.SetSampleDuration(frames * super::clock::UNITS / AUDIO_RATE as i64)?;
            self.writer.WriteSample(stream, &sample)?;
        }
        Ok(())
    }

    pub fn finish(self) -> Result<()> {
        unsafe { self.writer.Finalize() }
    }
}

fn memory_sample(bytes: &[u8]) -> Result<IMFSample> {
    unsafe {
        let buffer = MFCreateMemoryBuffer(bytes.len() as u32)?;
        let mut data = std::ptr::null_mut();
        buffer.Lock(&mut data, None, None)?;
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), data, bytes.len());
        buffer.Unlock()?;
        buffer.SetCurrentLength(bytes.len() as u32)?;
        let sample = MFCreateSample()?;
        sample.AddBuffer(&buffer)?;
        Ok(sample)
    }
}

/// Copies every stream of `source` (fragmented MP4) into a normal MP4 at `target`, without
/// re-encoding. Returns the duration in 100 ns units.
pub fn finish_mp4(source: &Path, target: &Path) -> Result<i64> {
    let reader = unsafe { MFCreateSourceReaderFromURL(&HSTRING::from(source.as_os_str()), None)? };
    let attrs = attributes(1)?;
    unsafe { attrs.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4)? };
    let writer = unsafe { MFCreateSinkWriterFromURL(&HSTRING::from(target.as_os_str()), None, &attrs)? };
    let mut map = Vec::new();
    for stream in 0u32.. {
        let Ok(native) = (unsafe { reader.GetNativeMediaType(stream, 0) }) else { break };
        unsafe {
            reader.SetStreamSelection(stream, true)?;
            let index = writer.AddStream(&native)?;
            writer.SetInputMediaType(index, &native, None)?;
            map.push(index);
        }
    }
    if map.is_empty() {
        return Err(windows::core::Error::empty());
    }
    unsafe { writer.BeginWriting()? };
    let mut end = 0i64;
    // The reader reports the end of each stream separately.
    let mut ended = vec![false; map.len()];
    while ended.iter().any(|done| !done) {
        let mut stream = 0u32;
        let mut flags = 0u32;
        let mut time = 0i64;
        let mut sample = None;
        let read = unsafe { reader.ReadSample(MF_SOURCE_READER_ANY_STREAM.0 as u32, 0, Some(&mut stream), Some(&mut flags), Some(&mut time), Some(&mut sample)) };
        if let Err(error) = read {
            // A file cut off by a crash can end in half a fragment: keep everything before it.
            if end == 0 {
                return Err(error);
            }
            break;
        }
        let Some(&target) = map.get(stream as usize) else { break };
        if let Some(sample) = sample {
            let duration = unsafe { sample.GetSampleDuration() }.unwrap_or(0);
            end = end.max(time + duration);
            unsafe { writer.WriteSample(target, &sample)? };
        }
        if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
            ended[stream as usize] = true;
        }
    }
    unsafe { writer.Finalize()? };
    Ok(end)
}

/// The length of a video file in 100 ns units.
pub fn duration(path: &Path) -> Result<i64> {
    let reader = unsafe { MFCreateSourceReaderFromURL(&HSTRING::from(path.as_os_str()), None)? };
    let value = unsafe { reader.GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE.0 as u32, &MF_PD_DURATION)? };
    Ok(unsafe { value.Anonymous.Anonymous.Anonymous.uhVal } as i64)
}

/// The first video stream's frame size and rate, for checks.
pub fn video_format(path: &Path) -> Result<(u32, u32, u32)> {
    let reader = unsafe { MFCreateSourceReaderFromURL(&HSTRING::from(path.as_os_str()), None)? };
    for stream in 0u32.. {
        let native = unsafe { reader.GetNativeMediaType(stream, 0)? };
        let major: GUID = unsafe { native.GetGUID(&MF_MT_MAJOR_TYPE)? };
        if major == MFMediaType_Video {
            let size = unsafe { native.GetUINT64(&MF_MT_FRAME_SIZE)? };
            let rate = unsafe { native.GetUINT64(&MF_MT_FRAME_RATE)? };
            let fps = ((rate >> 32) as u32).checked_div(rate as u32).unwrap_or(0);
            return Ok(((size >> 32) as u32, size as u32, fps));
        }
    }
    Err(windows::core::Error::empty())
}

/// The video frame at `at` (100 ns units) as BGRA bytes, top row first, decoded by Media
/// Foundation: for a poster, a saved frame and checks.
pub fn frame_at(path: &Path, at: i64) -> Result<(u32, u32, Vec<u8>)> {
    unsafe {
        let mut attributes = None;
        MFCreateAttributes(&mut attributes, 1)?;
        let attributes = attributes.ok_or_else(windows::core::Error::empty)?;
        attributes.SetUINT32(&MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1)?;
        let reader = MFCreateSourceReaderFromURL(&HSTRING::from(path.as_os_str()), &attributes)?;
        let stream = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
        let wanted = MFCreateMediaType()?;
        wanted.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        wanted.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32)?;
        reader.SetCurrentMediaType(stream, None, &wanted)?;
        let current = reader.GetCurrentMediaType(stream)?;
        let size = current.GetUINT64(&MF_MT_FRAME_SIZE)?;
        let (width, height) = ((size >> 32) as u32, size as u32);
        let position = windows::Win32::System::Com::StructuredStorage::PROPVARIANT::from(at);
        reader.SetCurrentPosition(&GUID::zeroed(), &position)?;
        loop {
            let (mut flags, mut time, mut sample) = (0u32, 0i64, None);
            reader.ReadSample(stream, 0, None, Some(&mut flags), Some(&mut time), Some(&mut sample))?;
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                return Err(windows::core::Error::empty());
            }
            let Some(sample) = sample else { continue };
            if time + 400_000 < at {
                continue;
            }
            let buffer = sample.ConvertToContiguousBuffer()?;
            let (mut data, mut length) = (std::ptr::null_mut(), 0u32);
            buffer.Lock(&mut data, None, Some(&mut length))?;
            let mut bytes = std::slice::from_raw_parts(data, length as usize).to_vec();
            buffer.Unlock()?;
            // RGB32 from Media Foundation may be stored bottom row first; return top row first.
            let stride = current.GetUINT32(&MF_MT_DEFAULT_STRIDE).map(|value| value as i32).unwrap_or(width as i32 * 4);
            if stride < 0 {
                let row = width as usize * 4;
                bytes = bytes.chunks_exact(row).rev().flatten().copied().collect();
            }
            return Ok((width, height, bytes));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::recording::d3d::Converter;
    use crate::recording::ComGuard;
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;

    /// One second of changing colour at 320 × 240, through the GPU converter and either
    /// encoder, then copied into a normal MP4 and read back.
    fn encode_one_second(gpu_frames: bool) -> (u32, u32, u32, i64, bool) {
        let _com = ComGuard::new();
        let folder = std::env::temp_dir().join(format!("snipynest-encode-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let (working, done) = (folder.join(".recording-test.mp4"), folder.join("test.mp4"));
        let gpu = Gpu::new().expect("a Direct3D device");
        let (width, height) = (320u32, 240u32);
        let source = gpu.texture(width, height, DXGI_FORMAT_B8G8R8A8_UNORM, false).unwrap();
        let frame = gpu.texture(width, height, DXGI_FORMAT_NV12, false).unwrap();
        let converter = Converter::new(&gpu, (width, height), (width, height), 30).unwrap();
        let settings = VideoSettings { width, height, fps: 30, bitrate: 1_000_000, fragmented: true };
        let mut encoder = Encoder::create(&working, &gpu, &settings, true, gpu_frames).expect("encoder");
        let hardware = encoder.uses_hardware();
        let mut pixels = vec![0u8; (width * height * 4) as usize];
        for index in 0..30u64 {
            for pixel in pixels.chunks_exact_mut(4) {
                pixel.copy_from_slice(&[(index * 8) as u8, 128, 255 - (index * 8) as u8, 255]);
            }
            unsafe { gpu.context.UpdateSubresource(&source, 0, None, pixels.as_ptr() as *const _, width * 4, 0) };
            converter.convert(&source, RECT { left: 0, top: 0, right: width as i32, bottom: height as i32 }, &frame).unwrap();
            while !encoder.write_frame(&gpu, &frame, index).unwrap() {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        }
        encoder.write_audio(&vec![0u8; AUDIO_RATE as usize * 4], 0).unwrap();
        encoder.finish().unwrap();
        finish_mp4(&working, &done).expect("copied into MP4");
        let (w, h, fps) = video_format(&done).unwrap();
        let length = duration(&done).unwrap();
        let _ = std::fs::remove_dir_all(folder);
        (w, h, fps, length, hardware)
    }

    #[test]
    #[ignore = "needs a graphics card and Windows' encoders; run on a desktop session"]
    fn the_software_encoder_writes_frames_read_back_from_the_gpu() {
        let (w, h, fps, length, hardware) = encode_one_second(false);
        eprintln!("software: {w}x{h}@{fps} {} ms hardware={hardware}", length / 10_000);
        assert_eq!((w, h, fps, hardware), (320, 240, 30, false));
        assert!((950..=1_050).contains(&(length / 10_000)));
    }

    #[test]
    #[ignore = "needs a graphics card with an H.264 encoder; run on a desktop session"]
    fn the_hardware_encoder_takes_frames_straight_from_the_gpu() {
        if !hardware_encoder_available() {
            eprintln!("no hardware H.264 encoder on this PC");
            return;
        }
        let (w, h, fps, length, hardware) = encode_one_second(true);
        eprintln!("hardware: {w}x{h}@{fps} {} ms hardware={hardware}", length / 10_000);
        assert_eq!((w, h, fps, hardware), (320, 240, 30, true));
        assert!((950..=1_050).contains(&(length / 10_000)));
    }
}
