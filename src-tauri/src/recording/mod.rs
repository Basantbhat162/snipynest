//! Screen recording (ADR 0035). Nothing here runs until a recording starts: no thread,
//! Direct3D device, audio client or hook exists while SnipyNest is idle.
mod audio;
pub mod border;
mod capture;
pub mod clock;
mod d3d;
pub mod downloads;
pub mod edit;
pub mod editor;
pub mod encode;
pub mod export;
pub mod highlight;
pub mod input;
pub mod mixer;
pub mod plan;
mod recorder;
pub mod session;

pub use recorder::{recover, Finished, Options, Recorder, Status};

/// `Videos\SnipyNest`, the default place for recordings.
pub fn default_folder() -> Option<std::path::PathBuf> {
    use windows::Win32::UI::Shell::{SHGetKnownFolderPath, FOLDERID_Videos, KF_FLAG_DEFAULT};
    unsafe {
        let path = SHGetKnownFolderPath(&FOLDERID_Videos, KF_FLAG_DEFAULT, None).ok()?;
        let folder = path.to_string().ok();
        windows::Win32::System::Com::CoTaskMemFree(Some(path.0 as *const _));
        folder.map(|folder| std::path::PathBuf::from(folder).join("SnipyNest"))
    }
}

/// COM and Media Foundation for the current thread, released in the same order on drop.
/// A thread that already runs COM in another mode (the UI thread) keeps it as it is.
pub(crate) struct ComGuard {
    com: bool,
    media: bool,
}

impl ComGuard {
    pub(crate) fn new() -> Self {
        use windows::Win32::Media::MediaFoundation::{MFStartup, MFSTARTUP_FULL, MF_VERSION};
        use windows::Win32::System::Com::{CoIncrementMTAUsage, CoInitializeEx, COINIT_MULTITHREADED};
        // Windows objects SnipyNest has already looked up stay valid only while the
        // multithreaded apartment lives; without this, the second recording would use
        // objects freed when the first one's thread ended. Once per process.
        static KEEP_APARTMENT: std::sync::Once = std::sync::Once::new();
        KEEP_APARTMENT.call_once(|| unsafe {
            let _ = CoIncrementMTAUsage();
        });
        unsafe {
            let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let media = MFStartup(MF_VERSION, MFSTARTUP_FULL).is_ok();
            Self { com, media }
        }
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        unsafe {
            if self.media {
                let _ = windows::Win32::Media::MediaFoundation::MFShutdown();
            }
            if self.com {
                windows::Win32::System::Com::CoUninitialize();
            }
        }
    }
}

/// CPU measurements for the ignored measurement tests.
#[cfg(test)]
pub(crate) mod measure {
    use std::time::Duration;

    #[link(name = "kernel32")]
    extern "system" {
        fn QueryProcessCycleTime(process: windows::Win32::Foundation::HANDLE, cycles: *mut u64) -> i32;
        fn QueryThreadCycleTime(thread: windows::Win32::Foundation::HANDLE, cycles: *mut u64) -> i32;
    }

    /// CPU cycles used by this process so far. Counted cycles, unlike the process times
    /// Task Manager samples on clock ticks, include threads that wake briefly and sleep.
    pub fn process_cycles() -> u64 {
        let mut cycles = 0;
        unsafe { QueryProcessCycleTime(windows::Win32::System::Threading::GetCurrentProcess(), &mut cycles) };
        cycles
    }

    /// Cycles one busy core runs in a second, measured by spinning for 300 ms.
    pub fn cycles_per_second() -> f64 {
        let thread = unsafe { windows::Win32::System::Threading::GetCurrentThread() };
        let (mut before, mut after) = (0u64, 0u64);
        let started = std::time::Instant::now();
        unsafe { QueryThreadCycleTime(thread, &mut before) };
        while started.elapsed() < Duration::from_millis(300) {
            std::hint::spin_loop();
        }
        unsafe { QueryThreadCycleTime(thread, &mut after) };
        (after - before) as f64 / started.elapsed().as_secs_f64()
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn recordings_go_to_a_snipynest_folder_in_videos() {
        let folder = super::default_folder().expect("the Videos folder");
        assert!(folder.ends_with("SnipyNest"));
        assert!(folder.parent().is_some_and(|videos| videos.is_absolute()));
    }
}
