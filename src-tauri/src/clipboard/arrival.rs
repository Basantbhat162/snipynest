use std::collections::VecDeque;
use std::time::{Duration, Instant};

/// How long an image counts as "just seen". A paste or dictation app puts the clipboard back
/// within seconds; the same picture copied again minutes later is a new copy and gets a toast.
const RESTORE_WINDOW: Duration = Duration::from_secs(120);

/// A bounded session-only fingerprint cache, never clipboard contents or process titles.
/// Restoring a recently seen image still updates history, but is not a new capture alert.
#[derive(Default)]
pub struct ImageArrivals {
    recent: VecDeque<(String, Instant)>,
    previews: VecDeque<(String, Vec<u8>, Instant)>,
}
/// Apps whose copies are always deliberate captures, even of the same pixels.
fn deliberate(source: Option<&str>) -> bool {
    source.is_some_and(|name| ["SnippingTool.exe", "ScreenClippingHost.exe", "Lightshot.exe", "prtscr.exe"].iter().any(|capture| name.eq_ignore_ascii_case(capture)))
}
impl ImageArrivals {
    /// Similarity affects feedback only: a rewritten image is still stored intact.
    /// This prevents paste/dictation apps from replaying the Pad for the same screenshot.
    pub fn should_notify_preview(&mut self, hash:&str, source:Option<&str>, thumbnail:Option<&str>) -> bool {
        self.should_notify_preview_at(hash, source, thumbnail, false, Instant::now())
    }
    /// `marked`: the copy carries SnipyNest's capture marker (the browser extension).
    pub fn should_notify_marked(&mut self, hash:&str, source:Option<&str>, thumbnail:Option<&str>, marked:bool) -> bool {
        self.should_notify_preview_at(hash, source, thumbnail, marked, Instant::now())
    }
    fn should_notify_preview_at(&mut self, hash:&str, source:Option<&str>, thumbnail:Option<&str>, marked:bool, now:Instant) -> bool {
        use base64::Engine;
        let preview=thumbnail.filter(|value|value.len()<=512*1024)
            .and_then(|value|value.strip_prefix("data:image/png;base64,"))
            .and_then(|value|base64::engine::general_purpose::STANDARD.decode(value).ok())
            .and_then(|bytes|crate::storage::blob::decode_image(&bytes).ok());
        let fingerprint=preview.map(|image| {
            let ratio=format!("{}x{}",image.width(),image.height());
            (ratio,image.resize_exact(16,16,image::imageops::FilterType::Triangle).into_rgb8().into_raw())
        });
        self.previews.retain(|(_,_,seen)|now.duration_since(*seen)<RESTORE_WINDOW);
        // A nearly flat picture (a white page with a little text) shrinks to the same 16x16
        // as any other such picture, so only exact matches count for it.
        let distinct=fingerprint.as_ref().is_some_and(|(_,pixels)|{
            let (low,high)=pixels.iter().fold((u8::MAX,0u8),|(low,high),value|(low.min(*value),high.max(*value)));
            high-low>=48
        });
        let restored=distinct && fingerprint.as_ref().is_some_and(|(ratio,pixels)|self.previews.iter().any(|(size,previous,_)|{
            size==ratio && pixels.iter().zip(previous).map(|(a,b)|a.abs_diff(*b) as usize).sum::<usize>()<=pixels.len()
        }));
        if let Some((ratio,pixels))=fingerprint {
            if self.previews.len()>=16 {self.previews.pop_front();}
            self.previews.push_back((ratio,pixels,now));
        }
        let explicit=marked || deliberate(source);
        (self.should_notify_at(hash,source,now) || explicit) && (!restored || explicit)
    }
    pub fn should_notify(&mut self, hash: &str, source: Option<&str>) -> bool {
        self.should_notify_at(hash, source, Instant::now())
    }
    fn should_notify_at(&mut self, hash: &str, source: Option<&str>, now: Instant) -> bool {
        let seen = self.recent.iter().any(|(value, at)| value == hash && now.duration_since(*at) < RESTORE_WINDOW);
        self.recent.retain(|(value, _)| value != hash);
        self.recent.push_back((hash.to_owned(), now));
        if self.recent.len() > 64 {
            self.recent.pop_front();
        }
        // A deliberate Windows snip may have identical pixels to the previous snip.
        let snip = source.is_some_and(|name| {
            name.eq_ignore_ascii_case("SnippingTool.exe")
                || name.eq_ignore_ascii_case("ScreenClippingHost.exe")
        });
        !seen || snip
    }
}

