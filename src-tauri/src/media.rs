//! `snipy:` media protocol: Clip images for the WebViews, loaded and decoded by the browser
//! engine instead of travelling through IPC as base64 strings.
//!
//! Routes (on Windows the WebView addresses them as `http://snipy.localhost/...`):
//! - `thumb/<clip id>?s=sm|md`: bounded PNG preview of an image or PDF Clip.
//! - `full/<clip id>`: the stored original PNG of an image Clip, for the editor.
//!
//! Requests name a Clip ID, never a path. Only image and PDF Clips resolve, only GET is
//! served, and only SnipyNest's own windows may ask. Failures return a bare status code.
use crate::storage::{blob::ThumbSize, ClipType, Database};
use base64::Engine;
use std::sync::Arc;
use tauri::http::{header, Method, Request, Response, StatusCode};

pub const SCHEME: &str = "snipy";

/// Windows that load SnipyNest's own UI.
const WINDOWS: [&str; 4] = ["main", "capture-pad", "capture-overlay", crate::quick_clipboard::LABEL];

#[derive(Debug, PartialEq, Eq)]
pub enum MediaRequest {
    Thumb { id: String, size: ThumbSize },
    Full { id: String },
}

/// Decodes the percent-escapes `convertFileSrc` adds (`thumb%2F<id>`).
fn percent_decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = value.get(index + 1..index + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

pub fn parse(path: &str, query: Option<&str>) -> Option<MediaRequest> {
    let path = percent_decode(path)?;
    let mut parts = path.trim_start_matches('/').split('/');
    let (kind, id, rest) = (parts.next()?, parts.next()?, parts.next());
    if rest.is_some() || !valid_id(id) {
        return None;
    }
    let size = query
        .unwrap_or("")
        .split('&')
        .find_map(|pair| pair.strip_prefix("s="));
    match kind {
        "thumb" => Some(MediaRequest::Thumb {
            id: id.to_string(),
            size: match size {
                Some("sm") => ThumbSize::Small,
                Some("md") | None => ThumbSize::Medium,
                Some(_) => return None,
            },
        }),
        "full" => Some(MediaRequest::Full { id: id.to_string() }),
        _ => None,
    }
}

/// Origins of SnipyNest's own pages, for the editor's canvas (`crossOrigin="anonymous"`).
pub fn allowed_origin(origin: &str) -> bool {
    matches!(origin, "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost")
        || (cfg!(debug_assertions) && origin == "http://localhost:1420")
}

fn stored_thumbnail_png(db: &Database, id: &str) -> Option<Vec<u8>> {
    let data_url = db.stored_thumbnail(id).ok()??;
    let encoded = data_url.strip_prefix("data:image/png;base64,")?;
    base64::engine::general_purpose::STANDARD.decode(encoded).ok()
}

/// Resolves a request to PNG bytes, or the status to return.
pub fn load(db: &Database, request: &MediaRequest) -> Result<Vec<u8>, StatusCode> {
    let id = match request {
        MediaRequest::Thumb { id, .. } | MediaRequest::Full { id } => id,
    };
    let (clip_type, hash) = db
        .media_source(id)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .ok_or(StatusCode::NOT_FOUND)?;
    match (request, clip_type) {
        (MediaRequest::Full { .. }, ClipType::Image) => {
            std::fs::read(db.get_blob_store().get_blob_path(&hash)).map_err(|_| StatusCode::NOT_FOUND)
        }
        (MediaRequest::Thumb { size, .. }, ClipType::Image) => db
            .get_blob_store()
            .thumbnail_png(&hash, *size)
            // A missing original can still show the preview stored at capture time.
            .or_else(|_| stored_thumbnail_png(db, id).ok_or(StatusCode::NOT_FOUND)),
        // PDF Clips keep only the preview rendered at capture time.
        (MediaRequest::Thumb { .. }, ClipType::File) => {
            stored_thumbnail_png(db, id).ok_or(StatusCode::NOT_FOUND)
        }
        _ => Err(StatusCode::NOT_FOUND),
    }
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = code;
    response
}

pub fn respond(db: &Database, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() != Method::GET {
        return status(StatusCode::METHOD_NOT_ALLOWED);
    }
    let Some(media) = parse(request.uri().path(), request.uri().query()) else {
        return status(StatusCode::NOT_FOUND);
    };
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .filter(|origin| allowed_origin(origin));
    match load(db, &media) {
        Ok(bytes) => {
            let mut builder = Response::builder()
                .header(header::CONTENT_TYPE, "image/png")
                .header("X-Content-Type-Options", "nosniff")
                // URLs carry the image hash (`v=`), so a URL's bytes never change.
                .header(header::CACHE_CONTROL, "no-store"); // deleted clips must not linger in the WebView disk cache
            if let Some(origin) = origin {
                builder = builder
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
                    .header(header::VARY, "Origin");
            }
            builder.body(bytes).unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR))
        }
        Err(code) => status(code),
    }
}

