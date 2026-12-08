use std::thread::sleep;
use std::time::Duration;

use windows_sys::Win32::Foundation::{CloseHandle, GlobalFree, HANDLE, HGLOBAL, HWND};
use windows_sys::Win32::Graphics::Gdi::{BITMAPV4HEADER, BITMAPV5HEADER, BI_BITFIELDS};
use windows_sys::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardOwner,
    IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows_sys::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
};

pub const CF_TEXT: u32 = 1;
pub const CF_BITMAP: u32 = 2;
pub const CF_DIB: u32 = 8;
pub const CF_UNICODETEXT: u32 = 13;
pub const CF_HDROP: u32 = 15;
pub const CF_DIBV5: u32 = 17;

pub struct ClipboardItem {
    pub pdf: Option<Vec<u8>>,
    pub text: Option<String>,
    pub image_png: Option<Vec<u8>>,
    pub source_app: Option<String>,
    pub source_title: Option<String>,
    /// Copied by SnipyNest's browser extension: a deliberate capture, always worth a toast.
    pub marked: bool,
}

/// Safely open clipboard with retry loop to handle external process locks
pub fn open_clipboard_with_retry(hwnd: HWND, max_retries: usize) -> bool {
    for attempt in 0..=max_retries {
        unsafe {
            if OpenClipboard(hwnd) != 0 {
                return true;
            }
        }
        if attempt < max_retries {
            sleep(Duration::from_millis(10 * (1u64 << attempt.min(4))));
        }
    }
    false
}

/// Check if clipboard content is flagged as sensitive (password managers)
pub fn is_clipboard_ignored() -> bool {
    has_exclusion_marker(|name| unsafe {
        let name: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        let format = RegisterClipboardFormatW(name.as_ptr());
        format != 0 && IsClipboardFormatAvailable(format) != 0
    })
}

fn has_exclusion_marker(mut available: impl FnMut(&str) -> bool) -> bool {
    ["Clipboard Viewer Ignore", "ExcludeClipboardContentFromMonitorProcessing", "ExcludeClipboardContentFromMonitor"]
        .into_iter().any(&mut available)
}

#[cfg(test)]
mod exclusion_tests {
    #[test]
    fn canonical_and_legacy_producer_exclusions_are_respected() {
        for marker in ["ExcludeClipboardContentFromMonitorProcessing", "ExcludeClipboardContentFromMonitor", "Clipboard Viewer Ignore"] {
            assert!(super::has_exclusion_marker(|name| name == marker), "Missing producer marker: {marker}");
        }
        assert!(!super::has_exclusion_marker(|_| false));
    }
}

/// Query active foreground window title and real executable name
pub fn get_foreground_app_info() -> (Option<String>, Option<String>) {
    get_window_app_info(unsafe { GetForegroundWindow() })
}

fn get_window_app_info(hwnd: HWND) -> (Option<String>, Option<String>) {
    unsafe {
        if hwnd.is_null() {
            return (None, None);
        }

        // Get window title
        let mut title_buf = [0u16; 512];
        let len = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), 512);
        let title = if len > 0 {
            Some(String::from_utf16_lossy(&title_buf[..len as usize]))
        } else {
            None
        };

        // Get process ID
        let mut process_id = 0u32;
        GetWindowThreadProcessId(hwnd, &mut process_id);

        let app_name = if process_id != 0 {
            let mut resolved_name = None;
            let process_handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process_id);
            if !process_handle.is_null() {
                let mut path_buf = [0u16; 1024];
                let mut size = 1024u32;
                if QueryFullProcessImageNameW(process_handle, 0, path_buf.as_mut_ptr(), &mut size)
                    != 0
                    && size > 0
                {
                    let full_path = String::from_utf16_lossy(&path_buf[..size as usize]);
                    if let Some(file_name) = std::path::Path::new(&full_path).file_name() {
                        resolved_name = Some(file_name.to_string_lossy().to_string());
                    } else {
                        resolved_name = Some(full_path);
                    }
                }
                CloseHandle(process_handle);
            }
            resolved_name.or_else(|| Some(format!("PID:{}", process_id)))
        } else {
            None
        };

        (app_name, title)
    }
}