/// Reads of one clipboard change before giving up: about 2 s of quick retries, then one
/// every 2 s, about 24 s in all.
const MAX_READS: u8 = 20;
/// The pause after the nth failed read. An app that is still writing its picture (or holds
/// the clipboard open) is usually done within a second; 2.0.0 waited 5 s after the fifth.
fn retry_delay(attempts: u8) -> std::time::Duration {
    std::time::Duration::from_millis(match attempts {
        1 => 50,
        2 => 100,
        3 => 200,
        4..=8 => 400,
        _ => 2000,
    })
}

/// Coalesce duplicate Windows messages and retry a temporarily unavailable snapshot.
/// Sequence equality (not ordering) also handles the Windows counter wrapping.
pub struct SequenceGate {
    sequence: u32,
    attempts: u8,
    done: bool,
    next_retry: Option<std::time::Instant>,
}
impl SequenceGate {
    pub fn new(sequence: u32) -> Self {
        Self {
            sequence,
            attempts: 0,
            done: true,
            next_retry: None,
        }
    }
    pub fn attempt(&mut self, sequence: u32, paused: bool) -> bool {
        self.attempt_at(sequence, paused, std::time::Instant::now())
    }
    fn attempt_at(&mut self, sequence: u32, paused: bool, now: std::time::Instant) -> bool {
        // Windows may briefly report no accessible sequence. Do not turn that
        // into a new clipboard event or replay previously completed contents.
        if sequence == 0 {
            if paused {
                self.done = true;
            }
            return false;
        }
        if self.sequence != sequence {
            self.sequence = sequence;
            self.attempts = 0;
            self.done = false;
            self.next_retry = None;
        }
        if paused {
            self.done = true;
        }
        if self.done || self.attempts >= MAX_READS || self.next_retry.is_some_and(|retry| now < retry) {
            return false;
        }
        self.attempts += 1;
        self.next_retry = Some(now + retry_delay(self.attempts));
        true
    }
    /// When the reader should try a failed read again by itself, without waiting for the
    /// next clipboard message or timer tick. None when there is nothing left to retry.
    pub fn retry_in(&self, now: std::time::Instant) -> Option<std::time::Duration> {
        if self.done || self.attempts >= MAX_READS {
            return None;
        }
        Some(self.next_retry.map_or(std::time::Duration::ZERO, |retry| retry.saturating_duration_since(now)))
    }
    /// Resume only re-arms a failed read. Completed, startup and paused contents stay quiet.
    pub fn resume(&mut self) {
        if !self.done {
            self.attempts = 0;
            self.next_retry = None;
        }
    }
    pub fn completed(&mut self) {
        self.done = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restored_image_is_quiet_but_new_image_and_explicit_snip_notify() {
        let mut arrivals = ImageArrivals::default();
        assert!(arrivals.should_notify("image-a", Some("brave.exe")));
        assert!(!arrivals.should_notify("image-a", Some("dictation.exe")));
        assert!(!arrivals.should_notify("image-a", None));
        assert!(arrivals.should_notify("image-a", Some("SnippingTool.exe")));
        assert!(arrivals.should_notify("image-b", Some("brave.exe")));
        assert!(!arrivals.should_notify("image-a", Some("dictation.exe")));
    }
    fn page(seed: u8, text_rows: u32) -> String {
        use base64::Engine;
        // A white page with a few dark lines of "text", like a document screenshot.
        let image = image::RgbImage::from_fn(320, 200, |x, y| {
            let line = y % 20 < 3 && y / 20 < text_rows && (x / 7 + u32::from(seed)) % 5 != 0;
            if line { image::Rgb([30, 30, 30]) } else { image::Rgb([250, 250, 250]) }
        });
        let mut bytes = std::io::Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes.get_ref()))
    }
    #[test]
    fn different_document_pictures_each_get_a_toast() {
        // 2.0.0 matched any two light pages of the same shape as "the same picture put back",
        // so pictures copied from Notion pages never showed the toast.
        let mut arrivals = ImageArrivals::default();
        assert!(arrivals.should_notify_preview("notion-1", Some("Notion.exe"), Some(&page(1, 4))));
        assert!(arrivals.should_notify_preview("notion-2", Some("Notion.exe"), Some(&page(2, 4))));
        assert!(arrivals.should_notify_preview("notion-3", Some("Notion.exe"), Some(&page(3, 4))));
    }
    #[test]
    fn the_same_picture_copied_again_later_gets_a_toast_but_a_quick_restore_does_not() {
        let start = Instant::now();
        let mut arrivals = ImageArrivals::default();
        assert!(arrivals.should_notify_preview_at("a", Some("Notion.exe"), None, false, start));
        assert!(!arrivals.should_notify_preview_at("a", Some("dictation.exe"), None, false, start + Duration::from_secs(3)));
        assert!(arrivals.should_notify_preview_at("a", Some("Notion.exe"), None, false, start + Duration::from_secs(300)));
    }
    #[test]
    fn a_marked_browser_capture_always_gets_a_toast() {
        let mut arrivals = ImageArrivals::default();
        assert!(arrivals.should_notify_marked("page", Some("brave.exe"), None, true));
        assert!(arrivals.should_notify_marked("page", Some("brave.exe"), None, true), "the same page captured again");
        assert!(!arrivals.should_notify_marked("page", Some("brave.exe"), None, false));
    }
    #[test]
    fn fingerprints_are_bounded() {
        let mut arrivals = ImageArrivals::default();
        for n in 0..1000 {
            arrivals.should_notify(&n.to_string(), None);
        }
        assert_eq!(arrivals.recent.len(), 64);
    }
    #[test]
    fn recompressed_paste_restore_is_quiet_but_deliberate_capture_still_notifies() {
        use base64::Engine;
        let preview=|value|{
            let image=image::RgbImage::from_pixel(50,30,image::Rgb([value,80,110]));
            let mut bytes=std::io::Cursor::new(Vec::new());image.write_to(&mut bytes,image::ImageFormat::Png).unwrap();
            format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes.get_ref()))
        };
        let mut arrivals=ImageArrivals::default();
        assert!(arrivals.should_notify_preview("original",Some("Lightshot.exe"),Some(&preview(50))));
        assert!(!arrivals.should_notify_preview("rewritten",Some("Notion.exe"),Some(&preview(51))));
        assert!(arrivals.should_notify_preview("deliberate",Some("Lightshot.exe"),Some(&preview(51))));
        assert!(arrivals.should_notify_preview("deliberate",Some("Lightshot.exe"),Some(&preview(51))));
        assert!(arrivals.should_notify_preview("different",Some("Notion.exe"),Some(&preview(200))));
        for i in 0..50 {arrivals.should_notify_preview(&i.to_string(),None,Some(&preview(i)));}
        assert!(arrivals.previews.len()<=16);
    }
    #[test]
    fn duplicate_events_do_not_decode_again_and_timer_recovers_missed_events() {
        let mut gate = SequenceGate::new(5);
        assert!(!gate.attempt(5, false)); // no startup replay
        assert!(gate.attempt(6, false));
        gate.completed();
        for _ in 0..10000 {
            assert!(!gate.attempt(6, false));
        }
        assert!(gate.attempt(7, false)); // timer sees a new sequence without a message
    }
    /// Drives the gate the way the reader thread does: each failed read is retried when
    /// `retry_in` says. Returns the time of every read.
    fn reads(gate: &mut SequenceGate, sequence: u32, start: std::time::Instant) -> Vec<std::time::Duration> {
        let mut now = start;
        let mut times = Vec::new();
        while gate.attempt_at(sequence, false, now) {
            times.push(now - start);
            match gate.retry_in(now) { Some(wait) => now += wait, None => break }
        }
        times
    }
    #[test]
    fn a_busy_clipboard_is_read_again_within_two_seconds_and_retries_are_bounded() {
        // 2.0.0 retried five times, then once every 5 s: a picture from an app that was still
        // writing it (Notion) reached the Library seconds late, after the toast's moment.
        let start = std::time::Instant::now();
        let mut gate = SequenceGate::new(10);
        let times = reads(&mut gate, 11, start);
        assert_eq!(times.len(), MAX_READS as usize);
        assert!(times[8] <= std::time::Duration::from_millis(2500), "nine reads in the first 2.5 s: {times:?}");
        assert!(*times.last().unwrap() <= std::time::Duration::from_secs(30), "gives up within 30 s");
        assert!(!gate.attempt_at(11, false, start + std::time::Duration::from_secs(600)), "and stays stopped");
        assert_eq!(gate.retry_in(start), None);
    }
    #[test]
    fn slow_retries_stop_and_resume_does_not_replay_completed_or_private_content() {
        let now = std::time::Instant::now();
        let mut gate = SequenceGate::new(10);
        assert!(!gate.attempt_at(10, false, now));
        gate.resume();
        assert!(!gate.attempt_at(10, false, now));
        assert_eq!(reads(&mut gate, 11, now).len(), MAX_READS as usize);
        assert!(!gate.attempt_at(11, false, now + std::time::Duration::from_secs(200)));
        gate.resume();
        assert!(gate.attempt_at(11, false, now + std::time::Duration::from_secs(200)));
        gate.completed();
        gate.resume();
        assert!(!gate.attempt_at(11, false, now));
        assert!(!gate.attempt_at(12, true, now));
        gate.resume();
        assert!(!gate.attempt_at(12, false, now));
    }
    #[test]
    fn repeated_long_suspend_cycles_accept_new_captures_without_replay() {
        let start = std::time::Instant::now();
        let mut gate = SequenceGate::new(10);
        for cycle in 1..=50u32 {
            let now = start + std::time::Duration::from_secs(cycle as u64 * 12 * 60 * 60);
            gate.resume();
            assert!(!gate.attempt_at(9 + cycle, false, now));
            assert!(gate.attempt_at(10 + cycle, false, now));
            gate.completed();
            assert!(!gate.attempt_at(10 + cycle, false, now));
        }
    }
    #[test]
    fn inaccessible_sequence_does_not_replay_completed_or_paused_contents() {
        let mut gate = SequenceGate::new(10);
        assert!(!gate.attempt(0, false));
        assert!(!gate.attempt(10, false));
        assert!(!gate.attempt(11, true));
        assert!(!gate.attempt(0, false));
        assert!(!gate.attempt(11, false));
    }
    #[test]
    fn pausing_while_sequence_is_inaccessible_retires_pending_content() {
        let mut gate = SequenceGate::new(10);
        assert!(gate.attempt(11, false));
        assert!(!gate.attempt(0, true));
        assert!(!gate.attempt(11, false));
    }
    #[test]
    fn busy_clipboard_retries_are_paced_and_new_sequence_recovers() {
        let mut gate = SequenceGate::new(u32::MAX);
        assert!(gate.attempt(1, false));
        assert!(!gate.attempt(1, false), "a duplicate message is not another read");
        assert!(gate.attempt(2, false));
        assert!(!gate.attempt(3, true));
        assert!(!gate.attempt(3, false)); // unpause does not replay private paused content
        assert!(gate.attempt(4, false));
    }
}
