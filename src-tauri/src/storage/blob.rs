use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::imageops::FilterType;
use image::ImageFormat;
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};

pub const MAX_ENCODED_IMAGE_BYTES: usize = 64 * 1024 * 1024;
pub fn decode_image(bytes: &[u8]) -> std::io::Result<image::DynamicImage> {
    if bytes.len() > MAX_ENCODED_IMAGE_BYTES {
        return Err(std::io::Error::other(
            "Image exceeds the 64 MB encoded limit",
        ));
    }
    let (width, height) = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()?
        .into_dimensions()
        .map_err(std::io::Error::other)?;
    if u64::from(width) * u64::from(height) > 32_000_000 {
        return Err(std::io::Error::other(
            "Image exceeds the 32 million pixel limit",
        ));
    }
    let mut reader = image::ImageReader::new(Cursor::new(bytes)).with_guessed_format()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(32768);
    limits.max_image_height = Some(32768);
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    reader.decode().map_err(std::io::Error::other)
}

/// SHA-256 hex names only: anything else could escape the blob directory.
pub fn is_valid_hash(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|c| c.is_ascii_hexdigit())
}

/// Preview bounds, in physical pixels on the longest side.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ThumbSize {
    /// Quick Clipboard rows (48 CSS px, up to 3x scale).
    Small,
    /// Sidebar cards and the Capture Pad (about 384 CSS px at 2x scale).
    Medium,
}

impl ThumbSize {
    pub const ALL: [ThumbSize; 2] = [ThumbSize::Small, ThumbSize::Medium];
    pub fn max_side(self) -> u32 {
        match self {
            ThumbSize::Small => 160,
            ThumbSize::Medium => 768,
        }
    }
    /// `preview-v2` keeps caches created by earlier versions valid.
    fn cache_suffix(self) -> &'static str {
        match self {
            ThumbSize::Small => "thumb-160.png",
            ThumbSize::Medium => "preview-v2.png",
        }
    }
}

pub struct BlobStore {
    base_dir: PathBuf,
}

impl BlobStore {
    pub fn new<P: AsRef<Path>>(base_dir: P) -> std::io::Result<Self> {
        let path = base_dir.as_ref().to_path_buf();
        fs::create_dir_all(&path)?;
        Ok(Self { base_dir: path })
    }

    /// Compute SHA-256 hash of raw bytes
    pub fn compute_hash(bytes: &[u8]) -> String {
        let mut hasher = Sha256::new();
        hasher.update(bytes);
        format!("{:x}", hasher.finalize())
    }

