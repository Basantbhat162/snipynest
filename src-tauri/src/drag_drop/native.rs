//! Windows OLE adapter. Payloads own their bytes; each GetData transfers a fresh
//! movable HGLOBAL to the consumer, which releases it with ReleaseStgMedium.
//!
//! The drag starts before any image is decoded: CF_DIBV5 is rendered on first request
//! and cached, so targets that read only the file or PNG never pay for a full decode.
//! The shell's drag-image helper stores its private formats through SetData.
use std::ffi::c_void;
use std::path::PathBuf;
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, OnceLock};
use windows_sys::Win32::Foundation::GlobalFree;
use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};

type Hr = i32;
const E_POINTER: Hr = 0x80004003u32 as i32;
const E_NOINTERFACE: Hr = 0x80004002u32 as i32;
const E_NOTIMPL: Hr = 0x80004001u32 as i32;
const DV_E_FORMATETC: Hr = 0x80040064u32 as i32;
const OLE_E_ADVISENOTSUPPORTED: Hr = 0x80040003u32 as i32;
const DROP: Hr = 0x00040100;
const CANCEL: Hr = 0x00040101;

#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq)]
struct Guid {
    a: u32,
    b: u16,
    c: u16,
    d: [u8; 8],
}
const fn iid(a: u32) -> Guid {
    Guid {
        a,
        b: 0,
        c: 0,
        d: [0xc0, 0, 0, 0, 0, 0, 0, 0x46],
    }
}
const UNKNOWN: Guid = iid(0);
const DATA_OBJECT: Guid = iid(0x10e);
const ENUM_FORMAT: Guid = iid(0x103);
const DROP_SOURCE: Guid = iid(0x121);
const DRAG_DROP_HELPER: Guid = Guid { a: 0x4657278a, b: 0x411b, c: 0x11d2, d: [0x83, 0x9a, 0x00, 0xc0, 0x4f, 0xd9, 0x18, 0xd0] };
const DRAG_SOURCE_HELPER: Guid = Guid { a: 0xde5bf786, b: 0x477a, c: 0x11d2, d: [0x83, 0x9d, 0x00, 0xc0, 0x4f, 0xd9, 0x18, 0xd0] };
/// Upper bound for data the shell stores on the object (drag image bits are far smaller).
const MAX_SET_DATA: usize = 16 * 1024 * 1024;