/// Registers the protocol. Work runs on the blocking pool so the WebView never waits on
/// the UI thread, and the database handle is shared rather than reopened.
pub fn register<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
    db: Arc<Database>,
) -> tauri::Builder<R> {
    builder.register_asynchronous_uri_scheme_protocol(SCHEME, move |context, request, responder| {
        if !WINDOWS.contains(&context.webview_label()) {
            responder.respond(status(StatusCode::FORBIDDEN));
            return;
        }
        let db = db.clone();
        tauri::async_runtime::spawn_blocking(move || responder.respond(respond(&db, &request)));
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0";

    #[test]
    fn parses_thumbnail_and_full_routes_including_escaped_slashes() {
        assert_eq!(
            parse(&format!("/thumb%2F{ID}"), Some("s=sm&v=abc")),
            Some(MediaRequest::Thumb { id: ID.into(), size: ThumbSize::Small })
        );
        assert_eq!(
            parse(&format!("/thumb/{ID}"), None),
            Some(MediaRequest::Thumb { id: ID.into(), size: ThumbSize::Medium })
        );
        assert_eq!(parse(&format!("/full%2f{ID}"), Some("v=1")), Some(MediaRequest::Full { id: ID.into() }));
    }

    #[test]
    fn refuses_paths_unknown_routes_and_sizes() {
        for path in [
            "/thumb/..%2F..%2Fclips.db",
            "/thumb/../clips.db",
            "/full/a%5Cb",
            "/full/C:%2FWindows",
            "/full/",
            "/thumb",
            "/blob/abc",
            "/thumb/abc/extra",
            "/thumb/%zz",
            "/thumb/%C0%AF",
        ] {
            assert_eq!(parse(path, None), None, "{path}");
        }
        assert_eq!(parse(&format!("/thumb/{}", "a".repeat(65)), None), None);
        assert_eq!(parse(&format!("/thumb/{ID}"), Some("s=xl")), None);
    }

    #[test]
    fn only_snipynest_origins_receive_cors() {
        assert!(allowed_origin("http://tauri.localhost"));
        assert!(allowed_origin("https://tauri.localhost"));
        assert!(!allowed_origin("http://evil.localhost"));
        assert!(!allowed_origin("http://tauri.localhost.example.com"));
        assert!(!allowed_origin("null"));
    }

    #[test]
    fn serves_images_and_pdf_previews_by_id_and_nothing_else() {
        let dir = std::env::temp_dir().join(format!("snipynest-media-{}", uuid::Uuid::new_v4()));
        let db = Database::new(dir.join("clips.db"), dir.join("blobs")).unwrap();
        let mut png = Vec::new();
        image::RgbaImage::from_pixel(1000, 500, image::Rgba([10, 20, 30, 255]))
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let image = db.insert_image(&png, Some("Synthetic"), None).unwrap();
        let text = db.insert_text("secret text", ClipType::Text, None, None).unwrap();

        let full = load(&db, &MediaRequest::Full { id: image.id.clone() }).unwrap();
        assert_eq!(full, std::fs::read(db.get_blob_store().get_blob_path(&image.hash)).unwrap());
        let thumb = load(&db, &MediaRequest::Thumb { id: image.id.clone(), size: ThumbSize::Small }).unwrap();
        assert_eq!(crate::storage::blob::decode_image(&thumb).unwrap().width(), 160);

        // Text never leaves through this protocol, and unknown IDs are just missing.
        assert_eq!(load(&db, &MediaRequest::Full { id: text.id.clone() }), Err(StatusCode::NOT_FOUND));
        assert_eq!(load(&db, &MediaRequest::Thumb { id: text.id, size: ThumbSize::Medium }), Err(StatusCode::NOT_FOUND));
        assert_eq!(load(&db, &MediaRequest::Full { id: ID.into() }), Err(StatusCode::NOT_FOUND));

        // A PDF Clip shows its capture-time preview; the PDF itself is not served.
        let pdf = db.insert_pdf(b"%PDF-1.4\nsynthetic\n%%EOF\n", Some(&png), None, None).unwrap();
        let preview = load(&db, &MediaRequest::Thumb { id: pdf.id.clone(), size: ThumbSize::Medium }).unwrap();
        assert!(preview.starts_with(b"\x89PNG"));
        assert_eq!(load(&db, &MediaRequest::Full { id: pdf.id }), Err(StatusCode::NOT_FOUND));

        // Clips in Trash still show previews there.
        db.move_to_trash(&image.id).unwrap();
        assert!(load(&db, &MediaRequest::Thumb { id: image.id.clone(), size: ThumbSize::Medium }).is_ok());

        // A missing original falls back to the preview stored at capture time.
        std::fs::remove_file(db.get_blob_store().get_blob_path(&image.hash)).unwrap();
        for size in ThumbSize::ALL {
            let _ = db.get_blob_store().delete_blob(&image.hash);
            assert!(load(&db, &MediaRequest::Thumb { id: image.id.clone(), size }).is_ok());
        }
        assert_eq!(load(&db, &MediaRequest::Full { id: image.id }), Err(StatusCode::NOT_FOUND));
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn non_get_requests_are_refused() {
        let dir = std::env::temp_dir().join(format!("snipynest-media-{}", uuid::Uuid::new_v4()));
        let db = Database::new(dir.join("clips.db"), dir.join("blobs")).unwrap();
        let request = Request::builder()
            .method(Method::POST)
            .uri(format!("http://snipy.localhost/full/{ID}"))
            .body(Vec::new())
            .unwrap();
        assert_eq!(respond(&db, &request).status(), StatusCode::METHOD_NOT_ALLOWED);
        let request = Request::builder()
            .uri("http://snipy.localhost/thumb/..%2Fclips.db")
            .header(header::ORIGIN, "http://tauri.localhost")
            .body(Vec::new())
            .unwrap();
        let response = respond(&db, &request);
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert!(response.headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }
}