    /// The hash [`save_image`](Self::save_image) gives these image bytes, without saving them.
    pub fn normalized_hash(bytes: &[u8]) -> std::io::Result<String> {
        let img = image::DynamicImage::ImageRgba8(decode_image(bytes)?.into_rgba8());
        let mut png = Vec::new();
        img.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).map_err(std::io::Error::other)?;
        Ok(Self::compute_hash(&png))
    }

    /// Store image bytes content-addressably as `<hash>.png`
    pub fn save_image(
        &self,
        bytes: &[u8],
    ) -> std::io::Result<(String, Option<String>, Option<String>)> {
        // RGB PNGs and opaque RGBA PNGs are the same clipboard image. Use one
        // pixel representation so a terminal rewrite cannot create another hash.
        let img = image::DynamicImage::ImageRgba8(decode_image(bytes)?.into_rgba8());
        let mut png = Vec::new();
        img.write_to(&mut Cursor::new(&mut png), ImageFormat::Png)
            .map_err(std::io::Error::other)?;
        if png.len() > MAX_ENCODED_IMAGE_BYTES {
            return Err(std::io::Error::other(
                "Normalized PNG exceeds the 64 MB limit",
            ));
        }
        let hash = Self::compute_hash(&png);
        let file_path = self.get_blob_path(&hash);

        // Deduplication: Only write if file doesn't already exist
        if !file_path.exists() {
            self.write_atomically(&file_path, &png)?;
        }

        // Generate downscaled thumbnail and dimensions
        let dimensions = Some(format!("{}x{}", img.width(), img.height()));
        let mut thumbnail = None;

        {
            // Two physical pixels per sidebar CSS pixel on common high-DPI displays. Triangle
            // is about three times faster than Lanczos3 on a 4K frame and looks the same at
            // this size; it is on the path from snip to toast.
            let thumb = img.resize(
                768.min(img.width()),
                768.min(img.height()),
                FilterType::Triangle,
            );
            let mut thumb_bytes = Vec::new();
            if thumb
                .write_to(&mut Cursor::new(&mut thumb_bytes), ImageFormat::Png)
                .is_ok()
            {
                // Seed the Medium preview cache, so the first Sidebar view does not decode
                // the original again. Small images are served as originals and need none.
                if img.width() > ThumbSize::Medium.max_side() || img.height() > ThumbSize::Medium.max_side() {
                    let cached = self.base_dir.join(format!("{hash}.{}", ThumbSize::Medium.cache_suffix()));
                    if !cached.exists() {
                        let _ = self.write_atomically(&cached, &thumb_bytes);
                    }
                }
                // And the Small one (clipboard popup rows), from the Medium pixels: cheap.
                let small = ThumbSize::Small.max_side();
                if img.width() > small || img.height() > small {
                    let cached = self.base_dir.join(format!("{hash}.{}", ThumbSize::Small.cache_suffix()));
                    let mut small_bytes = Vec::new();
                    if !cached.exists() && thumb.resize(small, small, FilterType::Triangle).write_to(&mut Cursor::new(&mut small_bytes), ImageFormat::Png).is_ok() {
                        let _ = self.write_atomically(&cached, &small_bytes);
                    }
                }
                thumbnail = Some(format!(
                    "data:image/png;base64,{}",
                    BASE64.encode(&thumb_bytes)
                ));
            }
        }

        Ok((hash, dimensions, thumbnail))
    }

    /// Get absolute path to the stored blob
    pub fn get_pdf_path(&self, hash: &str) -> PathBuf {
        self.get_blob_path(hash).with_extension("pdf")
    }

    pub fn save_pdf(&self, bytes: &[u8]) -> std::io::Result<String> {
        if !crate::clipboard::pdf::valid_pdf(bytes) {
            return Err(std::io::Error::other("Invalid PDF or PDF exceeds 32 MB"));
        }
        let hash = Self::compute_hash(bytes);
        let path = self.get_pdf_path(&hash);
        if !path.exists() {
            self.write_atomically(&path, bytes)?;
        }
        Ok(hash)
    }

    pub fn get_blob_path(&self, hash: &str) -> PathBuf {
        if !is_valid_hash(hash) {
            return self.base_dir.join("__invalid_blob__.png");
        }
        self.base_dir.join(format!("{}.png", hash))
    }

    /// A bounded PNG preview of a stored image, generated once and cached beside the blob.
    /// Cached reads run concurrently; at most two are generated at once so several cards
    /// opening together cannot each hold a decoded 32-megapixel frame. Originals are never rewritten,
    /// and an image already within the bound is served as its original bytes.
    pub fn thumbnail_png(&self, hash: &str, size: ThumbSize) -> std::io::Result<Vec<u8>> {
        if !is_valid_hash(hash) {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "Invalid image hash"));
        }
        let cached = self.base_dir.join(format!("{hash}.{}", size.cache_suffix()));
        if let Ok(bytes) = fs::read(&cached) {
            return Ok(bytes);
        }
        // At most two at once: enough that one large image doesn't hold up the rest of the
        // list, few enough that decoded frames stay bounded (two 32-megapixel frames).
        static GENERATING: (parking_lot::Mutex<usize>, parking_lot::Condvar) = (parking_lot::Mutex::new(0), parking_lot::Condvar::new());
        struct Slot;
        impl Drop for Slot {
            fn drop(&mut self) {
                *GENERATING.0.lock() -= 1;
                GENERATING.1.notify_one();
            }
        }
        let _slot = {
            let mut running = GENERATING.0.lock();
            while *running >= 2 {
                GENERATING.1.wait(&mut running);
            }
            *running += 1;
            Slot
        };
        // Another request may have produced it while this one waited.
        if let Ok(bytes) = fs::read(&cached) {
            return Ok(bytes);
        }
        let original = fs::read(self.get_blob_path(hash))?;
        let img = decode_image(&original)?;
        let max = size.max_side();
        if img.width() <= max && img.height() <= max {
            return Ok(original);
        }
        let mut bytes = Vec::new();
        img.resize(max, max, FilterType::Triangle)
            .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
            .map_err(std::io::Error::other)?;
        self.write_atomically(&cached, &bytes)?;
        Ok(bytes)
    }

    /// Writes beside the blobs under a unique pending name, then renames into place, so a
    /// concurrent reader sees either nothing or the complete file.
    fn write_atomically(&self, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
        let pending = self.base_dir.join(format!("{}.pending", uuid::Uuid::new_v4()));
        let result = (|| {
            let mut file = OpenOptions::new().create_new(true).write(true).open(&pending)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&pending, path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&pending);
        }
        result
    }

    /// Shreds every stored original, preview and PDF, then recreates the empty folder.
    pub fn erase_all(&self) -> std::io::Result<usize> {
        let count = super::erase::shred_tree(&self.base_dir)?;
        fs::create_dir_all(&self.base_dir)?;
        Ok(count)
    }

    /// Delete blob file if it exists
    pub fn delete_blob(&self, hash: &str) -> std::io::Result<()> {
        if is_valid_hash(hash) {
            // Originals, previews and PDFs are overwritten before they are deleted.
            for size in ThumbSize::ALL {
                let cached = self.base_dir.join(format!("{hash}.{}", size.cache_suffix()));
                if cached.exists() {
                    let _ = super::erase::shred_file(&cached);
                }
            }
            let pdf = self.get_pdf_path(hash);
            if pdf.exists() {
                super::erase::shred_file(&pdf)?;
            }
        }
        let path = self.get_blob_path(hash);
        if path.exists() {
            super::erase::shred_file(&path)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn previews_upgrade_existing_images_without_changing_originals() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-data")
            .join(uuid::Uuid::new_v4().to_string());
        let store = BlobStore::new(&dir).unwrap();
        let mut original = Vec::new();
        image::RgbImage::from_pixel(1170, 614, image::Rgb([12, 50, 100]))
            .write_to(&mut Cursor::new(&mut original), ImageFormat::Png)
            .unwrap();
        let hash = BlobStore::compute_hash(&original);
        fs::write(store.get_blob_path(&hash), &original).unwrap();
        let preview = store.thumbnail_png(&hash, ThumbSize::Medium).unwrap();
        let decoded = decode_image(&preview).unwrap();
        assert_eq!(decoded.width(), 768);
        assert!(decoded.height() > 390 && decoded.height() < 410);
        assert_eq!(store.thumbnail_png(&hash, ThumbSize::Medium).unwrap(), preview);
        let small = decode_image(&store.thumbnail_png(&hash, ThumbSize::Small).unwrap()).unwrap();
        assert_eq!(small.width(), 160);
        assert_eq!(fs::read(store.get_blob_path(&hash)).unwrap(), original);
        store.delete_blob(&hash).unwrap();
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn saving_a_large_image_seeds_the_preview_cache_once() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-data")
            .join(uuid::Uuid::new_v4().to_string());
        let store = BlobStore::new(&dir).unwrap();
        let mut original = Vec::new();
        image::RgbImage::from_pixel(1600, 900, image::Rgb([200, 10, 10]))
            .write_to(&mut Cursor::new(&mut original), ImageFormat::Png)
            .unwrap();
        let (hash, _, thumbnail) = store.save_image(&original).unwrap();
        let cached = fs::read(dir.join(format!("{hash}.preview-v2.png"))).unwrap();
        // The cache and the stored data URL are the same 768 px preview.
        assert_eq!(BASE64.decode(thumbnail.unwrap().split_once(',').unwrap().1).unwrap(), cached);
        assert_eq!(store.thumbnail_png(&hash, ThumbSize::Medium).unwrap(), cached);
        store.delete_blob(&hash).unwrap();
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn small_images_are_served_as_originals_and_bad_hashes_are_refused() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-data")
            .join(uuid::Uuid::new_v4().to_string());
        let store = BlobStore::new(&dir).unwrap();
        let mut original = Vec::new();
        image::RgbImage::from_pixel(40, 30, image::Rgb([1, 2, 3]))
            .write_to(&mut Cursor::new(&mut original), ImageFormat::Png)
            .unwrap();
        let hash = BlobStore::compute_hash(&original);
        fs::write(store.get_blob_path(&hash), &original).unwrap();
        assert_eq!(store.thumbnail_png(&hash, ThumbSize::Small).unwrap(), original);
        // No cache copy is written for an image that is already small enough.
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        for bad in ["../clips", "..\\..\\x", &"g".repeat(64), ""] {
            assert_eq!(store.thumbnail_png(bad, ThumbSize::Small).unwrap_err().kind(), std::io::ErrorKind::InvalidInput);
        }
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn invalid_images_do_not_create_blobs_and_jpeg_is_normalized_to_png() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-data")
            .join(uuid::Uuid::new_v4().to_string());
        let store = BlobStore::new(&dir).unwrap();
        assert!(store.save_image(b"not an image").is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        let mut jpeg = Vec::new();
        image::RgbImage::from_pixel(2, 3, image::Rgb([12, 50, 100]))
            .write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg)
            .unwrap();
        let (hash, dimensions, _) = store.save_image(&jpeg).unwrap();
        assert_eq!(dimensions.as_deref(), Some("2x3"));
        assert!(fs::read(store.get_blob_path(&hash))
            .unwrap()
            .starts_with(b"\x89PNG\r\n\x1a\n"));
        fs::remove_dir_all(dir).unwrap();
    }
}
