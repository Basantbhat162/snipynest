//! Browser recordings (ADR 0039). The Companion saves tab recordings to `Downloads\SnipyNest`;
//! one thread waits on that folder (it sleeps in the kernel until something changes) and adds
//! each new MP4 or WebM to the Library. A fragmented MP4 from the browser is copied into a
//! normal MP4 first, without re-encoding, so players and the editor can seek in it.
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// How the Library marks a recording that came from the browser (the source app is always
/// kept; the title only when window titles are saved).
pub const SOURCE_APP: &str = "SnipyNest Companion";
pub const SOURCE_TITLE: &str = "Browser recording";
/// Files already in the folder when SnipyNest starts are added quietly, newest first, at most this many.
const CATCH_UP: usize = 20;
/// A file is added once nothing has changed it for this long.
const QUIET: Duration = Duration::from_millis(1500);
/// A file the browser still holds open after this long is given up on.
const GIVE_UP: Duration = Duration::from_secs(300);

/// `Downloads\SnipyNest`, where the Companion saves recordings.
pub fn folder() -> Option<PathBuf> {
    // Development builds can watch a test folder instead of the person's Downloads.
    #[cfg(debug_assertions)]
    if let Some(folder) = std::env::var_os("SNIPYNEST_BROWSER_FOLDER") {
        return Some(PathBuf::from(folder));
    }
    use windows::Win32::UI::Shell::{SHGetKnownFolderPath, FOLDERID_Downloads, KF_FLAG_DEFAULT};
    unsafe {
        let path = SHGetKnownFolderPath(&FOLDERID_Downloads, KF_FLAG_DEFAULT, None).ok()?;
        let folder = path.to_string().ok();
        windows::Win32::System::Com::CoTaskMemFree(Some(path.0 as *const _));
        folder.map(|folder| PathBuf::from(folder).join("SnipyNest"))
    }
}

/// A finished video the browser saved: `.mp4` or `.webm`, not a hidden or temporary file.
pub fn is_browser_video(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    !lower.starts_with('.') && (lower.ends_with(".mp4") || lower.ends_with(".webm"))
}

/// Whether an MP4 is fragmented (what browsers' MediaRecorder writes): a `moof` box at the top level.
pub fn is_fragmented(path: &Path) -> std::io::Result<bool> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path)?;
    let length = file.metadata()?.len();
    let mut offset = 0u64;
    for _ in 0..64 {
        if offset + 8 > length {
            break;
        }
        file.seek(SeekFrom::Start(offset))?;
        let mut header = [0u8; 16];
        file.read_exact(&mut header[..8])?;
        let mut size = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as u64;
        if &header[4..8] == b"moof" {
            return Ok(true);
        }
        if size == 1 {
            file.read_exact(&mut header[8..16])?;
            size = u64::from_be_bytes(header[8..16].try_into().unwrap_or_default());
        } else if size == 0 {
            break;
        }
        if size < 8 {
            break;
        }
        offset += size;
    }
    Ok(false)
}

/// A browser recording ready for the Library.
pub struct Arrived {
    pub path: PathBuf,
    pub width: u32,
    pub height: u32,
    pub duration_ms: u64,
    pub bytes: u64,
    pub poster_png: Option<Vec<u8>>,
}

/// Turns a fragmented MP4 into a normal one in place (kept as it is if that fails), then reads
/// its size, length and poster. A WebM Windows can't read is still added, without them.
pub fn prepare(path: &Path) -> Result<Arrived, String> {
    let is_mp4 = path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("mp4"));
    if is_mp4 && is_fragmented(path).unwrap_or(false) {
        let folder = path.parent().ok_or("The video has no folder.")?;
        let working = folder.join(format!(".snipynest-{}.mp4", uuid::Uuid::new_v4()));
        let finished = super::encode::finish_mp4(path, &working).is_ok() && std::fs::rename(&working, path).is_ok();
        if !finished {
            let _ = std::fs::remove_file(&working);
        }
    }
    let bytes = std::fs::metadata(path).map_err(|error| error.to_string())?.len();
    if bytes == 0 {
        return Err("The video is empty.".into());
    }
    let (size, duration_ms) = match super::export::probe(path) {
        Ok(source) => (source.size, source.duration_ms),
        Err(_) if !is_mp4 => ((0, 0), 0),
        Err(error) => return Err(error),
    };
    Ok(Arrived { path: path.to_path_buf(), width: size.0, height: size.1, duration_ms, bytes, poster_png: super::export::poster_png(path) })
}

