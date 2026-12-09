//! Draws clicks and keys into the video's frames, never on the screen (ADR 0037). It keeps a
//! copy of the last recorded picture; while something is to be shown, each frame is that copy
//! with rings and the key label drawn on by Direct2D, all on the graphics card.
use super::d3d::Gpu;
use super::input::{Button, Ring, Shapes};
use windows::core::{Interface, Result, HSTRING};
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct2D::Common::{D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT, D2D_RECT_F};
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::DirectWrite::*;
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::IDXGISurface;

/// From desktop pixels (where the pointer is) to the recorded picture's pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mapping {
    /// The display's top-left corner on the desktop.
    pub display_x: i32,
    pub display_y: i32,
    /// Display picture pixels per desktop pixel (1 unless Windows scales the picture).
    pub sx: f64,
    pub sy: f64,
    /// The recorded area's top-left corner in the display picture.
    pub left: i32,
    pub top: i32,
}

impl Mapping {
    pub fn to_picture(&self, x: i32, y: i32) -> (f32, f32) {
        (((x - self.display_x) as f64 * self.sx - self.left as f64) as f32, ((y - self.display_y) as f64 * self.sy - self.top as f64) as f32)
    }
}

/// Sizes in picture pixels for a recorded area `height` pixels tall on a display at `scale`
/// (1.0 = 100%): the ring's radius and line, and the label's font.
pub fn sizes(height: u32, scale: f32) -> (f32, f32, f32) {
    let radius = 18.0 * scale;
    let line = (3.0 * scale).max(2.0);
    // Readable in a video watched smaller than it was recorded, yet never more than 8% of a
    // short area.
    let font = (20.0 * scale).max(height as f32 * 0.032).min(height as f32 * 0.08).max(10.0);
    (radius, line, font)
}

/// The ring's colours: amber for the left button, blue for the right, violet for the middle.
fn colour(button: Button) -> (f32, f32, f32) {
    match button {
        Button::Left => (1.0, 0.76, 0.0),
        Button::Right => (0.18, 0.6, 1.0),
        Button::Middle => (0.66, 0.44, 1.0),
    }
}

pub struct Highlighter {
    /// The last recorded picture, clean.
    pub base: ID3D11Texture2D,
    /// What the video gets while something is shown: `base` with the drawing on it.
    pub canvas: ID3D11Texture2D,
    target: ID2D1RenderTarget,
    brush: ID2D1SolidColorBrush,
    write: IDWriteFactory,
    format: IDWriteTextFormat,
    width: u32,
    height: u32,
    mapping: Mapping,
    radius: f32,
    line: f32,
    /// `base` holds a picture (it is made empty).
    filled: std::cell::Cell<bool>,
}

fn texture(gpu: &Gpu, width: u32, height: u32) -> Result<ID3D11Texture2D> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: width,
        Height: height,
        MipLevels: 1,
        ArraySize: 1,
        Format: DXGI_FORMAT_B8G8R8A8_UNORM,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Usage: D3D11_USAGE_DEFAULT,
        BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32,
        CPUAccessFlags: 0,
        MiscFlags: 0,
    };
    let mut texture = None;
    unsafe { gpu.device.CreateTexture2D(&desc, None, Some(&mut texture))? };
    texture.ok_or_else(windows::core::Error::empty)
}

