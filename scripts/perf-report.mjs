#!/usr/bin/env node
// Summarises a SNIPYNEST_PERF_LOG file (see src-tauri/src/perf.rs).
// Usage: node scripts/perf-report.mjs <log file>
// Each flow run begins at its "start" step; every later step of that flow is reported
// as milliseconds after that start, as median and 95th percentile across runs.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function parse(text) {
  return text.split(/\r?\n/).flatMap((line) => {
    const [at, flow, step, detail = ""] = line.split("\t");
    const time = Number(at);
    return flow && step && Number.isFinite(time) ? [{ at: time, flow, step, detail }] : [];
  });
}

function percentile(sorted, fraction) {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))];
}

export function summarize(text) {
  const events = parse(text).sort((a, b) => a.at - b.at);
  const runs = new Map();
  const current = new Map();
  for (const event of events) {
    if (event.step === "start") {
      const run = { start: event.at, steps: new Map() };
      current.set(event.flow, run);
      if (!runs.has(event.flow)) runs.set(event.flow, []);
      runs.get(event.flow).push(run);
      continue;
    }
    const run = current.get(event.flow);
    if (run && !run.steps.has(event.step)) run.steps.set(event.step, { offset: event.at - run.start, detail: event.detail });
  }
  const rows = [];
  for (const [flow, flowRuns] of runs) {
    const steps = new Map();
    for (const run of flowRuns) {
      for (const [step, value] of run.steps) {
        if (!steps.has(step)) steps.set(step, { offsets: [], detail: "" });
        steps.get(step).offsets.push(value.offset);
        steps.get(step).detail = value.detail;
      }
    }
    const flowRows = [...steps].map(([step, { offsets, detail }]) => {
      const sorted = [...offsets].sort((a, b) => a - b);
      return { flow, step, runs: sorted.length, median: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), detail };
    });
    rows.push(...flowRows.sort((a, b) => a.median - b.median));
  }
  return rows;
}

export function formatTable(rows) {
  const lines = ["| Flow | Step | Runs | Median ms | p95 ms | Last detail |", "|---|---|---:|---:|---:|---|"];
  for (const row of rows) {
    lines.push(`| ${row.flow} | ${row.step} | ${row.runs} | ${row.median.toFixed(1)} | ${row.p95.toFixed(1)} | ${row.detail} |`);
  }
  return lines.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: node scripts/perf-report.mjs <SNIPYNEST_PERF_LOG file>");
    process.exit(2);
  }
  console.log(formatTable(summarize(readFileSync(file, "utf8"))));
}
