//! Live pictures of one display through Windows.Graphics.Capture. Frames stay on the GPU;
//! the recorder takes the newest one each tick and gives the rest back at once.
use super::d3d::Gpu;
use windows::core::{factory, Interface, Result};
use windows::Foundation::TimeSpan;
use windows::Graphics::Capture::{Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureAccess, GraphicsCaptureAccessKind, GraphicsCaptureItem, GraphicsCaptureSession};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Graphics::Direct3D11::ID3D11Texture2D;
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::Graphics::Gdi::HMONITOR;
use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;

pub struct DisplayCapture {
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    size: SizeInt32,
}

pub struct Picture {
    pub texture: ID3D11Texture2D,
    pub width: u32,
    pub height: u32,
    frame: Direct3D11CaptureFrame,
}

impl Drop for Picture {
    fn drop(&mut self) {
        // Hands the buffer back to the pool straight away.
        let _ = self.frame.Close();
    }
}

impl DisplayCapture {
    pub fn supported() -> bool {
        GraphicsCaptureSession::IsSupported().unwrap_or(false)
    }

    /// `fps`: the recording's frame rate. Windows is asked for at most twice that, so a
    /// 144 Hz display isn't copied 144 times a second for a 30 fps video (Windows 11 24H2).
    pub fn start(gpu: &Gpu, monitor: HMONITOR, cursor: bool, fps: u32) -> Result<Self> {
        ask_for_no_border();
        let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
        let item: GraphicsCaptureItem = unsafe { interop.CreateForMonitor(monitor)? };
        let dxgi: IDXGIDevice = gpu.device.cast()?;
        let device: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi)? }.cast()?;
        let size = item.Size()?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, size)?;
        let session = pool.CreateCaptureSession(&item)?;
        let _ = session.SetIsCursorCaptureEnabled(cursor);
        // Windows draws a yellow frame around a captured display unless it lets an app turn
        // it off. It is never part of the picture, so a refusal is ignored.
        let _ = session.SetIsBorderRequired(false);
        let _ = session.SetMinUpdateInterval(TimeSpan { Duration: super::clock::UNITS / (fps.max(1) as i64 * 2) });
        session.StartCapture()?;
        Ok(Self { pool, session, size })
    }

    /// The newest picture since the last call, if the screen changed.
    pub fn latest(&self) -> Option<Picture> {
        let mut newest = None;
        while let Ok(frame) = self.pool.TryGetNextFrame() {
            if let Some(previous) = newest.replace(frame) {
                let _ = previous.Close();
            }
        }
        let frame = newest?;
        let picture = (|| -> Result<Picture> {
            let size = frame.ContentSize()?;
            let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
            let texture: ID3D11Texture2D = unsafe { access.GetInterface()? };
            Ok(Picture { texture, width: size.Width.max(0) as u32, height: size.Height.max(0) as u32, frame: frame.clone() })
        })();
        match picture {
            Ok(picture) => Some(picture),
            Err(_) => {
                let _ = frame.Close();
                None
            }
        }
    }

    pub fn size(&self) -> (u32, u32) {
        (self.size.Width.max(0) as u32, self.size.Height.max(0) as u32)
    }
}

/// Windows lets a desktop app capture without the yellow frame once it asks. The answer
/// usually comes at once; it is never waited for longer than a second.
fn ask_for_no_border() {
    let Ok(request) = GraphicsCaptureAccess::RequestAccessAsync(GraphicsCaptureAccessKind::Borderless) else { return };
    for _ in 0..100 {
        // 0 is AsyncStatus::Started, still waiting for the answer.
        match request.Status() {
            Ok(status) if status.0 == 0 => std::thread::sleep(std::time::Duration::from_millis(10)),
            _ => return,
        }
    }
    let _ = request.Cancel();
}

impl Drop for DisplayCapture {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}
