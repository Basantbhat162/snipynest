//! Recordings live in the person's own folders, so deleting one for good moves its file to the
//! Windows Recycle Bin instead of destroying it. Only files on fixed local drives are moved:
//! elsewhere (network shares, some USB drives) Windows has no Recycle Bin and would delete the
//! file outright, so it is left where it is.
use std::path::{Path, PathBuf};

/// The path list `SHFileOperationW` takes: each path ends with a NUL, the list with another.
fn path_list(paths: &[PathBuf]) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    let mut list = Vec::new();
    for path in paths {
        list.extend(path.as_os_str().encode_wide().filter(|&unit| unit != 0));
        list.push(0);
    }
    list.push(0);
    list
}

/// Whether Windows keeps a Recycle Bin on the drive that holds `path`.
fn has_recycle_bin(path: &Path) -> bool {
    use std::os::windows::ffi::OsStrExt;
    use std::path::Component;
    let Some(Component::Prefix(prefix)) = path.components().next() else { return false };
    let root: Vec<u16> = prefix.as_os_str().encode_wide().chain("\\".encode_utf16()).chain(std::iter::once(0)).collect();
    // DRIVE_FIXED (3): a local disk.
    unsafe { windows_sys::Win32::Storage::FileSystem::GetDriveTypeW(root.as_ptr()) == 3 }
}

/// Moves the files that exist to the Recycle Bin, silently. Returns how many were moved.
pub fn recycle(paths: &[PathBuf]) -> usize {
    let movable: Vec<PathBuf> = paths
        .iter()
        .filter(|path| path.is_absolute() && path.is_file() && has_recycle_bin(path))
        .cloned()
        .collect();
    if movable.is_empty() {
        return 0;
    }
    use windows_sys::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW};
    let from = path_list(&movable);
    let mut operation: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    operation.wFunc = FO_DELETE;
    operation.pFrom = from.as_ptr();
    operation.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) as u16;
    if unsafe { SHFileOperationW(&mut operation) } != 0 {
        return 0;
    }
    movable.iter().filter(|path| !path.exists()).count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_path_list_ends_each_path_and_the_list_with_a_nul() {
        let list = path_list(&[PathBuf::from("D:\\a.mp4"), PathBuf::from("D:\\b c.mp4")]);
        let text = String::from_utf16(&list).unwrap();
        assert_eq!(text, "D:\\a.mp4\0D:\\b c.mp4\0\0");
    }

    #[test]
    fn relative_and_missing_paths_are_never_touched() {
        assert_eq!(recycle(&[PathBuf::from("relative.mp4"), PathBuf::from("Z:\\nowhere\\gone.mp4")]), 0);
        assert!(!has_recycle_bin(Path::new("relative.mp4")));
    }

    /// Puts one small synthetic file in this PC's Recycle Bin.
    #[test]
    #[ignore = "moves a synthetic file to this PC's Recycle Bin"]
    fn a_file_on_a_local_drive_goes_to_the_recycle_bin() {
        let path = std::env::temp_dir().join(format!("snipynest-recycle-{}.mp4", uuid::Uuid::new_v4()));
        std::fs::write(&path, b"synthetic").unwrap();
        assert!(has_recycle_bin(&path));
        assert_eq!(recycle(&[path.clone()]), 1);
        assert!(!path.exists());
    }
}
