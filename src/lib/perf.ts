import { invoke } from "@tauri-apps/api/core";

let enabled: Promise<boolean> | null = null;

/** Frontend half of the opt-in latency log (see src-tauri/src/perf.rs). Never throws. */
export function perfMark(flow: string, step: string, detail?: string) {
  const at = performance.timeOrigin + performance.now();
  enabled ??= invoke<boolean>("perf_enabled").catch(() => false);
  void enabled.then((on) => {
    if (on) void invoke("perf_mark", { flow, step, at, detail: detail ?? null }).catch(() => {});
  });
}