impl Highlighter {
    /// `size` is the recorded area in display picture pixels; `scale` the display's DPI scale.
    pub fn new(gpu: &Gpu, size: (u32, u32), mapping: Mapping, scale: f32) -> Result<Self> {
        let (width, height) = size;
        let base = texture(gpu, width, height)?;
        let canvas = texture(gpu, width, height)?;
        let (radius, line, font) = sizes(height, scale);
        unsafe {
            let factory: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_MULTI_THREADED, None)?;
            let surface: IDXGISurface = canvas.cast()?;
            let properties = D2D1_RENDER_TARGET_PROPERTIES {
                r#type: D2D1_RENDER_TARGET_TYPE_DEFAULT,
                pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED },
                dpiX: 96.0,
                dpiY: 96.0,
                usage: D2D1_RENDER_TARGET_USAGE_NONE,
                minLevel: D2D1_FEATURE_LEVEL_DEFAULT,
            };
            let target = factory.CreateDxgiSurfaceRenderTarget(&surface, &properties)?;
            target.SetAntialiasMode(D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
            target.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            let brush = target.CreateSolidColorBrush(&D2D1_COLOR_F { r: 1.0, g: 1.0, b: 1.0, a: 1.0 }, None)?;
            let write: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
            let format = write.CreateTextFormat(&HSTRING::from("Segoe UI"), None, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, font, &HSTRING::from("en-us"))?;
            format.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
            Ok(Self { base, canvas, target, brush, write, format, width, height, mapping, radius, line, filled: std::cell::Cell::new(false) })
        }
    }

    /// Keeps `region` of a new display picture as the clean picture.
    pub fn keep(&self, gpu: &Gpu, picture: &ID3D11Texture2D, region: RECT) {
        let area = D3D11_BOX { left: region.left as u32, top: region.top as u32, front: 0, right: region.right as u32, bottom: region.bottom as u32, back: 1 };
        unsafe { gpu.context.CopySubresourceRegion(&self.base, 0, 0, 0, 0, picture, 0, Some(&area)) };
        self.filled.set(true);
    }

    /// Whether a picture has been kept yet; nothing is drawn before one has.
    pub fn has_picture(&self) -> bool {
        self.filled.get()
    }

    /// The whole canvas, for the converter.
    pub fn area(&self) -> RECT {
        RECT { left: 0, top: 0, right: self.width as i32, bottom: self.height as i32 }
    }

    /// Draws `shapes` onto a fresh copy of the clean picture, in `canvas`.
    pub fn draw(&self, gpu: &Gpu, shapes: &Shapes) -> Result<()> {
        unsafe {
            gpu.context.CopyResource(&self.canvas, &self.base);
            self.target.BeginDraw();
            for ring in &shapes.rings {
                self.ring(ring);
            }
            if let Some((text, alpha)) = &shapes.label {
                self.label(text, *alpha)?;
            }
            self.target.EndDraw(None, None)
        }
    }

    unsafe fn ring(&self, ring: &Ring) {
        let (x, y) = self.mapping.to_picture(ring.x, ring.y);
        let radius = self.radius * (0.6 + 0.4 * ring.grow);
        if x < -radius * 2.0 || y < -radius * 2.0 || x > self.width as f32 + radius * 2.0 || y > self.height as f32 + radius * 2.0 {
            return;
        }
        let (r, g, b) = colour(ring.button);
        let ellipse = D2D1_ELLIPSE { point: windows_numerics::Vector2 { X: x, Y: y }, radiusX: radius, radiusY: radius };
        self.brush.SetColor(&D2D1_COLOR_F { r, g, b, a: 0.28 * ring.alpha });
        self.target.FillEllipse(&ellipse, &self.brush);
        // A thin dark edge outside the coloured ring keeps it visible on light and dark screens.
        self.brush.SetColor(&D2D1_COLOR_F { r: 0.0, g: 0.0, b: 0.0, a: 0.35 * ring.alpha });
        let outer = D2D1_ELLIPSE { radiusX: radius + self.line, radiusY: radius + self.line, ..ellipse };
        self.target.DrawEllipse(&outer, &self.brush, self.line * 0.6, None);
        self.brush.SetColor(&D2D1_COLOR_F { r, g, b, a: 0.95 * ring.alpha });
        self.target.DrawEllipse(&ellipse, &self.brush, self.line, None);
    }

    unsafe fn label(&self, text: &str, alpha: f32) -> Result<()> {
        let wide: Vec<u16> = text.encode_utf16().collect();
        let layout = self.write.CreateTextLayout(&wide, &self.format, self.width as f32, self.height as f32)?;
        let mut metrics = DWRITE_TEXT_METRICS::default();
        layout.GetMetrics(&mut metrics)?;
        let font = self.format.GetFontSize();
        let (pad_x, pad_y) = (font * 0.6, font * 0.3);
        let width = (metrics.width + pad_x * 2.0).min(self.width as f32 - 8.0);
        let height = metrics.height + pad_y * 2.0;
        let left = ((self.width as f32 - width) / 2.0).max(4.0);
        let top = (self.height as f32 - height - (self.height as f32 * 0.06).max(font * 0.5)).max(4.0);
        let rect = D2D_RECT_F { left, top, right: left + width, bottom: top + height };
        self.brush.SetColor(&D2D1_COLOR_F { r: 0.08, g: 0.08, b: 0.08, a: 0.78 * alpha });
        self.target.FillRoundedRectangle(&D2D1_ROUNDED_RECT { rect, radiusX: font * 0.35, radiusY: font * 0.35 }, &self.brush);
        self.brush.SetColor(&D2D1_COLOR_F { r: 1.0, g: 1.0, b: 1.0, a: alpha });
        self.target.DrawTextLayout(windows_numerics::Vector2 { X: left + pad_x, Y: top + pad_y }, &layout, &self.brush, D2D1_DRAW_TEXT_OPTIONS_NONE);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pointer_lands_where_it_was_in_the_recorded_area() {
        let mapping = Mapping { display_x: 1920, display_y: -200, sx: 1.0, sy: 1.0, left: 100, top: 50 };
        assert_eq!(mapping.to_picture(2020, -150), (0.0, 0.0));
        assert_eq!(mapping.to_picture(2120, 0), (100.0, 150.0));
        let scaled = Mapping { sx: 1.5, sy: 1.5, ..mapping };
        assert_eq!(scaled.to_picture(2020, -100), (50.0, 100.0));
    }

    #[test]
    fn sizes_follow_the_display_scale_and_stay_inside_short_areas() {
        let (radius, line, font) = sizes(1080, 1.0);
        assert_eq!((radius, line), (18.0, 3.0));
        assert!((font - 34.56).abs() < 0.01, "{font}");
        assert_eq!(sizes(1080, 2.0).0, 36.0);
        assert_eq!(sizes(200, 1.0).2, 16.0, "8% of a short area");
        assert_eq!(sizes(40, 1.0).2, 10.0, "never unreadably small");
    }

    /// Draws a ring and a label onto a grey picture on the GPU and reads the result back.
    #[test]
    #[ignore = "needs a graphics card; run on the development PC"]
    fn clicks_and_keys_are_drawn_into_the_frame() {
        let _com = super::super::ComGuard::new();
        let gpu = Gpu::new().unwrap();
        let (width, height) = (640u32, 360u32);
        let grey = vec![0x80u8; (width * height * 4) as usize];
        let source = {
            let desc = D3D11_TEXTURE2D_DESC {
                Width: width,
                Height: height,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                Usage: D3D11_USAGE_DEFAULT,
                BindFlags: D3D11_BIND_SHADER_RESOURCE.0 as u32,
                CPUAccessFlags: 0,
                MiscFlags: 0,
            };
            let data = D3D11_SUBRESOURCE_DATA { pSysMem: grey.as_ptr() as _, SysMemPitch: width * 4, SysMemSlicePitch: 0 };
            let mut texture = None;
            unsafe { gpu.device.CreateTexture2D(&desc, Some(&data), Some(&mut texture)).unwrap() };
            texture.unwrap()
        };
        let mapping = Mapping { display_x: 0, display_y: 0, sx: 1.0, sy: 1.0, left: 0, top: 0 };
        let highlighter = Highlighter::new(&gpu, (width, height), mapping, 1.0).unwrap();
        highlighter.keep(&gpu, &source, highlighter.area());
        let shapes = Shapes { rings: vec![Ring { x: 100, y: 100, button: Button::Left, alpha: 1.0, grow: 1.0 }], label: Some(("Ctrl + C".into(), 1.0)) };
        highlighter.draw(&gpu, &shapes).unwrap();
        let staging = gpu.texture(width, height, DXGI_FORMAT_B8G8R8A8_UNORM, true).unwrap();
        let pixel = |canvas: &ID3D11Texture2D, x: u32, y: u32| -> [u8; 4] {
            unsafe {
                gpu.context.CopyResource(&staging, canvas);
                let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                gpu.context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).unwrap();
                let at = (mapped.pData as *const u8).add((y * mapped.RowPitch + x * 4) as usize);
                let value = [*at, *at.add(1), *at.add(2), *at.add(3)];
                gpu.context.Unmap(&staging, 0);
                value
            }
        };
        let on_ring = pixel(&highlighter.canvas, 118, 100);
        assert!(on_ring[2] > 0xC0 && on_ring[0] < 0x60, "amber ring at its radius: {on_ring:?}");
        let inside = pixel(&highlighter.canvas, 100, 100);
        assert!(inside[2] > inside[0], "tinted inside: {inside:?}");
        let dark = (200..440).filter(|x| pixel(&highlighter.canvas, *x, height - 40)[0] < 0x40).count();
        assert!(dark > 20, "a dark label across the bottom: {dark} dark pixels");
        assert_eq!(pixel(&highlighter.canvas, 600, 40), [0x80, 0x80, 0x80, 0x80], "the rest of the picture is untouched");
        assert_eq!(pixel(&highlighter.base, 118, 100), [0x80, 0x80, 0x80, 0x80], "the clean copy stays clean");
        // Nothing left to show: the next frame can use the clean copy again.
        highlighter.draw(&gpu, &Shapes::default()).unwrap();
        assert_eq!(pixel(&highlighter.canvas, 118, 100), [0x80, 0x80, 0x80, 0x80]);
    }
}
