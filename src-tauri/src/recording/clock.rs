//! The recording's own time line. Every picture and every sound sample is placed by the
//! same performance-counter clock (100 ns units, as Windows reports it for captured frames
//! and audio packets), minus the time spent paused. That is what keeps sound in sync.

/// 100-nanosecond units per second.
pub const UNITS: i64 = 10_000_000;

#[derive(Debug, Clone)]
pub struct Clock {
    start: i64,
    /// Finished pauses as (from, to), in clock time.
    pauses: Vec<(i64, i64)>,
    paused_at: Option<i64>,
}

impl Clock {
    pub fn new(start: i64) -> Self {
        Self { start, pauses: Vec::new(), paused_at: None }
    }

    pub fn is_paused(&self) -> bool {
        self.paused_at.is_some()
    }

    pub fn pause(&mut self, now: i64) {
        if self.paused_at.is_none() {
            self.paused_at = Some(now.max(self.start));
        }
    }

    pub fn resume(&mut self, now: i64) {
        if let Some(from) = self.paused_at.take() {
            if now > from {
                self.pauses.push((from, now));
            }
        }
    }

    /// Recording time of a moment, or None when it was before the start or during a pause.
    pub fn media_time(&self, at: i64) -> Option<i64> {
        if at < self.start || self.paused_at.is_some_and(|from| at >= from) {
            return None;
        }
        let mut paused = 0;
        for &(from, to) in &self.pauses {
            if at >= to {
                paused += to - from;
            } else if at >= from {
                return None;
            }
        }
        Some(at - self.start - paused)
    }

    /// Recording time so far; while paused, the time at which the pause began.
    pub fn elapsed(&self, now: i64) -> i64 {
        let at = self.paused_at.map_or(now, |from| from.min(now));
        let paused: i64 = self.pauses.iter().map(|(from, to)| to - from).sum();
        (at - self.start - paused).max(0)
    }
}

/// What the frame clock should do now: which frame index to write (if one is due) and how
/// many due frames to skip because the recorder fell behind. Frames sit on a fixed grid, so a
/// late frame never shifts the pictures against the sound.
pub fn due_frame(media_now: i64, next: u64, frame_units: i64) -> (Option<u64>, u64) {
    if media_now < next as i64 * frame_units {
        return (None, 0);
    }
    let newest = (media_now / frame_units) as u64;
    // More than two frames behind: write the newest one and count the rest as dropped.
    if newest > next + 2 {
        (Some(newest), newest - next)
    } else {
        (Some(next), 0)
    }
}

/// Audio sample position of a recording time, at `rate` samples per second.
pub fn sample_at(media_time: i64, rate: u32) -> i64 {
    ((media_time as i128 * rate as i128) / UNITS as i128) as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: i64 = UNITS;

    #[test]
    fn paused_time_is_left_out_of_the_recording() {
        let mut clock = Clock::new(100 * S);
        assert_eq!(clock.media_time(99 * S), None, "before the start");
        assert_eq!(clock.media_time(103 * S), Some(3 * S));
        clock.pause(105 * S);
        assert!(clock.is_paused());
        assert_eq!(clock.media_time(106 * S), None, "during the pause");
        assert_eq!(clock.elapsed(109 * S), 5 * S, "the timer stops while paused");
        clock.resume(110 * S);
        assert_eq!(clock.media_time(111 * S), Some(6 * S), "the 5 s pause is skipped");
        assert_eq!(clock.media_time(107 * S), None, "a late audio packet from the pause is dropped");
        assert_eq!(clock.media_time(104 * S), Some(4 * S), "a late packet from before the pause keeps its place");
        clock.pause(112 * S);
        clock.resume(112 * S);
        assert_eq!(clock.media_time(113 * S), Some(8 * S), "an empty pause changes nothing");
        assert_eq!(clock.elapsed(113 * S), 8 * S);
    }

    #[test]
    fn frames_stay_on_the_grid_and_lateness_is_counted() {
        let frame = S / 30;
        assert_eq!(due_frame(0, 0, frame), (Some(0), 0));
        assert_eq!(due_frame(frame - 1, 1, frame), (None, 0), "not yet due");
        assert_eq!(due_frame(frame * 2 + 5, 1, frame), (Some(1), 0), "slightly late: catch up one by one");
        assert_eq!(due_frame(frame * 10, 3, frame), (Some(10), 7), "far behind: skip to now");
    }

    #[test]
    fn sample_positions_follow_the_clock() {
        assert_eq!(sample_at(S, 48_000), 48_000);
        assert_eq!(sample_at(S / 100, 48_000), 480);
        assert_eq!(sample_at(3_600 * S, 48_000), 172_800_000, "an hour does not overflow");
    }
}