/// Read current clipboard content (text or image)
pub fn read_clipboard_content() -> Option<ClipboardItem> {
    read_snapshot(None)
}

pub fn read_clipboard_sequence(sequence:u32) -> Option<ClipboardItem> {
    read_snapshot(Some(sequence))
}

fn read_snapshot(expected:Option<u32>) -> Option<ClipboardItem> {
    if !open_clipboard_with_retry(std::ptr::null_mut(), 5) {
        crate::perf::mark("arrival", "clipboard_busy");
        return None;
    }

    if expected.is_some_and(|sequence| sequence != unsafe { windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber() }) {
        unsafe {CloseClipboard();} return None;
    }

    if is_clipboard_ignored() {
        unsafe {
            CloseClipboard();
        }
        return None;
    }
    let owner = unsafe { GetClipboardOwner() };
    let (source_app, source_title) = if owner.is_null() {
        get_foreground_app_info()
    } else {
        get_window_app_info(owner)
    };
    let mut item = None;

    unsafe {
        // Security Invariant: Respect CanIncludeInClipboardHistory == 0 (password managers)
        let can_include_name: Vec<u16> = "CanIncludeInClipboardHistory\0".encode_utf16().collect();
        let fmt_history = RegisterClipboardFormatW(can_include_name.as_ptr());
        if fmt_history != 0 && IsClipboardFormatAvailable(fmt_history) != 0 {
            let handle = GetClipboardData(fmt_history);
            if !handle.is_null() {
                let ptr = GlobalLock(handle as HGLOBAL);
                if !ptr.is_null() {
                    let size = GlobalSize(handle as HGLOBAL);
                    if size >= 4 {
                        let val = *(ptr as *const u32);
                        GlobalUnlock(handle as HGLOBAL);
                        if val == 0 {
                            CloseClipboard();
                            return None;
                        }
                    } else {
                        GlobalUnlock(handle as HGLOBAL);
                    }
                }
            }
        }

        let marked = read_registered_format("Web Custom Format Map", 64 * 1024)
            .is_some_and(|metadata| super::pdf::capture_marker(&metadata));
        // Explicit PDF capture carries a normal PNG for paste plus a Chromium custom format.
        if let Some(pdf) = read_registered_format("Web Custom Format Map", 64 * 1024)
            .and_then(|metadata| super::pdf::format_name(&metadata))
            .and_then(|name| read_registered_format(&name, super::pdf::MAX_PDF_BYTES))
            .filter(|bytes| super::pdf::valid_pdf(bytes))
        {
            let remaining = 64 * 1024 * 1024 - pdf.len();
            let image_png = read_registered_format("PNG", remaining)
                .or_else(|| read_registered_format("image/png", remaining));
            CloseClipboard();
            return Some(ClipboardItem {
                pdf: Some(pdf),
                image_png,
                text: None,
                source_app,
                source_title,
                marked,
            });
        }

        // Spreadsheet and document copies (Excel cells, OneNote or Word text) also offer a
        // picture of the selection. When such a copy carries real text, the text is the clip.
        let markers = TEXT_DOCUMENT_FORMATS.iter().copied().filter(|name| {
            let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
            let format = RegisterClipboardFormatW(wide.as_ptr());
            format != 0 && IsClipboardFormatAvailable(format) != 0
        }).count();
        if markers > 0 {
            if let Some(text) = read_unicode_text() {
                CloseClipboard();
                return Some(ClipboardItem { pdf: None, text: Some(text), image_png: None, source_app, source_title, marked });
            }
        }

        // Priority 1: Check for registered PNG ("image/png" for Chrome/Brave/Edge and "PNG" for Office/Photoshop)
        let png_fmt_names = ["image/png\0", "PNG\0"];
        for name in &png_fmt_names {
            if item.is_some() {
                break;
            }
            let wide_name: Vec<u16> = name.encode_utf16().collect();
            let cf_png = RegisterClipboardFormatW(wide_name.as_ptr());
            if cf_png != 0 && IsClipboardFormatAvailable(cf_png) != 0 {
                let handle = GetClipboardData(cf_png);
                if !handle.is_null() {
                    let ptr = GlobalLock(handle as HGLOBAL);
                    if !ptr.is_null() {
                        let size = GlobalSize(handle as HGLOBAL);
                        let slice = std::slice::from_raw_parts(
                            ptr as *const u8,
                            size.min(crate::storage::blob::MAX_ENCODED_IMAGE_BYTES),
                        );
                        // Verify standard PNG magic signature: 0x89 'P' 'N' 'G' 0x0D 0x0A 0x1A 0x0A
                        if slice.len() > 8
                            && slice.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
                        {
                            let clean_bytes = slice.to_vec();

                            item = Some(ClipboardItem {
                                pdf: None,
                                text: None,
                                image_png: Some(clean_bytes),
                                source_app: source_app.clone(),
                                source_title: source_title.clone(),
                                marked,
                            });
                        }
                        GlobalUnlock(handle as HGLOBAL);
                    }
                }
            }
        }

        // Snapshot a packed DIB, then release the global clipboard before decoding.
        // Both header families use the same checked parser for mask/palette offsets.
        if item.is_none() {
            for format in [CF_DIBV5, CF_DIB] {
                if IsClipboardFormatAvailable(format)==0 {continue;}
                let handle=GetClipboardData(format) as HGLOBAL;
                if handle.is_null(){continue;}
                let size=GlobalSize(handle);
                if size<40 || size>crate::storage::blob::MAX_ENCODED_IMAGE_BYTES {continue;}
                let ptr=GlobalLock(handle);
                if ptr.is_null(){continue;}
                let bytes=std::slice::from_raw_parts(ptr as *const u8,size).to_vec();
                GlobalUnlock(handle);CloseClipboard();
                let image=super::dib::png(&bytes);
                if image.is_err(){crate::perf::mark_with("arrival","dib_unreadable",||format!("bytes={size}"));}
                return image.ok().map(|image_png| ClipboardItem{pdf:None,text:None,image_png:Some(image_png),source_app,source_title,marked});
            }
        }

        // Priority 3: Unicode text.
        if item.is_none() {
            if let Some(text) = read_unicode_text() {
                item = Some(ClipboardItem { pdf: None, text: Some(text), image_png: None, source_app: source_app.clone(), source_title, marked });
            }
        }
        if item.is_none() {
            // Which kinds were offered, never their contents: to tell why an app's copy is missed.
            crate::perf::mark_with("arrival", "nothing_readable", || {
                let has = |name: &str| { let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect(); IsClipboardFormatAvailable(RegisterClipboardFormatW(wide.as_ptr())) != 0 };
                format!("png={},dib={},text={},html={},app={}", u8::from(has("PNG") || has("image/png")), u8::from(IsClipboardFormatAvailable(CF_DIB) != 0), u8::from(IsClipboardFormatAvailable(CF_UNICODETEXT) != 0), u8::from(has("HTML Format")), source_app.as_deref().unwrap_or("-"))
            });
        }

        CloseClipboard();
    }

    item
}

