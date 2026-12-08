//! Opt-in latency marks for user-visible flows (Screen snip, drag, Quick Clipboard, history).
//!
//! Recording starts only when the `SNIPYNEST_PERF_LOG` environment variable names a file
//! before launch. Each line is `<epoch ms>\t<flow>\t<step>\t<detail>`; the frontend reports
//! its own wall-clock stamps through [`perf_mark`], so both sides share one timeline.
//! `node scripts/perf-report.mjs <file>` summarises the log. Lines hold only flow names,
//! step names and sizes, never clipboard content or paths.
use parking_lot::Mutex;
use std::io::Write;
use std::sync::OnceLock;

static SINK: OnceLock<Option<Mutex<std::fs::File>>> = OnceLock::new();

fn sink() -> Option<&'static Mutex<std::fs::File>> {
    SINK.get_or_init(|| {
        let path = std::env::var_os("SNIPYNEST_PERF_LOG").filter(|path| !path.is_empty())?;
        std::fs::OpenOptions::new().create(true).append(true).open(path).ok().map(Mutex::new)
    })
    .as_ref()
}

pub fn enabled() -> bool {
    sink().is_some()
}

pub fn now_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// Records a step of `flow` now. Free when recording is off.
pub fn mark(flow: &str, step: &str) {
    if enabled() {
        record(now_ms(), flow, step, "");
    }
}

/// Records a step with a detail such as `bytes=123`; `detail` runs only when recording is on.
pub fn mark_with(flow: &str, step: &str, detail: impl FnOnce() -> String) {
    if enabled() {
        record(now_ms(), flow, step, &detail());
    }
}

fn record(at: f64, flow: &str, step: &str, detail: &str) {
    if let Some(sink) = sink() {
        let _ = sink.lock().write_all(format_line(at, flow, step, detail).as_bytes());
    }
}

fn clean(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || "-_.:=,".contains(*c))
        .take(64)
        .collect()
}

pub fn format_line(at: f64, flow: &str, step: &str, detail: &str) -> String {
    format!("{at:.3}\t{}\t{}\t{}\n", clean(flow), clean(step), clean(detail))
}

#[tauri::command]
pub fn perf_enabled() -> bool {
    enabled()
}

/// Frontend half of a flow. `at` is `performance.timeOrigin + performance.now()`.
#[tauri::command]
pub fn perf_mark(flow: String, step: String, at: f64, detail: Option<String>) {
    if enabled() && at.is_finite() && at > 0.0 {
        record(at, &flow, &step, detail.as_deref().unwrap_or(""));
    }
}

#[cfg(test)]
mod tests {
    use super::format_line;

    #[test]
    fn lines_are_tab_separated_and_strip_unsafe_characters() {
        assert_eq!(
            format_line(1700000000123.4567, "snip", "captured", "px=1920x1080"),
            "1700000000123.457\tsnip\tcaptured\tpx=1920x1080\n"
        );
        // Tabs, newlines, paths and spaces from a WebView cannot forge extra fields or lines.
        assert_eq!(
            format_line(1.0, "snip\tfake", "a\nb", "C:\\data\\x y"),
            "1.000\tsnipfake\tab\tC:dataxy\n"
        );
        assert_eq!(format_line(1.0, &"a".repeat(100), "s", "").split('\t').nth(1).unwrap().len(), 64);
    }
}