/// One clipboard format's bytes, either ready or rendered on first request.
enum Payload {
    Ready(Vec<u8>),
    Shared(Arc<Vec<u8>>),
    /// CF_DIBV5 rendered from the PNG on first GetData. `None` means decoding failed.
    Dib { png: Arc<Vec<u8>>, rendered: OnceLock<Option<Vec<u8>>> },
}
impl Payload {
    fn bytes(&self) -> Option<&[u8]> {
        match self {
            Payload::Ready(bytes) => Some(bytes),
            Payload::Shared(bytes) => Some(bytes),
            Payload::Dib { png, rendered } => rendered.get_or_init(|| dib_from_png(png)).as_deref(),
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Format {
    format: u16,
    target: *mut c_void,
    aspect: u32,
    index: i32,
    medium: u32,
}
impl Format {
    fn new(format: u16) -> Self {
        Self {
            format,
            target: null_mut(),
            aspect: 1,
            index: -1,
            medium: 1,
        }
    }
}
#[repr(C)]
struct Medium {
    kind: u32,
    handle: *mut c_void,
    release: *mut c_void,
}
#[repr(C)]
struct UnknownVtable {
    query: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> Hr,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
}
#[repr(C)]
struct DataVtable {
    unknown: UnknownVtable,
    get: unsafe extern "system" fn(*mut c_void, *const Format, *mut Medium) -> Hr,
    get_here: unsafe extern "system" fn(*mut c_void, *const Format, *mut Medium) -> Hr,
    query_get: unsafe extern "system" fn(*mut c_void, *const Format) -> Hr,
    canonical: unsafe extern "system" fn(*mut c_void, *const Format, *mut Format) -> Hr,
    set: unsafe extern "system" fn(*mut c_void, *const Format, *const Medium, i32) -> Hr,
    enumerate: unsafe extern "system" fn(*mut c_void, u32, *mut *mut c_void) -> Hr,
    advise: unsafe extern "system" fn(*mut c_void, *const Format, u32, *mut c_void, *mut u32) -> Hr,
    unadvise: unsafe extern "system" fn(*mut c_void, u32) -> Hr,
    enum_advise: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> Hr,
}
#[repr(C)]
struct Data {
    vtable: *const DataVtable,
    refs: AtomicU32,
    payloads: Vec<(u16, Payload)>,
}

unsafe extern "system" fn data_query(p: *mut c_void, id: *const Guid, out: *mut *mut c_void) -> Hr {
    if id.is_null() || out.is_null() {
        return E_POINTER;
    }
    *out = null_mut();
    if *id != UNKNOWN && *id != DATA_OBJECT {
        return E_NOINTERFACE;
    }
    *out = p;
    data_add(p);
    0
}
unsafe extern "system" fn data_add(p: *mut c_void) -> u32 {
    (*(p as *mut Data)).refs.fetch_add(1, Ordering::Relaxed) + 1
}
unsafe extern "system" fn data_release(p: *mut c_void) -> u32 {
    let remaining = (*(p as *mut Data)).refs.fetch_sub(1, Ordering::AcqRel) - 1;
    if remaining == 0 {
        drop(Box::from_raw(p as *mut Data));
    }
    remaining
}
unsafe extern "system" fn data_query_get(p: *mut c_void, f: *const Format) -> Hr {
    if f.is_null() {
        return E_POINTER;
    }
    let f = &*f;
    if f.aspect != 1 || f.index != -1 || f.medium & 1 == 0 {
        return DV_E_FORMATETC;
    }
    if (*(p as *mut Data))
        .payloads
        .iter()
        .any(|(format, _)| *format == f.format)
    {
        0
    } else {
        DV_E_FORMATETC
    }
}
unsafe extern "system" fn data_get(p: *mut c_void, f: *const Format, out: *mut Medium) -> Hr {
    if out.is_null() {
        return E_POINTER;
    }
    *out = Medium {
        kind: 0,
        handle: null_mut(),
        release: null_mut(),
    };
    let result = data_query_get(p, f);
    if result != 0 {
        return result;
    }
    let Some(bytes) = (*(p as *mut Data))
        .payloads
        .iter()
        .find(|(format, _)| *format == (*f).format)
        .and_then(|(_, payload)| payload.bytes())
    else {
        return DV_E_FORMATETC;
    };
    let handle = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
    if handle.is_null() {
        return 0x8007000eu32 as i32;
    }
    let memory = GlobalLock(handle);
    if memory.is_null() {
        GlobalFree(handle);
        return 0x8007000eu32 as i32;
    }
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), memory as *mut u8, bytes.len());
    GlobalUnlock(handle);
    *out = Medium {
        kind: 1,
        handle,
        release: null_mut(),
    };
    0
}
unsafe extern "system" fn get_here(_: *mut c_void, _: *const Format, _: *mut Medium) -> Hr {
    E_NOTIMPL
}
unsafe extern "system" fn canonical(_: *mut c_void, _: *const Format, out: *mut Format) -> Hr {
    if out.is_null() {
        return E_POINTER;
    }
    (*out).target = null_mut();
    E_NOTIMPL
}
/// Accepts HGLOBAL data, which is how the shell's drag-image helper attaches the image
/// and its state. Other media are refused.
unsafe extern "system" fn set(p: *mut c_void, f: *const Format, medium: *const Medium, release: i32) -> Hr {
    if f.is_null() || medium.is_null() {
        return E_POINTER;
    }
    let (f, m) = (&*f, &*medium);
    if f.aspect != 1 || m.kind != 1 || m.handle.is_null() {
        return DV_E_FORMATETC;
    }
    let size = GlobalSize(m.handle);
    let copied = if size <= MAX_SET_DATA {
        let memory = GlobalLock(m.handle);
        (!memory.is_null()).then(|| {
            let bytes = std::slice::from_raw_parts(memory as *const u8, size).to_vec();
            GlobalUnlock(m.handle);
            bytes
        })
    } else {
        None
    };
    if release != 0 {
        ReleaseStgMedium(medium as *mut Medium);
    }
    let Some(bytes) = copied else {
        return 0x8007000eu32 as i32;
    };
    let data = &mut *(p as *mut Data);
    match data.payloads.iter_mut().find(|(format, _)| *format == f.format) {
        Some((_, payload)) => *payload = Payload::Ready(bytes),
        None => data.payloads.push((f.format, Payload::Ready(bytes))),
    }
    0
}
unsafe extern "system" fn advise(
    _: *mut c_void,
    _: *const Format,
    _: u32,
    _: *mut c_void,
    _: *mut u32,
) -> Hr {
    OLE_E_ADVISENOTSUPPORTED
}
unsafe extern "system" fn unadvise(_: *mut c_void, _: u32) -> Hr {
    OLE_E_ADVISENOTSUPPORTED
}
unsafe extern "system" fn enum_advise(_: *mut c_void, out: *mut *mut c_void) -> Hr {
    if !out.is_null() {
        *out = null_mut();
    }
    OLE_E_ADVISENOTSUPPORTED
}
unsafe extern "system" fn enumerate(p: *mut c_void, direction: u32, out: *mut *mut c_void) -> Hr {
    if out.is_null() {
        return E_POINTER;
    }
    *out = null_mut();
    if direction != 1 {
        return E_NOTIMPL;
    }
    *out = make_enum(
        (*(p as *mut Data))
            .payloads
            .iter()
            .map(|(format, _)| Format::new(*format))
            .collect(),
        0,
    );
    0
}
static DATA_VTABLE: DataVtable = DataVtable {
    unknown: UnknownVtable {
        query: data_query,
        add_ref: data_add,
        release: data_release,
    },
    get: data_get,
    get_here,
    query_get: data_query_get,
    canonical,
    set,
    enumerate,
    advise,
    unadvise,
    enum_advise,
};

#[repr(C)]
struct EnumVtable {
    unknown: UnknownVtable,
    next: unsafe extern "system" fn(*mut c_void, u32, *mut Format, *mut u32) -> Hr,
    skip: unsafe extern "system" fn(*mut c_void, u32) -> Hr,
    reset: unsafe extern "system" fn(*mut c_void) -> Hr,
    clone: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> Hr,
}
#[repr(C)]
struct Enumerator {
    vtable: *const EnumVtable,
    refs: AtomicU32,
    formats: Vec<Format>,
    cursor: usize,
}
fn make_enum(formats: Vec<Format>, cursor: usize) -> *mut c_void {
    Box::into_raw(Box::new(Enumerator {
        vtable: &ENUM_VTABLE,
        refs: AtomicU32::new(1),
        formats,
        cursor,
    })) as _
}
unsafe extern "system" fn enum_query(p: *mut c_void, id: *const Guid, out: *mut *mut c_void) -> Hr {
    if id.is_null() || out.is_null() {
        return E_POINTER;
    }
    *out = null_mut();
    if *id != UNKNOWN && *id != ENUM_FORMAT {
        return E_NOINTERFACE;
    }
    *out = p;
    enum_add(p);
    0
}
unsafe extern "system" fn enum_add(p: *mut c_void) -> u32 {
    (*(p as *mut Enumerator))
        .refs
        .fetch_add(1, Ordering::Relaxed)
        + 1
}
unsafe extern "system" fn enum_release(p: *mut c_void) -> u32 {
    let remaining = (*(p as *mut Enumerator))
        .refs
        .fetch_sub(1, Ordering::AcqRel)
        - 1;
    if remaining == 0 {
        drop(Box::from_raw(p as *mut Enumerator));
    }
    remaining
}
unsafe extern "system" fn enum_next(
    p: *mut c_void,
    count: u32,
    out: *mut Format,
    fetched: *mut u32,
) -> Hr {
    if out.is_null() || (count != 1 && fetched.is_null()) {
        return E_POINTER;
    }
    let e = &mut *(p as *mut Enumerator);
    let take = (count as usize).min(e.formats.len() - e.cursor);
    for i in 0..take {
        *out.add(i) = e.formats[e.cursor + i];
    }
    e.cursor += take;
    if !fetched.is_null() {
        *fetched = take as u32;
    }
    if take == count as usize {
        0
    } else {
        1
    }
}
unsafe extern "system" fn enum_skip(p: *mut c_void, count: u32) -> Hr {
    let e = &mut *(p as *mut Enumerator);
    let remaining = e.formats.len() - e.cursor;
    e.cursor += (count as usize).min(remaining);
    if count as usize <= remaining {
        0
    } else {
        1
    }
}
unsafe extern "system" fn enum_reset(p: *mut c_void) -> Hr {
    (*(p as *mut Enumerator)).cursor = 0;
    0
}
unsafe extern "system" fn enum_clone(p: *mut c_void, out: *mut *mut c_void) -> Hr {
    if out.is_null() {
        return E_POINTER;
    }
    let e = &*(p as *mut Enumerator);
    *out = make_enum(e.formats.clone(), e.cursor);
    0
}
static ENUM_VTABLE: EnumVtable = EnumVtable {
    unknown: UnknownVtable {
        query: enum_query,
        add_ref: enum_add,
        release: enum_release,
    },
    next: enum_next,
    skip: enum_skip,
    reset: enum_reset,
    clone: enum_clone,
};

#[repr(C)]
struct SourceVtable {
    unknown: UnknownVtable,
    continue_drag: unsafe extern "system" fn(*mut c_void, i32, u32) -> Hr,
    feedback: unsafe extern "system" fn(*mut c_void, u32) -> Hr,
}
#[repr(C)]
struct Source {
    vtable: *const SourceVtable,
    refs: AtomicU32,
}
unsafe extern "system" fn source_query(
    p: *mut c_void,
    id: *const Guid,
    out: *mut *mut c_void,
) -> Hr {
    if id.is_null() || out.is_null() {
        return E_POINTER;
    }
    *out = null_mut();
    if *id != UNKNOWN && *id != DROP_SOURCE {
        return E_NOINTERFACE;
    }
    *out = p;
    source_add(p);
    0
}
unsafe extern "system" fn source_add(p: *mut c_void) -> u32 {
    (*(p as *mut Source)).refs.fetch_add(1, Ordering::Relaxed) + 1
}
unsafe extern "system" fn source_release(p: *mut c_void) -> u32 {
    let remaining = (*(p as *mut Source)).refs.fetch_sub(1, Ordering::AcqRel) - 1;
    if remaining == 0 {
        drop(Box::from_raw(p as *mut Source));
    }
    remaining
}
unsafe extern "system" fn continue_drag(_: *mut c_void, escape: i32, keys: u32) -> Hr {
    if escape != 0 {
        CANCEL
    } else if keys & 1 == 0 {
        DROP
    } else {
        0
    }
}
unsafe extern "system" fn feedback(_: *mut c_void, _: u32) -> Hr {
    0x00040102
}
static SOURCE_VTABLE: SourceVtable = SourceVtable {
    unknown: UnknownVtable {
        query: source_query,
        add_ref: source_add,
        release: source_release,
    },
    continue_drag,
    feedback,
};

#[link(name = "ole32")]
extern "system" {
    fn OleInitialize(reserved: *const c_void) -> Hr;
    fn OleUninitialize();
    fn DoDragDrop(data: *mut c_void, source: *mut c_void, effects: u32, effect: *mut u32) -> Hr;
    fn ReleaseStgMedium(medium: *mut Medium);
    fn CoCreateInstance(class: *const Guid, outer: *mut c_void, context: u32, id: *const Guid, out: *mut *mut c_void) -> Hr;
    fn CoTaskMemFree(memory: *const c_void);
}

#[repr(C)]
struct BrowseInfo {
    owner: *mut c_void,
    root: *const c_void,
    display: *mut u16,
    title: *const u16,
    flags: u32,
    callback: *const c_void,
    param: isize,
    image: i32,
}
#[link(name = "shell32")]
extern "system" {
    fn SHBrowseForFolderW(info: *const BrowseInfo) -> *mut c_void;
    fn SHGetPathFromIDListEx(id: *const c_void, path: *mut u16, size: u32, flags: u32) -> i32;
}

pub fn choose_folder(owner: isize) -> Result<Option<PathBuf>, String> {
    unsafe {
        let initialized = OleInitialize(null());
        if initialized < 0 {
            return Err("Could not initialize the folder picker".into());
        }
        let title: Vec<u16> = "Choose a folder to export selected clips\0"
            .encode_utf16()
            .collect();
        let mut display = vec![0u16; 32768];
        let info = BrowseInfo {
            owner: owner as _,
            root: null(),
            display: display.as_mut_ptr(),
            title: title.as_ptr(),
            flags: 0x41,
            callback: null(),
            param: 0,
            image: 0,
        };
        let id = SHBrowseForFolderW(&info);
        if id.is_null() {
            OleUninitialize();
            return Ok(None);
        }
        let mut path = vec![0u16; 32768];
        let valid = SHGetPathFromIDListEx(id, path.as_mut_ptr(), path.len() as u32, 0);
        CoTaskMemFree(id);
        OleUninitialize();
        if valid == 0 {
            return Err("The selected location is not a filesystem folder".into());
        }
        let end = path.iter().position(|c| *c == 0).unwrap_or(path.len());
        Ok(Some(PathBuf::from(String::from_utf16_lossy(&path[..end]))))
    }
}

fn wide_bytes(text: &str) -> Vec<u8> {
    text.encode_utf16()
        .chain(Some(0))
        .flat_map(u16::to_le_bytes)
        .collect()
}
fn drop_files(paths: &[PathBuf]) -> Vec<u8> {
    // DROPFILES: pFiles, POINT x/y, fNC, fWide; followed by double-NUL paths.
    let mut bytes = vec![0; 20];
    bytes[0..4].copy_from_slice(&20u32.to_le_bytes());
    bytes[16..20].copy_from_slice(&1u32.to_le_bytes());
    for path in paths {
        bytes.extend(wide_bytes(&path.to_string_lossy()));
    }
    bytes.extend([0, 0]);
    bytes
}

/// A premultiplied, top-down BGRA image shown under the cursor while dragging.
struct DragImage {
    width: i32,
    height: i32,
    bgra: Vec<u8>,
}

pub struct DragPayload {
    formats: Vec<(u16, Payload)>,
    image: Option<DragImage>,
}

/// A 32-bit top-down CF_DIBV5 (BITMAPV5HEADER with sRGB alpha bit-fields) of the PNG.
fn dib_from_png(png: &[u8]) -> Option<Vec<u8>> {
    let img = crate::storage::blob::decode_image(png).ok()?.into_rgba8();
    let (width, height) = img.dimensions();
    let pixels = img.into_raw();
    let mut dib = Vec::with_capacity(124 + pixels.len());
    dib.resize(124, 0);
    dib[0..4].copy_from_slice(&124u32.to_le_bytes());
    dib[4..8].copy_from_slice(&(width as i32).to_le_bytes());
    dib[8..12].copy_from_slice(&(-(height as i32)).to_le_bytes());
    dib[12..14].copy_from_slice(&1u16.to_le_bytes());
    dib[14..16].copy_from_slice(&32u16.to_le_bytes());
    dib[16..20].copy_from_slice(&3u32.to_le_bytes());
    dib[20..24].copy_from_slice(&(pixels.len() as u32).to_le_bytes());
    for (offset, mask) in [
        (40, 0x00ff0000u32),
        (44, 0x0000ff00),
        (48, 0x000000ff),
        (52, 0xff000000),
        (56, 0x73524742),
    ] {
        dib[offset..offset + 4].copy_from_slice(&mask.to_le_bytes());
    }
    dib.extend_from_slice(&pixels);
    for pixel in dib[124..].chunks_exact_mut(4) {
        pixel.swap(0, 2);
    }
    Some(dib)
}

/// Reads files only; no image is decoded here, so the drag can start at once.
pub fn prepare_payload(paths: &[PathBuf], text: Option<String>) -> Result<DragPayload, String> {
    let mut formats = Vec::new();
    if !paths.is_empty() {
        formats.push((15, Payload::Ready(drop_files(paths))));
    }
    if paths.len() == 1
        && paths[0]
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("png"))
    {
        let png = Arc::new(std::fs::read(&paths[0]).map_err(|e| e.to_string())?);
        formats.push((17, Payload::Dib { png: png.clone(), rendered: OnceLock::new() }));
        let format_name: Vec<u16> = "PNG\0".encode_utf16().collect();
        let format = unsafe {
            windows_sys::Win32::System::DataExchange::RegisterClipboardFormatW(format_name.as_ptr())
        };
        if format != 0 {
            formats.push((format as u16, Payload::Shared(png)));
        }
    }
    if let Some(text) = text {
        formats.push((13, Payload::Ready(wide_bytes(&text))));
    }
    if formats.is_empty() {
        return Err("Select a clip to drag".into());
    }
    Ok(DragPayload { formats, image: None })
}