/// Formats that mark a copy as a document or spreadsheet selection rather than a picture.
/// Pictures copied on their own (Paint, Snipping Tool, a browser's Copy image) carry none of
/// these, and a lone picture copied from Word carries only blank text, so both stay images.
/// "HTML Format" is deliberately absent: browsers add it, with text, to copied images.
pub const TEXT_DOCUMENT_FORMATS: [&str; 5] = ["Csv", "Biff12", "Biff8", "XML Spreadsheet", "Rich Text Format"];

/// Non-blank CF_UNICODETEXT, bounded to 2 Mi characters. Caller holds the clipboard.
unsafe fn read_unicode_text() -> Option<String> {
    if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
        return None;
    }
    let handle = GetClipboardData(CF_UNICODETEXT);
    if handle.is_null() {
        return None;
    }
    let ptr = GlobalLock(handle as HGLOBAL);
    if ptr.is_null() {
        return None;
    }
    let wide_ptr = ptr as *const u16;
    let max_len = (GlobalSize(handle as HGLOBAL) / 2).min(2 * 1024 * 1024);
    let mut len = 0;
    while len < max_len && *wide_ptr.add(len) != 0 {
        len += 1;
    }
    let text = String::from_utf16_lossy(std::slice::from_raw_parts(wide_ptr, len));
    GlobalUnlock(handle as HGLOBAL);
    (!text.trim().is_empty()).then_some(text)
}

