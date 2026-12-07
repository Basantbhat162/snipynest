//! Overwrite-then-delete for files that held clipboard content.
//!
//! Overwriting makes the old bytes unreadable through the file system and to ordinary
//! recovery tools on hard disks. SSDs and copy-on-write storage may keep old blocks until
//! the drive reuses them; PRIVACY.md says so. Encryption at rest (a later phase) is the
//! complete answer.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

const CHUNK: usize = 64 * 1024;

/// Overwrites a file with zeros, renames it so its name does not linger, then deletes it.
/// A file that cannot be overwritten (read-only, locked) is still deleted when possible.
pub fn shred_file(path: &Path) -> io::Result<()> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() {
        // Links and other entries are removed without touching what they point to.
        return fs::remove_file(path);
    }
    let _ = overwrite(path, metadata.len());
    let target = renamed(path).unwrap_or_else(|| path.to_path_buf());
    fs::remove_file(target)
}

fn overwrite(path: &Path, len: u64) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).open(path)?;
    let zeros = [0u8; CHUNK];
    let mut left = len;
    while left > 0 {
        let step = left.min(CHUNK as u64) as usize;
        file.write_all(&zeros[..step])?;
        left -= step as u64;
    }
    file.sync_all()
}

fn renamed(path: &Path) -> Option<PathBuf> {
    let target = path.with_file_name(format!("{}.erased", uuid::Uuid::new_v4().simple()));
    fs::rename(path, &target).ok().map(|_| target)
}

/// Shreds every file under `dir` and removes the folders. Links are removed, not followed.
/// Returns the number of files shredded; the first error is returned after trying the rest.
pub fn shred_tree(dir: &Path) -> io::Result<usize> {
    let mut count = 0;
    let mut first_error = None;
    shred_tree_into(dir, &mut count, &mut first_error);
    match first_error {
        Some(error) => Err(error),
        None => Ok(count),
    }
}

fn shred_tree_into(dir: &Path, count: &mut usize, first_error: &mut Option<io::Error>) {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return,
        Err(error) => {
            first_error.get_or_insert(error);
            return;
        }
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let result = match entry.file_type() {
            Ok(kind) if kind.is_dir() => {
                shred_tree_into(&path, count, first_error);
                continue;
            }
            Ok(kind) if kind.is_file() => shred_file(&path).map(|_| *count += 1),
            _ => fs::remove_file(&path).or_else(|_| fs::remove_dir(&path)),
        };
        if let Err(error) = result {
            first_error.get_or_insert(error);
        }
    }
    if let Err(error) = fs::remove_dir(dir) {
        if error.kind() != io::ErrorKind::NotFound {
            first_error.get_or_insert(error);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/test-data").join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn shredded_files_and_folders_are_gone_and_missing_folders_are_fine() {
        let dir = temp_dir();
        fs::write(dir.join("clip.png"), vec![7u8; CHUNK * 2 + 5]).unwrap();
        fs::create_dir_all(dir.join("drops/session")).unwrap();
        fs::write(dir.join("drops/session/note.txt"), b"synthetic text").unwrap();
        fs::write(dir.join("empty.bin"), b"").unwrap();
        assert_eq!(shred_tree(&dir).unwrap(), 3);
        assert!(!dir.exists());
        assert_eq!(shred_tree(&dir).unwrap(), 0, "a missing folder is already erased");
    }

    #[test]
    fn shredding_one_file_leaves_its_neighbours() {
        let dir = temp_dir();
        fs::write(dir.join("a.png"), b"aaaa").unwrap();
        fs::write(dir.join("b.png"), b"bbbb").unwrap();
        shred_file(&dir.join("a.png")).unwrap();
        let left: Vec<_> = fs::read_dir(&dir).unwrap().flatten().map(|entry| entry.file_name()).collect();
        assert_eq!(left, vec![std::ffi::OsString::from("b.png")]);
        fs::remove_dir_all(dir).unwrap();
    }
}