impl DragPayload {
    /// Shows `thumbnail` (a small PNG) under the cursor. Larger images are scaled to fit 160 px.
    pub fn with_image(mut self, thumbnail: &[u8]) -> Self {
        self.image = crate::storage::blob::decode_image(thumbnail).ok().map(|image| {
            let image = if image.width() > 160 || image.height() > 160 { image.thumbnail(160, 160) } else { image };
            let rgba = image.into_rgba8();
            let (width, height) = (rgba.width() as i32, rgba.height() as i32);
            let mut bgra = rgba.into_raw();
            for pixel in bgra.chunks_exact_mut(4) {
                // The shell expects premultiplied alpha; a slight transparency marks it as a preview.
                let alpha = pixel[3] as u32 * 220 / 255;
                let [r, g, b] = [pixel[0], pixel[1], pixel[2]].map(|c| (c as u32 * alpha / 255) as u8);
                pixel.copy_from_slice(&[b, g, r, alpha as u8]);
            }
            DragImage { width, height, bgra }
        });
        self
    }
}

#[repr(C)]
struct ShDragImage {
    width: i32,
    height: i32,
    offset_x: i32,
    offset_y: i32,
    bitmap: *mut c_void,
    color_key: u32,
}
#[repr(C)]
struct DragSourceHelperVtable {
    unknown: UnknownVtable,
    initialize_from_bitmap: unsafe extern "system" fn(*mut c_void, *const ShDragImage, *mut c_void) -> Hr,
}