// Caller already holds the clipboard; all allocation sizes are checked before copying.
unsafe fn read_registered_format(name: &str, limit: usize) -> Option<Vec<u8>> {
    let name: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
    let format = RegisterClipboardFormatW(name.as_ptr());
    if format == 0 || IsClipboardFormatAvailable(format) == 0 {
        return None;
    }
    let handle = GetClipboardData(format) as HGLOBAL;
    if handle.is_null() {
        return None;
    }
    let size = GlobalSize(handle);
    if size == 0 || size > limit {
        return None;
    }
    let ptr = GlobalLock(handle);
    if ptr.is_null() {
        return None;
    }
    let bytes = std::slice::from_raw_parts(ptr as *const u8, size).to_vec();
    GlobalUnlock(handle);
    Some(bytes)
}

// A clipboard writer must own its HWND. Using the foreground application's
// HWND can block on that application and gives clipboard updates the wrong owner.
struct ClipboardOwner(HWND);
impl ClipboardOwner {
    fn new() -> Self {
        unsafe {
            use windows_sys::Win32::UI::WindowsAndMessaging::{CreateWindowExW, HWND_MESSAGE};
            let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
            Self(CreateWindowExW(
                0,
                class.as_ptr(),
                std::ptr::null(),
                0,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            ))
        }
    }
}
impl Drop for ClipboardOwner {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::DestroyWindow(self.0);
            }
        }
    }
}
unsafe fn mark_own_clipboard() {
    let name: Vec<u16> = "Clipboard Viewer Ignore\0".encode_utf16().collect();
    let format = RegisterClipboardFormatW(name.as_ptr());
    let handle = GlobalAlloc(GMEM_MOVEABLE, 4);
    if format != 0 && !handle.is_null() {
        let ptr = GlobalLock(handle);
        if !ptr.is_null() {
            *(ptr as *mut u32) = 1;
            GlobalUnlock(handle);
        }
        if SetClipboardData(format, handle as HANDLE).is_null() {
            GlobalFree(handle);
        }
    }
}

/// Records the sequence a write left behind, after CloseClipboard. Closing adds the formats
/// Windows derives (CF_LOCALE, CF_TEXT and CF_OEMTEXT for text) and each moves the sequence
/// on, so a sequence read while the clipboard is open never matches later. The sequence
/// counts only while our owner window still owns the clipboard; otherwise it is 0, and the
/// paste guard refuses.
unsafe fn record_write(owner: HWND, success: bool) {
    use windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber;
    let sequence = GetClipboardSequenceNumber();
    let ours = success && !owner.is_null() && GetClipboardOwner() == owner && GetClipboardSequenceNumber() == sequence;
    LAST_WRITE_SEQUENCE.with(|value| value.set(if ours { sequence } else { 0 }));
}

