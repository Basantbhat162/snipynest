use std::sync::atomic::{AtomicBool, Ordering};
use windows_sys::Win32::Foundation::POINT;
use windows_sys::Win32::Graphics::Gdi::*;
static CAPTURING: AtomicBool = AtomicBool::new(false);
pub fn in_progress() -> bool { CAPTURING.load(Ordering::SeqCst) }
pub struct CaptureGuard;
impl CaptureGuard {
    pub fn begin() -> Result<Self, String> {
        if CAPTURING.swap(true, Ordering::SeqCst) {
            Err("A screen capture is already in progress".into())
        } else {
            Ok(Self)
        }
    }
}
impl Drop for CaptureGuard {
    fn drop(&mut self) {
        CAPTURING.store(false, Ordering::SeqCst);
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct ScreenRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}
/// Physical bounds of every display in the extended desktop, including negative origins.
pub fn desktop_rect() -> Result<ScreenRect, String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    let rect = unsafe { ScreenRect {x:GetSystemMetrics(SM_XVIRTUALSCREEN),y:GetSystemMetrics(SM_YVIRTUALSCREEN),width:GetSystemMetrics(SM_CXVIRTUALSCREEN),height:GetSystemMetrics(SM_CYVIRTUALSCREEN)} };
    pixel_length(rect.width, rect.height)?;
    Ok(rect)
}
/// Windows' own number for each display (`\\.\DISPLAY2` is 2), the number Settings › Display
/// shows in most setups; 0 when Windows doesn't say.
pub fn display_numbers(displays: &[ScreenRect]) -> Vec<u32> {
    use windows_sys::Win32::Foundation::POINT;
    displays.iter().map(|display| unsafe {
        let centre = POINT { x: display.x + display.width / 2, y: display.y + display.height / 2 };
        let monitor = MonitorFromPoint(centre, MONITOR_DEFAULTTONULL);
        if monitor.is_null() { return 0; }
        let mut info: MONITORINFOEXW = std::mem::zeroed();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(monitor, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO) == 0 { return 0; }
        let end = info.szDevice.iter().position(|&unit| unit == 0).unwrap_or(info.szDevice.len());
        display_number(&String::from_utf16_lossy(&info.szDevice[..end])).unwrap_or(0)
    }).collect()
}
/// The number at the end of a display's device name, such as `\\.\DISPLAY3`.
pub fn display_number(device: &str) -> Option<u32> {
    let name = device.trim_start_matches(['\\', '.']);
    let digits = name.strip_prefix("DISPLAY").or_else(|| name.strip_prefix("display"))?;
    digits.parse().ok().filter(|number| *number > 0)
}
pub fn desktop_monitors(bounds: ScreenRect) -> Vec<ScreenRect> {
    unsafe extern "system" fn collect(_:HMONITOR,_:HDC,rect:*mut windows_sys::Win32::Foundation::RECT,data:isize)->i32 {
        if let Some(rect)=rect.as_ref(){
            (*(data as *mut Vec<ScreenRect>)).push(ScreenRect{x:rect.left,y:rect.top,width:rect.right-rect.left,height:rect.bottom-rect.top});
        }
        1
    }
    let mut monitors=Vec::new();
    unsafe {EnumDisplayMonitors(std::ptr::null_mut(),std::ptr::null(),Some(collect),&mut monitors as *mut _ as isize);}
    if monitors.is_empty(){monitors.push(bounds);}
    monitors
}
/// Snapshot the monitor under the pointer, optionally using its taskbar-free bounds.
pub fn monitor_at(cursor: (i32, i32), exclude_taskbar: bool) -> Result<ScreenRect, String> {
    unsafe {
        let monitor = MonitorFromPoint(
            POINT {
                x: cursor.0,
                y: cursor.1,
            },
            MONITOR_DEFAULTTONEAREST,
        );
        let mut info: MONITORINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if monitor.is_null() || GetMonitorInfoW(monitor, &mut info) == 0 {
            return Err("Windows could not find the monitor to capture".into());
        }
        let mut rect = capture_bounds(info.rcMonitor, info.rcWork, exclude_taskbar)?;
        if exclude_taskbar {
            // An auto-hidden taskbar can be revealed over rcWork. Inspect only shell taskbars.
            windows_sys::Win32::UI::WindowsAndMessaging::EnumWindows(
                Some(exclude_visible_taskbar),
                &mut rect as *mut _ as isize,
            );
        }
        Ok(rect)
    }
}
unsafe extern "system" fn exclude_visible_taskbar(
    hwnd: windows_sys::Win32::Foundation::HWND,
    data: isize,
) -> i32 {
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    let mut name = [0u16; 64];
    let count = GetClassNameW(hwnd, name.as_mut_ptr(), 64);
    let class = String::from_utf16_lossy(&name[..count.max(0) as usize]);
    if (class == "Shell_TrayWnd" || class == "Shell_SecondaryTrayWnd") && IsWindowVisible(hwnd) != 0
    {
        let mut bar = std::mem::zeroed();
        if GetWindowRect(hwnd, &mut bar) != 0 {
            trim_taskbar(&mut *(data as *mut ScreenRect), bar);
        }
    }
    1
}
fn trim_taskbar(rect: &mut ScreenRect, bar: windows_sys::Win32::Foundation::RECT) {
    let right = rect.x + rect.width;
    let bottom = rect.y + rect.height;
    let width = (right.min(bar.right) - rect.x.max(bar.left)).max(0);
    let height = (bottom.min(bar.bottom) - rect.y.max(bar.top)).max(0);
    if width == 0 || height == 0 {
        return;
    }
    if width >= rect.width / 2 && height < rect.height / 4 {
        if bar.top <= rect.y {
            rect.y = bar.bottom.min(bottom);
            rect.height = bottom - rect.y;
        } else if bar.bottom >= bottom {
            rect.height = bar.top - rect.y;
        }
    } else if height >= rect.height / 2 && width < rect.width / 4 {
        if bar.left <= rect.x {
            rect.x = bar.right.min(right);
            rect.width = right - rect.x;
        } else if bar.right >= right {
            rect.width = bar.left - rect.x;
        }
    }
}
#[cfg(test)]
mod work_bounds_tests {
    use super::*;
    use windows_sys::Win32::Foundation::RECT;
    fn r(left: i32, top: i32, right: i32, bottom: i32) -> RECT {
        RECT {
            left,
            top,
            right,
            bottom,
        }
    }
    #[test]
    fn work_bounds_handle_all_edges_negative_coordinates_and_full_monitor_opt_out() {
        let monitor = r(-2560, -400, 0, 1040);
        for work in [
            r(-2560, -400, 0, 1000),
            r(-2560, -360, 0, 1040),
            r(-2520, -400, 0, 1040),
            r(-2560, -400, -40, 1040),
        ] {
            let bounds = capture_bounds(monitor, work, true).unwrap();
            assert_eq!(
                (bounds.x, bounds.y, bounds.width, bounds.height),
                (
                    work.left,
                    work.top,
                    work.right - work.left,
                    work.bottom - work.top
                )
            );
            assert_eq!(
                capture_bounds(monitor, work, false).unwrap(),
                ScreenRect {
                    x: -2560,
                    y: -400,
                    width: 2560,
                    height: 1440
                }
            );
        }
        assert!(capture_bounds(monitor, r(-2600, -400, 0, 1040), true).is_err());
    }
    #[test]
    fn revealed_auto_hide_taskbars_trim_only_the_selected_monitor_edge() {
        let mut bounds = ScreenRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        };
        trim_taskbar(&mut bounds, r(0, 1032, 1920, 1080));
        assert_eq!(bounds.height, 1032);
        trim_taskbar(&mut bounds, r(-1920, 0, 0, 1080));
        assert_eq!(bounds.width, 1920);
        trim_taskbar(&mut bounds, r(0, 100, 1920, 200));
        assert_eq!(bounds.height, 1032);
        trim_taskbar(&mut bounds, r(0, 0, 48, 1080));
        assert_eq!((bounds.x, bounds.width), (48, 1872));
    }
}
fn capture_bounds(
    monitor: windows_sys::Win32::Foundation::RECT,
    work: windows_sys::Win32::Foundation::RECT,
    exclude: bool,
) -> Result<ScreenRect, String> {
    let r = if exclude { work } else { monitor };
    if r.left < monitor.left
        || r.top < monitor.top
        || r.right > monitor.right
        || r.bottom > monitor.bottom
        || r.left >= r.right
        || r.top >= r.bottom
    {
        return Err("Windows reported invalid monitor work bounds".into());
    }
    Ok(ScreenRect {
        x: r.left,
        y: r.top,
        width: r.right - r.left,
        height: r.bottom - r.top,
    })
}
fn pixel_length(width: i32, height: i32) -> Result<usize, String> {
    if width <= 0 || height <= 0 || (width as u64) * (height as u64) > 32_000_000 {
        return Err("This desktop exceeds the 32 megapixel capture limit".into());
    }
    Ok(width as usize * height as usize * 4)
}
struct GdiCapture {
    screen: HDC,
    memory: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
}
impl Drop for GdiCapture {
    fn drop(&mut self) {
        unsafe {
            if !self.previous.is_null() {
                SelectObject(self.memory, self.previous);
            }
            if !self.bitmap.is_null() {
                DeleteObject(self.bitmap as _);
            }
            if !self.memory.is_null() {
                DeleteDC(self.memory);
            }
            if !self.screen.is_null() {
                ReleaseDC(std::ptr::null_mut(), self.screen);
            }
        }
    }
}
fn bgra_to_rgba(pixels: &mut [u8]) {
    for pixel in pixels.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        pixel[3] = 255;
    }
}
/// A bounded, top-down opaque BGRA frame. BMP transport needs no PNG/base64 work.
pub struct CaptureFrame {
    pub width: i32,
    pub height: i32,
    bmp: Vec<u8>,
}
impl CaptureFrame {
    pub fn from_bgra(width: i32, height: i32, pixels: Vec<u8>) -> Result<Self, String> {
        let mut bmp = Vec::with_capacity(54 + pixels.len());
        bmp.resize(54, 0);
        bmp.extend_from_slice(&pixels);
        Self::from_bmp_buffer(width, height, bmp)
    }
    /// `bmp` is 54 reserved header bytes followed by top-down BGRA pixels. Capturing straight
    /// into this buffer avoids copying a whole desktop frame to prepend the header.
    fn from_bmp_buffer(width: i32, height: i32, mut bmp: Vec<u8>) -> Result<Self, String> {
        let length = pixel_length(width, height)?;
        if bmp.len() != 54 + length { return Err("Invalid frame length".into()); }
        for pixel in bmp[54..].chunks_exact_mut(4) { pixel[3] = 255; }
        bmp[..2].copy_from_slice(b"BM");
        bmp[2..6].copy_from_slice(&((54 + length) as u32).to_le_bytes());
        bmp[6..10].fill(0);
        bmp[10..14].copy_from_slice(&54u32.to_le_bytes());
        bmp[14..18].copy_from_slice(&40u32.to_le_bytes());
        bmp[18..22].copy_from_slice(&width.to_le_bytes());
        bmp[22..26].copy_from_slice(&(-height).to_le_bytes());
        bmp[26..28].copy_from_slice(&1u16.to_le_bytes());
        bmp[28..30].copy_from_slice(&32u16.to_le_bytes());
        bmp[30..34].fill(0);
        bmp[34..38].copy_from_slice(&(length as u32).to_le_bytes());
        bmp[38..54].fill(0);
        Ok(Self { width, height, bmp })
    }
    pub fn bmp(&self) -> &[u8] { &self.bmp }
    /// Top-down opaque BGRA pixels, `width * height * 4` bytes.
    pub fn pixels(&self) -> &[u8] { &self.bmp[54..] }
    /// Top-down BGRA pixels of `selection`, copied row by row from the frame.
    pub fn crop_bgra(&self, selection: ScreenRect) -> Result<Vec<u8>, String> {
        if selection.x < 0 || selection.y < 0 || selection.width < 1 || selection.height < 1
            || i64::from(selection.x) + i64::from(selection.width) > i64::from(self.width)
            || i64::from(selection.y) + i64::from(selection.height) > i64::from(self.height) {
            return Err("The selection is outside this capture".into());
        }
        let mut pixels = Vec::with_capacity(pixel_length(selection.width, selection.height)?);
        for y in selection.y..selection.y + selection.height {
            let start = 54 + (y as usize * self.width as usize + selection.x as usize) * 4;
            pixels.extend_from_slice(&self.bmp[start..start + selection.width as usize * 4]);
        }
        Ok(pixels)
    }
    pub fn png(&self, selection: ScreenRect) -> Result<Vec<u8>, String> {
        png_from_bgra(selection.width as u32, selection.height as u32, &self.crop_bgra(selection)?, false)
    }
}
/// Encodes opaque top-down BGRA as PNG. `fast` trades file size for speed; use it only for
/// the clipboard copy, because history re-encodes its own normalised original.
pub fn png_from_bgra(width: u32, height: u32, bgra: &[u8], fast: bool) -> Result<Vec<u8>, String> {
    use image::ImageEncoder;
    let mut rgba = bgra.to_vec();
    bgra_to_rgba(&mut rgba);
    let mut bytes = Vec::new();
    let compression = if fast { image::codecs::png::CompressionType::Fast } else { image::codecs::png::CompressionType::Default };
    image::codecs::png::PngEncoder::new_with_quality(&mut bytes, compression, image::codecs::png::FilterType::Adaptive)
        .write_image(&rgba, width, height, image::ExtendedColorType::Rgba8)
        .map_err(|e| e.to_string())?;
    if bytes.len() > crate::storage::blob::MAX_ENCODED_IMAGE_BYTES { return Err("Image exceeds the 64 MiB limit".into()); }
    Ok(bytes)
}
pub fn capture_png(rect: ScreenRect) -> Result<Vec<u8>, String> {
    capture_frame(rect)?.png(ScreenRect { x: 0, y: 0, ..rect })
}
pub fn capture_frame(rect: ScreenRect) -> Result<CaptureFrame, String> {
    let length = pixel_length(rect.width, rect.height)?;
    let mut capture = GdiCapture {
        screen: std::ptr::null_mut(),
        memory: std::ptr::null_mut(),
        bitmap: std::ptr::null_mut(),
        previous: std::ptr::null_mut(),
    };
    unsafe {
        capture.screen = GetDC(std::ptr::null_mut());
        if capture.screen.is_null() {
            return Err("Windows screen capture is unavailable in this session".into());
        }
        capture.memory = CreateCompatibleDC(capture.screen);
        // A top-down 32-bit DIB section lives in system memory, so BitBlt writes the pixels
        // where they can be read directly: no GetDIBits conversion pass afterwards.
        let mut info: BITMAPINFO = std::mem::zeroed();
        info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = rect.width;
        info.bmiHeader.biHeight = -rect.height;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB;
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        capture.bitmap = CreateDIBSection(capture.screen, &info, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        if capture.memory.is_null() || capture.bitmap.is_null() || bits.is_null() {
            return Err("Windows could not allocate the screen capture".into());
        }
        capture.previous = SelectObject(capture.memory, capture.bitmap as _);
        if capture.previous.is_null() || capture.previous as isize == -1 {
            capture.previous = std::ptr::null_mut();
            return Err("Windows could not prepare the screen capture".into());
        }
        // Display layouts can contain gaps. Never export uninitialized bitmap pixels there.
        PatBlt(capture.memory,0,0,rect.width,rect.height,BLACKNESS);
        if BitBlt(
            capture.memory,
            0,
            0,
            rect.width,
            rect.height,
            capture.screen,
            rect.x,
            rect.y,
            SRCCOPY | CAPTUREBLT,
        ) == 0
        {
            return Err("Windows could not capture this screen".into());
        }
        GdiFlush();
        let mut bmp = Vec::with_capacity(54 + length);
        bmp.resize(54, 0);
        bmp.extend_from_slice(std::slice::from_raw_parts(bits as *const u8, length));
        // Pixel transfer is complete; release the native bitmap before PNG encoding.
        drop(capture);
        CaptureFrame::from_bmp_buffer(rect.width, rect.height, bmp)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn display_numbers_come_from_windows_device_names() {
        assert_eq!(display_number(r"\\.\DISPLAY3"), Some(3));
        assert_eq!(display_number(r"\\.\DISPLAY12"), Some(12));
        assert_eq!(display_number("DISPLAY1"), Some(1));
        assert_eq!(display_number(r"\\.\DISPLAY0"), None);
        assert_eq!(display_number(r"\\.\DISPLAY"), None);
        assert_eq!(display_number(r"\\.\WinDisc"), None);
        assert_eq!(display_number(""), None);
    }
    #[test]
    fn binary_frame_and_native_crop_preserve_every_source_pixel() {
        let frame=CaptureFrame::from_bgra(3,2,vec![3,2,1,0, 6,5,4,0, 9,8,7,0, 12,11,10,0, 15,14,13,0, 18,17,16,0]).unwrap();
        let bmp=image::load_from_memory_with_format(frame.bmp(),image::ImageFormat::Bmp).unwrap().to_rgba8();
        assert_eq!(bmp.get_pixel(0,0).0,[1,2,3,255]);
        assert_eq!(bmp.get_pixel(2,1).0,[16,17,18,255]);
        let png=frame.png(ScreenRect{x:1,y:0,width:2,height:2}).unwrap();
        let cropped=image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!(cropped.dimensions(),(2,2));
        for y in 0..2 {for x in 0..2 {assert_eq!(cropped.get_pixel(x,y),bmp.get_pixel(x+1,y));}}
        assert!(frame.png(ScreenRect{x:-1,y:0,width:2,height:2}).is_err());
        // The fast clipboard encoding is lossless too: same pixels, only larger output.
        let crop=ScreenRect{x:1,y:0,width:2,height:2};
        let fast=image::load_from_memory(&png_from_bgra(2,2,&frame.crop_bgra(crop).unwrap(),true).unwrap()).unwrap().to_rgba8();
        assert_eq!(fast,cropped);
        assert!(frame.png(ScreenRect{x:1,y:0,width:i32::MAX,height:2}).is_err());
        assert!(CaptureFrame::from_bgra(3,2,vec![0;4]).is_err());
    }
    #[test]
    #[ignore="Synthetic encoding benchmark; run explicitly, not a latency assertion"]
    fn synthetic_frame_transport_benchmark() {
        for (width,height) in [(1920,1080),(3840,2160)] {
            let pixels:Vec<u8>=(0..width*height*4).map(|i|((i*31+i/103)%256) as u8).collect();
            let mut binary=Vec::new(); let mut compressed=Vec::new();
            for _ in 0..10 {
                let start=std::time::Instant::now();
                let frame=CaptureFrame::from_bgra(width,height,pixels.clone()).unwrap();
                std::hint::black_box(frame.bmp().to_vec());
                binary.push(start.elapsed().as_secs_f64()*1000.);
                let start=std::time::Instant::now();
                std::hint::black_box(frame.png(ScreenRect{x:0,y:0,width,height}).unwrap());
                compressed.push(start.elapsed().as_secs_f64()*1000.);
            }
            binary.sort_by(f64::total_cmp);compressed.sort_by(f64::total_cmp);
            eprintln!("Synthetic {width}x{height}: BMP construction+binary copy median={:.2}ms, PNG compression alone median={:.2}ms",binary[5],compressed[5]);
        }
    }
    #[test]
    #[ignore="Reads the live desktop into memory (nothing is saved); run explicitly for timing"]
    fn live_desktop_capture_timing() {
        let rect=desktop_rect().unwrap();
        let mut capture=Vec::new(); let mut copy=Vec::new();
        for _ in 0..7 {
            let start=std::time::Instant::now();
            let frame=capture_frame(rect).unwrap();
            capture.push(start.elapsed().as_secs_f64()*1000.);
            let start=std::time::Instant::now();
            std::hint::black_box(frame.bmp().to_vec());
            copy.push(start.elapsed().as_secs_f64()*1000.);
        }
        capture.sort_by(f64::total_cmp);copy.sort_by(f64::total_cmp);
        eprintln!("Live desktop {}x{}: one BitBlt median={:.1}ms max={:.1}ms; BMP copy for IPC median={:.1}ms",rect.width,rect.height,capture[3],capture[6],copy[3]);
    }
    #[test]
    fn live_extended_desktop_bounds_enclose_all_attached_monitors() {
        let bounds=desktop_rect().unwrap();
        let screens=desktop_monitors(bounds);
        assert!(!screens.is_empty());
        for screen in &screens {
            assert!(screen.x>=bounds.x && screen.y>=bounds.y);
            assert!(screen.x+screen.width<=bounds.x+bounds.width && screen.y+screen.height<=bounds.y+bounds.height);
        }
        assert_eq!(screens.iter().map(|screen|screen.x).min(),Some(bounds.x));
        assert_eq!(screens.iter().map(|screen|screen.y).min(),Some(bounds.y));
        eprintln!("Extended desktop: {} displays, {}x{} physical pixels",screens.len(),bounds.width,bounds.height);
    }
    #[test]
    fn capture_guard_rejects_reentry_and_releases_on_drop() {
        let first = CaptureGuard::begin().unwrap();
        assert!(CaptureGuard::begin().is_err());
        drop(first);
        assert!(CaptureGuard::begin().is_ok());
    }
    #[test]
    fn capture_dimensions_are_bounded_without_coordinate_assumptions() {
        assert_eq!(pixel_length(3840, 2160).unwrap(), 3840 * 2160 * 4);
        assert!(pixel_length(0, 10).is_err());
        assert!(pixel_length(-1, 10).is_err());
        assert!(pixel_length(i32::MAX, i32::MAX).is_err());
        assert!(pixel_length(8000, 8000).is_err());
    }
    #[test]
    fn screen_pixels_preserve_rgb_and_are_opaque() {
        let mut pixels = [10, 20, 30, 0, 100, 110, 120, 0];
        bgra_to_rgba(&mut pixels);
        assert_eq!(pixels, [30, 20, 10, 255, 120, 110, 100, 255]);
    }
}

#[tauri::command]
pub async fn capture_monitor(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::{Emitter, Manager};
    let _guard = CaptureGuard::begin()?;
    // The Library comes back once the monitor is captured, or when the capture fails.
    let _restore = crate::window::library::RestoreAfterCapture::new(&app);
    let state = app.state::<crate::AppState>();
    if state.native_drag_active.load(Ordering::Relaxed)
        || state.window_move_active.load(Ordering::Relaxed)
    {
        return Err("Finish the current drag before capturing the screen".into());
    }
    let (send, receive) = std::sync::mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let result = (|| {
            let mut cursor = POINT { x: 0, y: 0 };
            if unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut cursor) }
                == 0
            {
                return Err("Windows could not locate the pointer".to_string());
            }
            let rect = monitor_at(
                (cursor.x, cursor.y),
                handle
                    .state::<crate::AppState>()
                    .preferences
                    .read()
                    .exclude_taskbar,
            )?;
            let area = crate::window::monitor_work_area_at((cursor.x, cursor.y));
            crate::quick_clipboard::dismiss(&handle, None)?;
            crate::window::library::hide_for_capture(&handle)?;
            if handle.get_webview_window("capture-pad").is_some() {
                crate::window::hide_pad_native(&handle)?;
            }
            Ok((rect, area))
        })();
        let _ = send.send(result);
    })
    .map_err(|e| e.to_string())?;
    let (rect, area) = tauri::async_runtime::spawn_blocking(move || receive.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "Screen preparation did not complete")??;
    let db = state.db.clone();
    let paused = state.capture_paused.clone();
    let arrivals = state.image_arrivals.clone();
    let (clip, copied) = tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(std::time::Duration::from_millis(40));
        let png = capture_png(rect)?;
        let copied = crate::clipboard::win32::set_clipboard_image(&png);
        let clip = if paused.load(Ordering::Relaxed) {
            None
        } else {
            let clip = db
                .insert_image(&png, Some("SnipyNest"), None)
                .map_err(|e| {
                    if copied {
                        format!("Screenshot copied, but history could not save it: {e}")
                    } else {
                        format!("Screenshot could not be copied or saved: {e}")
                    }
                })?;
            // Own clipboard writes are ignored. Remember this explicit capture to avoid replaying restored images.
            arrivals.lock().should_notify(&clip.hash, None);
            Some(clip)
        };
        Ok::<_, String>((clip, copied))
    })
    .await
    .map_err(|e| e.to_string())??;
    let retained = clip.is_some();
    if let Some(clip) = clip {
        let _ = app.emit("new-clip", &clip);
        let handle = app.clone();
        app.run_on_main_thread(move || crate::window::image_arrived(&handle, &clip, area, copied))
            .map_err(|e| e.to_string())?;
    }
    if copied {
        Ok(())
    } else if retained {
        Err("Screenshot saved in history, but the clipboard is busy. Open history and choose Copy again.".into())
    } else {
        Err("The clipboard is busy and monitoring is paused. Retry quick capture.".into())
    }
}
