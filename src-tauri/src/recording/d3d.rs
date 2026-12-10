//! The graphics card side of a recording: one Direct3D 11 device, and the video processor
//! that cuts the recorded region out of the display picture, scales it when needed and turns
//! it into the encoder's colour format (BGRA to NV12, BT.709 limited range), all on the GPU.
use windows::core::{Interface, Result};
use windows::Win32::Foundation::{HMODULE, RECT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;

pub struct Gpu {
    pub device: ID3D11Device,
    pub context: ID3D11DeviceContext,
}

impl Gpu {
    pub fn new() -> Result<Self> {
        let mut device = None;
        let mut context = None;
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
        }
        let device: ID3D11Device = device.ok_or_else(windows::core::Error::empty)?;
        let context: ID3D11DeviceContext = context.ok_or_else(windows::core::Error::empty)?;
        // Media Foundation's encoder uses the same device from its own threads.
        if let Ok(multithread) = device.cast::<ID3D11Multithread>() {
            unsafe {
                let _ = multithread.SetMultithreadProtected(true);
            }
        }
        Ok(Self { device, context })
    }

    pub fn texture(&self, width: u32, height: u32, format: DXGI_FORMAT, staging: bool) -> Result<ID3D11Texture2D> {
        let desc = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: format,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            Usage: if staging { D3D11_USAGE_STAGING } else { D3D11_USAGE_DEFAULT },
            BindFlags: if staging { 0 } else { D3D11_BIND_RENDER_TARGET.0 as u32 },
            CPUAccessFlags: if staging { D3D11_CPU_ACCESS_READ.0 as u32 } else { 0 },
            MiscFlags: 0,
        };
        let mut texture = None;
        unsafe { self.device.CreateTexture2D(&desc, None, Some(&mut texture))? };
        texture.ok_or_else(windows::core::Error::empty)
    }
}

/// Cuts, scales and converts display pictures into NV12 frames for the encoder.
pub struct Converter {
    video_device: ID3D11VideoDevice,
    video_context: ID3D11VideoContext,
    enumerator: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
}

impl Converter {
    pub fn new(gpu: &Gpu, input: (u32, u32), output: (u32, u32), fps: u32) -> Result<Self> {
        Self::with_input(gpu, input, output, fps, DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709)
    }

    /// `input_space`: screen pictures are full-range sRGB; decoded video is BT.709 limited range.
    pub fn with_input(gpu: &Gpu, input: (u32, u32), output: (u32, u32), fps: u32, input_space: DXGI_COLOR_SPACE_TYPE) -> Result<Self> {
        let video_device: ID3D11VideoDevice = gpu.device.cast()?;
        let video_context: ID3D11VideoContext = gpu.context.cast()?;
        let rate = DXGI_RATIONAL { Numerator: fps, Denominator: 1 };
        let desc = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
            InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
            InputFrameRate: rate,
            InputWidth: input.0,
            InputHeight: input.1,
            OutputFrameRate: rate,
            OutputWidth: output.0,
            OutputHeight: output.1,
            Usage: D3D11_VIDEO_USAGE_OPTIMAL_QUALITY,
        };
        let enumerator = unsafe { video_device.CreateVideoProcessorEnumerator(&desc)? };
        let processor = unsafe { video_device.CreateVideoProcessor(&enumerator, 0)? };
        unsafe {
            video_context.VideoProcessorSetStreamFrameFormat(&processor, 0, D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE);
            video_context.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
            let target = RECT { left: 0, top: 0, right: output.0 as i32, bottom: output.1 as i32 };
            video_context.VideoProcessorSetStreamDestRect(&processor, 0, true, Some(&target));
            video_context.VideoProcessorSetOutputTargetRect(&processor, true, Some(&target));
            // The input as given (screen or decoded video); the output is BT.709 limited range, which
            // every player expects for H.264.
            if let Ok(context1) = video_context.cast::<ID3D11VideoContext1>() {
                context1.VideoProcessorSetStreamColorSpace1(&processor, 0, input_space);
                context1.VideoProcessorSetOutputColorSpace1(&processor, DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709);
            }
        }
        Ok(Self { video_device, video_context, enumerator, processor })
    }

    /// Draws `region` of `source` (a display picture) into `target` (an NV12 texture of the
    /// output size).
    pub fn convert(&self, source: &ID3D11Texture2D, region: RECT, target: &ID3D11Texture2D) -> Result<()> {
        let input_desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
            FourCC: 0,
            ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
            Anonymous: D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_VPIV { MipSlice: 0, ArraySlice: 0 } },
        };
        let output_desc = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
            ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
            Anonymous: D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_VPOV { MipSlice: 0 } },
        };
        let mut input = None;
        let mut output = None;
        unsafe {
            self.video_device.CreateVideoProcessorInputView(source, &self.enumerator, &input_desc, Some(&mut input))?;
            self.video_device.CreateVideoProcessorOutputView(target, &self.enumerator, &output_desc, Some(&mut output))?;
            self.video_context.VideoProcessorSetStreamSourceRect(&self.processor, 0, true, Some(&region));
            let stream = D3D11_VIDEO_PROCESSOR_STREAM {
                Enable: true.into(),
                pInputSurface: core::mem::ManuallyDrop::new(input),
                ..Default::default()
            };
            let streams = [stream];
            let result = self.video_context.VideoProcessorBlt(&self.processor, output.as_ref(), 0, &streams);
            let [mut stream] = streams;
            core::mem::ManuallyDrop::drop(&mut stream.pInputSurface);
            result
        }
    }
}

/// NV12 bytes (the Y plane, then the interleaved UV plane, rows `width` bytes apart) read
/// back from the GPU. Only the software encoder needs this.
pub fn read_nv12(gpu: &Gpu, source: &ID3D11Texture2D, staging: &ID3D11Texture2D, width: u32, height: u32, out: &mut Vec<u8>) -> Result<()> {
    unsafe {
        gpu.context.CopyResource(staging, source);
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        gpu.context.Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
        let pitch = mapped.RowPitch as usize;
        let (w, h) = (width as usize, height as usize);
        out.clear();
        out.reserve(w * h * 3 / 2);
        let base = mapped.pData as *const u8;
        for row in 0..h + h / 2 {
            let line = std::slice::from_raw_parts(base.add(row * pitch), w);
            out.extend_from_slice(line);
        }
        gpu.context.Unmap(staging, 0);
    }
    Ok(())
}