thread_local! { static LAST_WRITE_SEQUENCE: std::cell::Cell<u32> = const { std::cell::Cell::new(0) }; }
/// Sequence of this thread's last clipboard write, read after closing while we still owned it.
pub fn last_write_sequence() -> u32 { LAST_WRITE_SEQUENCE.with(|value| value.get()) }

/// Publish an independently staged file for native file paste.
pub fn set_clipboard_file(path: &std::path::Path) -> bool {
    set_clipboard_file_if(path, || true)
}
pub fn set_clipboard_file_if(path: &std::path::Path, allowed: impl Fn() -> bool) -> bool {
    let wide: Vec<u16> = path
        .as_os_str()
        .to_string_lossy()
        .encode_utf16()
        .chain([0, 0])
        .collect();
    let mut bytes = vec![0u8; 20];
    bytes[0..4].copy_from_slice(&20u32.to_le_bytes());
    bytes[16..20].copy_from_slice(&1u32.to_le_bytes());
    for unit in wide {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    let owner = ClipboardOwner::new();
    if owner.0.is_null() || !open_clipboard_with_retry(owner.0, 5) {
        return false;
    }
    if !allowed() { unsafe { CloseClipboard(); } return false; }
    unsafe {
        let handle = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
        let mut success = false;
        if !handle.is_null() {
            let ptr = GlobalLock(handle);
            if !ptr.is_null() {
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr as *mut u8, bytes.len());
                GlobalUnlock(handle);
                EmptyClipboard();
                success = !SetClipboardData(CF_HDROP, handle as HANDLE).is_null();
            }
            if !success {
                GlobalFree(handle);
            }
        }
        if success {
            mark_own_clipboard();
        }
        CloseClipboard();
        record_write(owner.0, success);
        success
    }
}

/// Set Unicode text to the Windows clipboard
pub fn set_clipboard_text(text: &str) -> bool {
    set_clipboard_text_if(text, || true)
}
pub fn set_clipboard_text_if(text: &str, allowed: impl Fn() -> bool) -> bool {
    let owner = ClipboardOwner::new();
    if owner.0.is_null() || !open_clipboard_with_retry(owner.0, 5) {
        return false;
    }
    if !allowed() { unsafe { CloseClipboard(); } return false; }

    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes_len = wide.len() * 2;
    let mut success = false;

    unsafe {
        EmptyClipboard();

        let h_mem = GlobalAlloc(GMEM_MOVEABLE, bytes_len);
        if !h_mem.is_null() {
            let ptr = GlobalLock(h_mem);
            if !ptr.is_null() {
                std::ptr::copy_nonoverlapping(
                    wide.as_ptr() as *const u8,
                    ptr as *mut u8,
                    bytes_len,
                );
                GlobalUnlock(h_mem);
                if !SetClipboardData(CF_UNICODETEXT, h_mem as HANDLE).is_null() {
                    success = true;
                } else {
                    GlobalFree(h_mem);
                }
            } else {
                GlobalFree(h_mem);
            }
        }

        if success {
            mark_own_clipboard();
        }
        CloseClipboard();
        record_write(owner.0, success);
    }

    success
}

/// Set image to Windows clipboard supporting registered PNG, CF_DIBV5, and CF_DIB
pub fn set_clipboard_image(bytes: &[u8]) -> bool {
    set_clipboard_image_if(bytes, || true)
}
pub fn set_clipboard_image_if(bytes: &[u8], allowed: impl Fn() -> bool) -> bool {
    let Ok(decoded) = crate::storage::blob::decode_image(bytes) else {
        return false;
    };
    let rgba = decoded.into_rgba8();
    let (width, height) = rgba.dimensions();
    let mut bgra = rgba.into_raw();
    for pixel in bgra.chunks_exact_mut(4) {
        pixel.swap(0, 2);
    }
    set_clipboard_pixels_if(bytes, width, height, &bgra, allowed)
}