/// Adds one browser recording unless the Library already knows its file (in Trash too).
/// `announce`: show the Capture toast (not for files found at start-up).
fn add(app: &AppHandle, path: &Path, announce: bool) {
    let state = app.state::<crate::AppState>();
    if state.db.knows_video_file(path).unwrap_or(true) {
        return;
    }
    let started = crate::perf::now_ms();
    let arrived = match prepare(path) {
        Ok(arrived) => arrived,
        Err(error) => {
            crate::perf::mark_with("record", "browser-skipped", || error.clone());
            return;
        }
    };
    let clip = match state.db.insert_video(&crate::storage::db::NewVideo {
        path: &arrived.path,
        width: arrived.width,
        height: arrived.height,
        duration_ms: arrived.duration_ms,
        bytes: arrived.bytes,
        poster_png: arrived.poster_png.as_deref(),
        source_app: Some(SOURCE_APP),
        source_title: Some(SOURCE_TITLE),
    }) {
        Ok(clip) => clip,
        Err(error) => {
            let _ = app.emit("capture-error", serde_json::json!({ "message": format!("A browser recording was saved to {}, but the Library couldn't add it: {error}", path.display()) }));
            return;
        }
    };
    crate::perf::mark_with("record", "browser-added", || format!("ms={:.0},bytes={}", crate::perf::now_ms() - started, arrived.bytes));
    let _ = app.emit("new-clip", &clip);
    if announce {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || crate::window::image_arrived(&handle, &clip, crate::window::active_monitor_work_area(), false));
    }
}

/// Videos in the folder the Library doesn't know yet, newest first.
fn unknown_videos(app: &AppHandle, folder: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(folder) else { return Vec::new() };
    let db = &app.state::<crate::AppState>().db;
    let mut found: Vec<(std::time::SystemTime, PathBuf)> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()) && entry.file_name().to_str().is_some_and(is_browser_video))
        .filter(|entry| !db.knows_video_file(&entry.path()).unwrap_or(true))
        .map(|entry| (entry.metadata().and_then(|meta| meta.modified()).unwrap_or(std::time::UNIX_EPOCH), entry.path()))
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().take(CATCH_UP).map(|(_, path)| path).collect()
}

