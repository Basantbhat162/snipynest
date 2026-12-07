pub mod native;
pub mod stager;

pub use stager::DragDropStager;

/// How long a dropped file stays staged before it is shredded.
pub const DROP_GRACE: std::time::Duration = std::time::Duration::from_secs(5 * 60);