/// The two DIB headers, followed by the same bottom-up BGRA rows.
/// CF_DIB carries a BITMAPV4HEADER with alpha bit-fields, as the BMP encoder used to write.
fn dib_headers(width: u32, height: u32) -> (BITMAPV5HEADER, BITMAPV4HEADER) {
    let size = width as usize * height as usize * 4;
    let mut v5: BITMAPV5HEADER = unsafe { std::mem::zeroed() };
    v5.bV5Size = std::mem::size_of::<BITMAPV5HEADER>() as u32;
    v5.bV5Width = width as i32;
    v5.bV5Height = height as i32; // bottom-up
    v5.bV5Planes = 1;
    v5.bV5BitCount = 32;
    v5.bV5Compression = BI_BITFIELDS;
    v5.bV5SizeImage = size as u32;
    v5.bV5RedMask = 0x00FF0000;
    v5.bV5GreenMask = 0x0000FF00;
    v5.bV5BlueMask = 0x000000FF;
    v5.bV5AlphaMask = 0xFF000000;
    v5.bV5CSType = 0x73524742; // 'sRGB'
    let mut v4: BITMAPV4HEADER = unsafe { std::mem::zeroed() };
    v4.bV4Size = std::mem::size_of::<BITMAPV4HEADER>() as u32;
    v4.bV4Width = width as i32;
    v4.bV4Height = height as i32;
    v4.bV4Planes = 1;
    v4.bV4BitCount = 32;
    v4.bV4V4Compression = BI_BITFIELDS;
    v4.bV4SizeImage = size as u32;
    v4.bV4RedMask = 0x00FF0000;
    v4.bV4GreenMask = 0x0000FF00;
    v4.bV4BlueMask = 0x000000FF;
    v4.bV4AlphaMask = 0xFF000000;
    v4.bV4CSType = 0x73524742;
    (v5, v4)
}

fn header_bytes<T>(header: &T) -> &[u8] {
    unsafe { std::slice::from_raw_parts(header as *const T as *const u8, std::mem::size_of::<T>()) }
}

/// DIBs store rows bottom-up; this flips whole rows instead of touching each pixel.
pub fn bottom_up_rows(width: u32, top_down: &[u8]) -> Vec<u8> {
    let stride = width as usize * 4;
    let mut rows = Vec::with_capacity(top_down.len());
    for row in top_down.chunks_exact(stride).rev() {
        rows.extend_from_slice(row);
    }
    rows
}

/// Copies `parts` into one movable global block and hands it to the clipboard.
unsafe fn set_global(format: u32, parts: &[&[u8]]) -> bool {
    let size: usize = parts.iter().map(|part| part.len()).sum();
    let handle = GlobalAlloc(GMEM_MOVEABLE, size);
    if handle.is_null() {
        return false;
    }
    let ptr = GlobalLock(handle) as *mut u8;
    if ptr.is_null() {
        GlobalFree(handle);
        return false;
    }
    let mut offset = 0;
    for part in parts {
        std::ptr::copy_nonoverlapping(part.as_ptr(), ptr.add(offset), part.len());
        offset += part.len();
    }
    GlobalUnlock(handle);
    if SetClipboardData(format, handle as HANDLE).is_null() {
        GlobalFree(handle);
        return false;
    }
    true
}