/// Leftovers of a copy, or of an editor export, interrupted by a crash.
fn remove_working_files(folder: &Path) {
    super::editor::remove_leftovers(folder);
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten() {
        if entry.file_name().to_str().is_some_and(|name| name.starts_with(".snipynest-") && name.ends_with(".mp4")) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Whether the browser has let go of the file (it can be opened with no sharing).
fn released(path: &Path) -> bool {
    use std::os::windows::fs::OpenOptionsExt;
    std::fs::OpenOptions::new().read(true).share_mode(0).open(path).is_ok()
}

struct Watching {
    stop: watch::Event,
    thread: std::thread::JoinHandle<()>,
}

static WATCHING: Mutex<Option<Watching>> = Mutex::new(None);

/// Starts or stops the watcher to match **Add browser recordings to the Library** (Settings).
pub fn sync(app: &AppHandle) {
    let on = app.state::<crate::AppState>().preferences.read().record_watch_downloads;
    let mut watching = WATCHING.lock();
    if on && watching.as_ref().is_none_or(|current| current.thread.is_finished()) {
        let Ok(stop) = watch::Event::new() else { return };
        let signal = stop.clone_handle();
        let handle = app.clone();
        let Ok(thread) = std::thread::Builder::new().name("browser-recordings".into()).spawn(move || run(&handle, &signal)) else { return };
        *watching = Some(Watching { stop, thread });
    } else if !on {
        if let Some(current) = watching.take() {
            current.stop.set();
            let _ = current.thread.join();
        }
    }
}

fn run(app: &AppHandle, stop: &watch::Event) {
    let Some(folder) = folder() else { return };
    let Some(downloads) = folder.parent().map(Path::to_path_buf) else { return };
    let _com = super::ComGuard::new();
    let mut first = true;
    loop {
        // No folder yet (nothing recorded so far): wait for the browser to make it.
        if !folder.is_dir() {
            let Ok(mut parent) = watch::Directory::open(&downloads, watch::DIRECTORIES) else { return };
            while !folder.is_dir() {
                match parent.next(stop, None) {
                    watch::Waited::Stopped | watch::Waited::Gone => return,
                    _ => {}
                }
            }
        }
        let Ok(mut changes) = watch::Directory::open(&folder, watch::FILES) else { return };
        remove_working_files(&folder);
        for path in unknown_videos(app, &folder) {
            add(app, &path, !first);
        }
        first = false;
        let mut pending: HashMap<PathBuf, (Instant, Instant)> = HashMap::new();
        loop {
            let wait = if pending.is_empty() { None } else { Some(500) };
            match changes.next(stop, wait) {
                watch::Waited::Stopped => return,
                watch::Waited::Gone => break,
                watch::Waited::Changed(names) => {
                    let now = Instant::now();
                    for name in names.iter().filter(|name| is_browser_video(name)) {
                        let entry = pending.entry(folder.join(name)).or_insert((now, now));
                        entry.1 = now;
                    }
                }
                // Too many changes at once: look at the whole folder.
                watch::Waited::Overflow => {
                    let now = Instant::now();
                    for path in unknown_videos(app, &folder) {
                        pending.entry(path).or_insert((now, now));
                    }
                }
                watch::Waited::Timeout => {}
            }
            let now = Instant::now();
            let ready: Vec<PathBuf> = pending.iter().filter(|(_, (_, changed))| now.duration_since(*changed) >= QUIET).map(|(path, _)| path.clone()).collect();
            for path in ready {
                let first_seen = pending[&path].0;
                if !path.is_file() {
                    pending.remove(&path);
                } else if released(&path) {
                    pending.remove(&path);
                    add(app, &path, true);
                } else if now.duration_since(first_seen) > GIVE_UP {
                    pending.remove(&path);
                }
            }
        }
    }
}

/// One folder watched with `ReadDirectoryChangesW`, waiting on its event and a stop event.
mod watch {
    use std::path::Path;
    use windows_sys::Win32::Foundation::{CloseHandle, ERROR_NOTIFY_ENUM_DIR, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT};
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, ReadDirectoryChangesW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OVERLAPPED, FILE_LIST_DIRECTORY, FILE_NOTIFY_CHANGE_DIR_NAME, FILE_NOTIFY_CHANGE_FILE_NAME,
        FILE_NOTIFY_CHANGE_LAST_WRITE, FILE_NOTIFY_CHANGE_SIZE, FILE_NOTIFY_INFORMATION, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    };
    use windows_sys::Win32::System::Threading::{CreateEventW, ResetEvent, SetEvent, WaitForMultipleObjects, INFINITE};
    use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};

    pub const FILES: u32 = FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_SIZE;
    pub const DIRECTORIES: u32 = FILE_NOTIFY_CHANGE_DIR_NAME;

    /// A manual-reset Windows event.
    pub struct Event(HANDLE);
    unsafe impl Send for Event {}
    unsafe impl Sync for Event {}
    impl Event {
        pub fn new() -> Result<Self, ()> {
            let handle = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
            if handle.is_null() { Err(()) } else { Ok(Self(handle)) }
        }
        /// Another handle to the same event, for the watching thread.
        pub fn clone_handle(&self) -> Event {
            use windows_sys::Win32::Foundation::{DuplicateHandle, DUPLICATE_SAME_ACCESS};
            use windows_sys::Win32::System::Threading::GetCurrentProcess;
            let mut copy: HANDLE = std::ptr::null_mut();
            unsafe { DuplicateHandle(GetCurrentProcess(), self.0, GetCurrentProcess(), &mut copy, 0, 0, DUPLICATE_SAME_ACCESS) };
            Event(copy)
        }
        pub fn set(&self) {
            unsafe { SetEvent(self.0) };
        }
    }
    impl Drop for Event {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CloseHandle(self.0) };
            }
        }
    }

    pub enum Waited {
        Changed(Vec<String>),
        Overflow,
        Timeout,
        Stopped,
        /// The folder was deleted or can't be read any more.
        Gone,
    }

    pub struct Directory {
        handle: HANDLE,
        event: Event,
        overlapped: Box<OVERLAPPED>,
        buffer: Box<[u32; 16 * 1024]>,
        filter: u32,
        reading: bool,
    }

    // The handle, event and buffers belong to the Directory alone.
    unsafe impl Send for Directory {}

    impl Directory {
        pub fn open(path: &Path, filter: u32) -> Result<Self, ()> {
            use std::os::windows::ffi::OsStrExt;
            let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
            let handle = unsafe {
                CreateFileW(wide.as_ptr(), FILE_LIST_DIRECTORY, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, std::ptr::null(), OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED, std::ptr::null_mut())
            };
            if handle == INVALID_HANDLE_VALUE {
                return Err(());
            }
            let event = Event::new().inspect_err(|_| unsafe {
                CloseHandle(handle);
            })?;
            Ok(Self { handle, event, overlapped: Box::new(unsafe { std::mem::zeroed() }), buffer: Box::new([0; 16 * 1024]), filter, reading: false })
        }

        /// Waits for changes, the stop event or `timeout_ms`.
        pub fn next(&mut self, stop: &Event, timeout_ms: Option<u32>) -> Waited {
            if !self.reading {
                unsafe { ResetEvent(self.event.0) };
                *self.overlapped = unsafe { std::mem::zeroed() };
                self.overlapped.hEvent = self.event.0;
                let ok = unsafe {
                    ReadDirectoryChangesW(self.handle, self.buffer.as_mut_ptr().cast(), std::mem::size_of_val(&*self.buffer) as u32, 0, self.filter, std::ptr::null_mut(), &mut *self.overlapped, None)
                };
                if ok == 0 {
                    return Waited::Gone;
                }
                self.reading = true;
            }
            let handles = [self.event.0, stop.0];
            let waited = unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, timeout_ms.unwrap_or(INFINITE)) };
            if waited == WAIT_TIMEOUT {
                return Waited::Timeout;
            }
            if waited == WAIT_OBJECT_0 + 1 {
                return Waited::Stopped;
            }
            self.reading = false;
            let mut bytes = 0u32;
            if unsafe { GetOverlappedResult(self.handle, &*self.overlapped, &mut bytes, 0) } == 0 {
                return if unsafe { windows_sys::Win32::Foundation::GetLastError() } == ERROR_NOTIFY_ENUM_DIR { Waited::Overflow } else { Waited::Gone };
            }
            if bytes == 0 {
                return Waited::Overflow;
            }
            Waited::Changed(names(&self.buffer[..], bytes as usize))
        }
    }

    impl Drop for Directory {
        fn drop(&mut self) {
            unsafe {
                if self.reading {
                    // The read must end before its buffer goes away.
                    CancelIoEx(self.handle, &*self.overlapped);
                    let mut bytes = 0u32;
                    GetOverlappedResult(self.handle, &*self.overlapped, &mut bytes, 1);
                }
                CloseHandle(self.handle);
            }
        }
    }

    /// The file names in a `FILE_NOTIFY_INFORMATION` list.
    fn names(buffer: &[u32], length: usize) -> Vec<String> {
        let bytes = unsafe { std::slice::from_raw_parts(buffer.as_ptr().cast::<u8>(), length.min(std::mem::size_of_val(buffer))) };
        let mut names = Vec::new();
        let mut offset = 0usize;
        while offset + std::mem::size_of::<FILE_NOTIFY_INFORMATION>() <= bytes.len() {
            let info = unsafe { &*(bytes.as_ptr().add(offset) as *const FILE_NOTIFY_INFORMATION) };
            let count = info.FileNameLength as usize / 2;
            let start = offset + std::mem::offset_of!(FILE_NOTIFY_INFORMATION, FileName);
            if start + count * 2 > bytes.len() {
                break;
            }
            let name: Vec<u16> = (0..count).map(|index| u16::from_le_bytes([bytes[start + index * 2], bytes[start + index * 2 + 1]])).collect();
            names.push(String::from_utf16_lossy(&name));
            if info.NextEntryOffset == 0 {
                break;
            }
            offset += info.NextEntryOffset as usize;
        }
        names
    }

    #[cfg(test)]
    pub(super) fn names_for_test(buffer: &[u32], length: usize) -> Vec<String> {
        names(buffer, length)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_folder() -> PathBuf {
        let folder = std::env::temp_dir().join(format!("snipynest-browser-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn only_finished_videos_count() {
        for name in ["SnipyNest tab 2026-12-10 09-05-07.mp4", "SnipyNest page.WEBM", "clip.Mp4"] {
            assert!(is_browser_video(name), "{name}");
        }
        for name in ["Unconfirmed 123.crdownload", "SnipyNest tab.mp4.crdownload", ".snipynest-1.mp4", "notes.txt", "SnipyNest.mp4.part", "picture.png"] {
            assert!(!is_browser_video(name), "{name}");
        }
    }

    #[test]
    fn fragmented_mp4s_are_told_apart_from_normal_ones() {
        let folder = temp_folder();
        let box_ = |kind: &[u8; 4], body: usize| {
            let mut bytes = ((body + 8) as u32).to_be_bytes().to_vec();
            bytes.extend_from_slice(kind);
            bytes.resize(body + 8, 0);
            bytes
        };
        let fragmented = folder.join("browser.mp4");
        std::fs::write(&fragmented, [box_(b"ftyp", 16), box_(b"moov", 400), box_(b"moof", 100), box_(b"mdat", 5000), box_(b"mfra", 20)].concat()).unwrap();
        assert!(is_fragmented(&fragmented).unwrap());
        let normal = folder.join("normal.mp4");
        std::fs::write(&normal, [box_(b"ftyp", 16), box_(b"mdat", 5000), box_(b"moov", 400)].concat()).unwrap();
        assert!(!is_fragmented(&normal).unwrap());
        // A cut-off or nonsense file is just "not fragmented".
        let broken = folder.join("broken.mp4");
        std::fs::write(&broken, [0u8, 0, 0, 3, b'f', b't']).unwrap();
        assert!(!is_fragmented(&broken).unwrap());
        let _ = std::fs::remove_dir_all(folder);
    }

    #[test]
    fn change_lists_are_read_safely() {
        // Two entries: "a.mp4" then "bc.webm", as Windows lays them out (DWORD aligned).
        let mut bytes = Vec::new();
        let entry = |next: u32, name: &str| {
            let utf16: Vec<u16> = name.encode_utf16().collect();
            let mut entry = Vec::new();
            entry.extend_from_slice(&next.to_le_bytes());
            entry.extend_from_slice(&1u32.to_le_bytes());
            entry.extend_from_slice(&((utf16.len() * 2) as u32).to_le_bytes());
            for unit in utf16 {
                entry.extend_from_slice(&unit.to_le_bytes());
            }
            while entry.len() % 4 != 0 {
                entry.push(0);
            }
            entry
        };
        let first = entry(0, "a.mp4");
        let first = entry(first.len() as u32, "a.mp4");
        bytes.extend_from_slice(&first);
        bytes.extend_from_slice(&entry(0, "bc.webm"));
        let mut words = vec![0u32; bytes.len().div_ceil(4)];
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), words.as_mut_ptr().cast::<u8>(), bytes.len()) };
        assert_eq!(watch::names_for_test(&words, bytes.len()), ["a.mp4", "bc.webm"]);
        // A length that cuts the second name short stops there instead of reading past the end.
        assert_eq!(watch::names_for_test(&words, first.len() + 14), ["a.mp4"]);
    }

    #[test]
    fn the_folder_watch_sees_a_download_finish_and_stops_when_asked() {
        let folder = temp_folder();
        let stop = watch::Event::new().unwrap();
        let mut changes = watch::Directory::open(&folder, watch::FILES).unwrap();
        // Nothing happens: the wait ends only at its timeout (no polling in between).
        assert!(matches!(changes.next(&stop, Some(200)), watch::Waited::Timeout));
        // A browser writes a temporary file, then renames it to the video's name.
        std::fs::write(folder.join("Unconfirmed 1.crdownload"), b"video").unwrap();
        std::fs::rename(folder.join("Unconfirmed 1.crdownload"), folder.join("SnipyNest tab.mp4")).unwrap();
        let mut seen = Vec::new();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !seen.iter().any(|name: &String| name == "SnipyNest tab.mp4") && Instant::now() < deadline {
            if let watch::Waited::Changed(names) = changes.next(&stop, Some(1000)) {
                seen.extend(names);
            }
        }
        assert!(seen.iter().any(|name| name == "SnipyNest tab.mp4"), "{seen:?}");
        assert!(seen.iter().filter(|name| is_browser_video(name)).all(|name| name == "SnipyNest tab.mp4"));
        // The stop event ends a wait at once, from another thread.
        let signal = stop.clone_handle();
        let waiter = std::thread::spawn(move || {
            let started = Instant::now();
            let stopped = matches!(changes.next(&signal, None), watch::Waited::Stopped);
            (stopped, started.elapsed())
        });
        std::thread::sleep(Duration::from_millis(100));
        stop.set();
        let (stopped, waited) = waiter.join().unwrap();
        assert!(stopped && waited < Duration::from_secs(2));
        let _ = std::fs::remove_dir_all(folder);
    }

    /// A tab recording made by Edge's MediaRecorder (fragmented MP4) becomes a normal MP4 with
    /// its length, size and poster. Set SNIPYNEST_BROWSER_SAMPLE to such a file (the Companion's
    /// record.mjs check keeps one with --keep).
    #[test]
    #[ignore = "needs a browser recording; see the comment"]
    fn a_browser_recording_is_prepared_for_the_library() {
        let sample = PathBuf::from(std::env::var("SNIPYNEST_BROWSER_SAMPLE").expect("SNIPYNEST_BROWSER_SAMPLE"));
        let folder = temp_folder();
        let path = folder.join("SnipyNest tab 2026-12-10 09-49-25.mp4");
        std::fs::copy(&sample, &path).unwrap();
        assert!(is_fragmented(&path).unwrap(), "the sample should be what browsers write");
        let _com = super::super::ComGuard::new();
        let arrived = prepare(&path).unwrap();
        assert!(!is_fragmented(&path).unwrap(), "copied into a normal MP4");
        assert!(arrived.width > 0 && arrived.height > 0);
        assert!(arrived.duration_ms > 500, "{} ms", arrived.duration_ms);
        assert!(arrived.poster_png.as_ref().is_some_and(|png| png.starts_with(b"\x89PNG")));
        assert!(std::fs::read_dir(&folder).unwrap().count() == 1, "no working file is left");
        println!("{} x {}, {} ms, {} bytes", arrived.width, arrived.height, arrived.duration_ms, arrived.bytes);
        let _ = std::fs::remove_dir_all(folder);
    }
}
