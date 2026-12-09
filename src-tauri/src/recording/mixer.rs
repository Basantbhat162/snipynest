//! Mixes system sound and the microphone into one stereo track.
//!
//! Each source adds packets at the sample position its timestamp gives. Small timing jitter
//! (under 10 ms) is ignored so a source plays on without clicks; a bigger jump (a gap or a
//! device hiccup) moves the source to where its timestamp says. Whatever no source covered,
//! such as system sound while nothing plays, is silence.
use std::collections::VecDeque;

pub const RATE: u32 = 48_000;
pub const CHANNELS: usize = 2;
/// Jitter within this many sample frames keeps a source contiguous.
const TOLERANCE: i64 = (RATE / 100) as i64;
/// At most this much audio (in frames) waits to be written; older data is dropped.
const MAX_PENDING: i64 = RATE as i64 * 10;

pub struct Mixer {
    /// Frame position of `buffer[0]`.
    base: i64,
    /// Interleaved stereo samples from `base` on.
    buffer: VecDeque<f32>,
    /// Where each source's next packet is expected.
    expected: Vec<Option<i64>>,
}

impl Mixer {
    pub fn new(sources: usize) -> Self {
        Self { base: 0, buffer: VecDeque::new(), expected: vec![None; sources] }
    }

    /// Adds `frames` (interleaved stereo) from `source`, starting at frame `at`.
    pub fn add(&mut self, source: usize, at: i64, frames: &[f32]) {
        let count = (frames.len() / CHANNELS) as i64;
        if count == 0 {
            return;
        }
        let start = match self.expected[source] {
            Some(expected) if (at - expected).abs() <= TOLERANCE => expected,
            _ => at,
        };
        self.expected[source] = Some(start + count);
        // Too old: already written.
        let skip = (self.base - start).max(0);
        if skip >= count {
            return;
        }
        let first = start + skip;
        let end = start + count;
        if end - self.base > MAX_PENDING {
            return;
        }
        let needed = ((end - self.base) as usize) * CHANNELS;
        if self.buffer.len() < needed {
            self.buffer.resize(needed, 0.0);
        }
        let offset = ((first - self.base) as usize) * CHANNELS;
        for (index, sample) in frames[(skip as usize) * CHANNELS..].iter().enumerate() {
            self.buffer[offset + index] += sample;
        }
    }

    /// Mixed stereo samples from the last call up to frame `until`, limited to [-1, 1];
    /// silence where no source played.
    pub fn take_until(&mut self, until: i64) -> Vec<f32> {
        if until <= self.base {
            return Vec::new();
        }
        let wanted = ((until - self.base) as usize) * CHANNELS;
        let mut out: Vec<f32> = Vec::with_capacity(wanted);
        let available = wanted.min(self.buffer.len());
        out.extend(self.buffer.drain(..available).map(|sample| sample.clamp(-1.0, 1.0)));
        out.resize(wanted, 0.0);
        self.base = until;
        out
    }

    /// Forgets where a source was, for example after it was switched off and on again.
    pub fn reset(&mut self, source: usize) {
        self.expected[source] = None;
    }
}

/// 16-bit samples for the AAC encoder.
pub fn to_pcm16(samples: &[f32]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(samples.len() * 2);
    for sample in samples {
        let value = (sample.clamp(-1.0, 1.0) * i16::MAX as f32).round() as i16;
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(frames: usize, value: f32) -> Vec<f32> {
        vec![value; frames * CHANNELS]
    }

    #[test]
    fn two_sources_are_summed_and_limited() {
        let mut mixer = Mixer::new(2);
        mixer.add(0, 0, &tone(4, 0.75));
        mixer.add(1, 2, &tone(4, 0.5));
        let out = mixer.take_until(6);
        assert_eq!(out.len(), 12);
        assert_eq!(&out[0..4], &[0.75; 4]);
        assert_eq!(&out[4..8], &[1.0; 4], "0.75 + 0.5 is limited to 1");
        assert_eq!(&out[8..12], &[0.5; 4]);
    }

    #[test]
    fn nothing_played_is_silence_and_late_audio_is_dropped() {
        let mut mixer = Mixer::new(1);
        assert_eq!(mixer.take_until(3), vec![0.0; 6], "system sound while nothing plays");
        mixer.add(0, 1, &tone(4, 0.25));
        let out = mixer.take_until(5);
        assert_eq!(out, vec![0.25; 4], "frames 1 and 2 came after frame 3 was written: only 3 and 4 are kept");
    }

    #[test]
    fn small_jitter_keeps_a_source_contiguous_and_a_real_gap_is_kept() {
        let mut mixer = Mixer::new(1);
        mixer.add(0, 0, &tone(1000, 0.1));
        // 5 ms early by its timestamp: placed right after the last packet instead.
        mixer.add(0, 760, &tone(1000, 0.2));
        let out = mixer.take_until(2000);
        assert_eq!(out[999 * 2], 0.1);
        assert_eq!(out[1000 * 2], 0.2, "no overlap and no gap");
        assert_eq!(out[1999 * 2], 0.2);
        // A 100 ms gap stays a gap.
        mixer.add(0, 2000 + 4800 + 1000, &tone(10, 0.3));
        let out = mixer.take_until(7810);
        assert_eq!(out[0], 0.0);
        assert_eq!(out[(5800 - 1) * 2], 0.0);
        assert_eq!(out[5800 * 2], 0.3);
    }

    #[test]
    fn samples_become_16_bit() {
        assert_eq!(to_pcm16(&[1.0, -1.0, 0.0, 2.0]), [0xff, 0x7f, 0x01, 0x80, 0, 0, 0xff, 0x7f]);
    }
}