/// Publishes PNG, CF_DIBV5 and CF_DIB from pixels the caller already has, with no decode.
/// `bgra` is top-down, 4 bytes per pixel. `allowed` is checked after the clipboard opens.
pub fn set_clipboard_pixels_if(png: &[u8], width: u32, height: u32, bgra: &[u8], allowed: impl Fn() -> bool) -> bool {
    if width == 0 || height == 0 || bgra.len() != width as usize * height as usize * 4 {
        return false;
    }
    // Prepare everything before opening the clipboard, so other apps wait as little as possible.
    let rows = bottom_up_rows(width, bgra);
    let (v5, v4) = dib_headers(width, height);
    let owner = ClipboardOwner::new();
    if owner.0.is_null() || !open_clipboard_with_retry(owner.0, 5) {
        return false;
    }
    if !allowed() {
        unsafe { CloseClipboard(); }
        return false;
    }
    let mut set_any = false;
    unsafe {
        EmptyClipboard();
        // Registered "PNG" keeps alpha and compression for modern apps.
        let png_fmt_name: Vec<u16> = "PNG\0".encode_utf16().collect();
        let cf_png = RegisterClipboardFormatW(png_fmt_name.as_ptr());
        if cf_png != 0 {
            set_any |= set_global(cf_png, &[png]);
        }
        set_any |= set_global(CF_DIBV5, &[header_bytes(&v5), &rows]);
        set_any |= set_global(CF_DIB, &[header_bytes(&v4), &rows]);
        if set_any {
            mark_own_clipboard();
        }
        CloseClipboard();
        record_write(owner.0, set_any);
    }
    set_any
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::ImageFormat;
    use std::io::Cursor;

    static CLIPBOARD_TEST_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

    #[test]
    #[ignore = "Mutates the live Windows clipboard; run explicitly in a disposable desktop session"]
    fn the_paste_guard_sees_the_sequence_left_after_closing_the_clipboard() {
        let _guard = CLIPBOARD_TEST_LOCK.lock();
        // Closing adds CF_LOCALE, CF_TEXT and CF_OEMTEXT for text, and each moves the
        // sequence on. A sequence read before closing never matches, and every automatic
        // paste was cancelled as "the clipboard changed".
        let now = || unsafe { windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber() };
        assert!(set_clipboard_text("SnipyNest sequence check"));
        assert_ne!(last_write_sequence(), 0);
        assert_eq!(last_write_sequence(), now(), "text");
        let mut png = Vec::new();
        image::RgbaImage::new(1, 1).write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        assert!(set_clipboard_pixels_if(&png, 1, 1, &[0, 0, 0, 255], || true));
        assert_eq!(last_write_sequence(), now(), "image");
    }

    #[test]
    #[ignore = "Mutates the live Windows clipboard; run explicitly in a disposable desktop session"]
    fn spreadsheet_copies_with_a_picture_are_saved_as_text() {
        let _guard = CLIPBOARD_TEST_LOCK.lock();
        // Synthetic Excel-style copy: cell text, a CSV marker and a picture of the cells.
        let owner = ClipboardOwner::new();
        assert!(open_clipboard_with_retry(owner.0, 5));
        unsafe {
            EmptyClipboard();
            let csv: Vec<u16> = "Csv\0".encode_utf16().collect();
            let text: Vec<u8> = "a\tb\r\n1\t2\0".encode_utf16().flat_map(u16::to_le_bytes).collect();
            let (v5, _) = dib_headers(1, 1);
            assert!(set_global(RegisterClipboardFormatW(csv.as_ptr()), &[b"a,b\r\n1,2\r\n"]));
            assert!(set_global(CF_UNICODETEXT, &[&text]));
            assert!(set_global(CF_DIBV5, &[header_bytes(&v5), &[255, 255, 255, 255]]));
            CloseClipboard();
        }
        let item = read_clipboard_content().unwrap();
        assert_eq!(item.text.as_deref(), Some("a\tb\r\n1\t2"));
        assert!(item.image_png.is_none());
    }

    #[test]
    fn dib_rows_flip_bottom_up_and_headers_match_the_bmp_layout() {
        // 2x2 top-down BGRA: row 0 = A,B; row 1 = C,D.
        let top_down = [1,1,1,255, 2,2,2,255, 3,3,3,255, 4,4,4,255];
        assert_eq!(bottom_up_rows(2, &top_down), [3,3,3,255, 4,4,4,255, 1,1,1,255, 2,2,2,255]);
        let (v5, v4) = dib_headers(2, 2);
        assert_eq!((v5.bV5Size, v4.bV4Size), (124, 108));
        assert_eq!((v4.bV4Width, v4.bV4Height, v4.bV4BitCount, v4.bV4SizeImage), (2, 2, 32, 16));
        // A BMP file is a 14-byte file header followed by this exact DIB, so the image
        // crate decoding it proves CF_DIB is readable and correctly oriented.
        let rows = bottom_up_rows(2, &top_down);
        let mut bmp = Vec::new();
        bmp.extend_from_slice(b"BM");
        bmp.extend_from_slice(&((14 + 108 + rows.len()) as u32).to_le_bytes());
        bmp.extend_from_slice(&[0; 4]);
        bmp.extend_from_slice(&((14 + 108) as u32).to_le_bytes());
        bmp.extend_from_slice(header_bytes(&v4));
        bmp.extend_from_slice(&rows);
        let decoded = image::load_from_memory_with_format(&bmp, image::ImageFormat::Bmp).unwrap().to_rgba8();
        assert_eq!(decoded.get_pixel(0, 0).0, [1, 1, 1, 255]);
        assert_eq!(decoded.get_pixel(1, 1).0, [4, 4, 4, 255]);
    }

    #[test]
    #[ignore = "Mutates the live Windows clipboard; run explicitly in a disposable desktop session"]
    fn test_own_text_is_pasteable_but_not_recaptured() {
        let _guard = CLIPBOARD_TEST_LOCK.lock();
        let test_str = format!("omnicopy_test_{}", uuid::Uuid::new_v4());
        assert!(set_clipboard_text(&test_str));
        assert!(unsafe { IsClipboardFormatAvailable(CF_UNICODETEXT) } != 0);
        assert!(
            read_clipboard_content().is_none(),
            "Own copies must not be re-ingested"
        );
    }

    #[test]
    #[ignore = "Mutates the live Windows clipboard; run explicitly in a disposable desktop session"]
    fn test_own_image_is_pasteable_but_not_recaptured() {
        let _guard = CLIPBOARD_TEST_LOCK.lock();
        let img = image::RgbaImage::new(2, 2);
        let mut png_bytes = Vec::new();
        img.write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
            .unwrap();

        assert!(set_clipboard_image(&png_bytes));
        assert!(unsafe { IsClipboardFormatAvailable(CF_DIBV5) } != 0);
        assert!(
            read_clipboard_content().is_none(),
            "Own images must not trigger another arrival"
        );
    }

    #[test]
    #[ignore = "Mutates the live Windows clipboard; run explicitly in a disposable desktop session"]
    fn test_clipboard_image_png_mime_roundtrip() {
        let _guard = CLIPBOARD_TEST_LOCK.lock();
        let img = image::RgbaImage::new(3, 3);
        let mut png_bytes = Vec::new();
        img.write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
            .unwrap();

        // Write directly with registered "image/png" format (mimicking Chrome / Brave)
        let owner = ClipboardOwner::new();
        assert!(!owner.0.is_null());
        unsafe {
            assert!(open_clipboard_with_retry(owner.0, 5));
            {
                EmptyClipboard();
                let fmt_name: Vec<u16> = "image/png\0".encode_utf16().collect();
                let cf = RegisterClipboardFormatW(fmt_name.as_ptr());
                assert_ne!(cf, 0);

                let h_mem = GlobalAlloc(GMEM_MOVEABLE, png_bytes.len());
                assert!(!h_mem.is_null());
                let ptr = GlobalLock(h_mem);
                std::ptr::copy_nonoverlapping(png_bytes.as_ptr(), ptr as *mut u8, png_bytes.len());
                GlobalUnlock(h_mem);
                assert!(!SetClipboardData(cf, h_mem as HANDLE).is_null());
                CloseClipboard();
            }
        }

        let item = read_clipboard_content();
        assert!(
            item.is_some(),
            "read_clipboard_content should detect image/png"
        );
        let item = item.unwrap();
        assert!(item.image_png.is_some());
        let read_png = item.image_png.unwrap();
        assert!(read_png.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
    }
}