/// Attaches the drag image through the shell helper. Returns the helper to release after
/// the drag, or null when no image could be attached (the drag still works without one).
unsafe fn attach_drag_image(image: &DragImage, data: *mut c_void) -> *mut c_void {
    use windows_sys::Win32::Graphics::Gdi::{CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS};
    let mut helper = null_mut();
    if CoCreateInstance(&DRAG_DROP_HELPER, null_mut(), 1, &DRAG_SOURCE_HELPER, &mut helper) < 0 || helper.is_null() {
        return null_mut();
    }
    let mut info: BITMAPINFO = std::mem::zeroed();
    info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    info.bmiHeader.biWidth = image.width;
    info.bmiHeader.biHeight = -image.height;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    let mut bits = null_mut();
    let bitmap = CreateDIBSection(null_mut(), &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
    let vtable = &**(helper as *mut *const DragSourceHelperVtable);
    if bitmap.is_null() || bits.is_null() {
        (vtable.unknown.release)(helper);
        return null_mut();
    }
    std::ptr::copy_nonoverlapping(image.bgra.as_ptr(), bits as *mut u8, image.bgra.len());
    let drag_image = ShDragImage {
        width: image.width,
        height: image.height,
        // The pointer sits at the bottom centre, so the preview rides just above it.
        offset_x: image.width / 2,
        offset_y: image.height,
        bitmap: bitmap as _,
        color_key: 0xffff_ffff,
    };
    if (vtable.initialize_from_bitmap)(helper, &drag_image, data) < 0 {
        // On success the helper owns the bitmap; on failure it is still ours.
        DeleteObject(bitmap as _);
        (vtable.unknown.release)(helper);
        return null_mut();
    }
    helper
}

/// Must run on the window's STA thread while the initiating mouse button is held.
pub fn start_drag(payload: DragPayload) -> Result<bool, String> {
    unsafe {
        if windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(1) >= 0 {
            return Ok(false);
        }
        let initialized = OleInitialize(null());
        if initialized < 0 {
            return Err(format!(
                "OLE initialization failed: 0x{:08x}",
                initialized as u32
            ));
        }
        let data = Box::into_raw(Box::new(Data {
            vtable: &DATA_VTABLE,
            refs: AtomicU32::new(1),
            payloads: payload.formats,
        })) as *mut c_void;
        let helper = payload.image.as_ref().map_or(null_mut(), |image| attach_drag_image(image, data));
        let source = Box::into_raw(Box::new(Source {
            vtable: &SOURCE_VTABLE,
            refs: AtomicU32::new(1),
        })) as *mut c_void;
        let mut effect = 0;
        let result = DoDragDrop(data, source, 1, &mut effect); // Copy only: never delete history.
        if !helper.is_null() {
            ((**(helper as *mut *const DragSourceHelperVtable)).unknown.release)(helper);
        }
        data_release(data);
        source_release(source);
        OleUninitialize();
        if result < 0 {
            Err(format!("Native drag failed: 0x{:08x}", result as u32))
        } else {
            Ok(result == DROP && effect != 0)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn text_drag_does_not_advertise_a_file_attachment() {
        let payload = prepare_payload(&[], Some("Hello 雪".into())).unwrap();
        assert_eq!(payload.formats.len(), 1);
        assert_eq!(payload.formats[0].0, 13);
        assert_eq!(payload.formats[0].1.bytes(), Some(&wide_bytes("Hello 雪")[..]));
        assert!(prepare_payload(&[], None).is_err());
    }
    #[test]
    fn ole_data_object_serves_unicode_text_and_multiple_file_paths() {
        let paths = vec![PathBuf::from("F:\\one.png"), PathBuf::from("F:\\two.png")];
        let bytes = drop_files(&paths);
        assert_eq!(&bytes[..4], &20u32.to_le_bytes());
        let names: Vec<u16> = bytes[20..]
            .chunks_exact(2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]))
            .collect();
        assert_eq!(
            String::from_utf16_lossy(&names),
            "F:\\one.png\0F:\\two.png\0\0"
        );
        unsafe {
            let object = Box::into_raw(Box::new(Data {
                vtable: &DATA_VTABLE,
                refs: AtomicU32::new(1),
                payloads: vec![(13, Payload::Ready(wide_bytes("雪❄")))],
            })) as *mut c_void;
            let mut medium = Medium {
                kind: 0,
                handle: null_mut(),
                release: null_mut(),
            };
            assert_eq!(data_get(object, &Format::new(13), &mut medium), 0);
            let p = GlobalLock(medium.handle);
            let content = std::slice::from_raw_parts(p as *const u16, 3);
            assert_eq!(String::from_utf16_lossy(content), "雪❄\0");
            GlobalUnlock(medium.handle);
            GlobalFree(medium.handle);
            data_release(object);
        }
    }

    #[test]
    fn image_dib_is_rendered_on_first_request_and_cached() {
        let mut png = Vec::new();
        image::RgbaImage::from_raw(2, 1, vec![10, 20, 30, 255, 40, 50, 60, 128]).unwrap()
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        let payload = Payload::Dib { png: Arc::new(png), rendered: OnceLock::new() };
        let Payload::Dib { rendered, .. } = &payload else { unreachable!() };
        assert!(rendered.get().is_none(), "nothing is decoded before a target asks");
        let dib = payload.bytes().unwrap();
        assert_eq!(&dib[8..12], &(-1i32).to_le_bytes(), "top-down");
        assert_eq!(&dib[124..], &[30, 20, 10, 255, 60, 50, 40, 128], "BGRA with alpha kept");
        assert!(std::ptr::eq(dib, payload.bytes().unwrap()), "cached, not rendered again");
        let broken = Payload::Dib { png: Arc::new(vec![1, 2, 3]), rendered: OnceLock::new() };
        assert!(broken.bytes().is_none());
    }
    #[test]
    fn shell_helper_data_is_stored_and_served_back() {
        unsafe {
            let object = Box::into_raw(Box::new(Data { vtable: &DATA_VTABLE, refs: AtomicU32::new(1), payloads: Vec::new() })) as *mut c_void;
            let handle = GlobalAlloc(GMEM_MOVEABLE, 3);
            let memory = GlobalLock(handle) as *mut u8;
            std::ptr::copy_nonoverlapping([7u8, 8, 9].as_ptr(), memory, 3);
            GlobalUnlock(handle);
            let medium = Medium { kind: 1, handle, release: null_mut() };
            // release = TRUE: the object takes ownership and frees the caller's block.
            assert_eq!(set(object, &Format::new(0xc123), &medium, 1), 0);
            assert_eq!(data_query_get(object, &Format::new(0xc123)), 0);
            let mut out = Medium { kind: 0, handle: null_mut(), release: null_mut() };
            assert_eq!(data_get(object, &Format::new(0xc123), &mut out), 0);
            let served = GlobalLock(out.handle) as *const u8;
            assert_eq!(std::slice::from_raw_parts(served, 3), &[7, 8, 9]);
            GlobalUnlock(out.handle);
            GlobalFree(out.handle);
            let stream = Medium { kind: 4, handle: null_mut(), release: null_mut() };
            assert_eq!(set(object, &Format::new(0xc124), &stream, 0), DV_E_FORMATETC);
            data_release(object);
        }
    }
    #[test]
    fn drag_image_is_premultiplied_and_bounded() {
        let mut png = Vec::new();
        image::RgbaImage::from_pixel(400, 200, image::Rgba([200, 100, 50, 255]))
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        let payload = prepare_payload(&[], Some("x".into())).unwrap().with_image(&png);
        let image = payload.image.unwrap();
        assert_eq!((image.width, image.height), (160, 80));
        assert_eq!(&image.bgra[..4], &[43, 86, 172, 220]);
        assert!(prepare_payload(&[], Some("x".into())).unwrap().with_image(b"not png").image.is_none());
    }
}
