import test from "node:test";
import assert from "node:assert/strict";
import { parse, summarize, formatTable } from "../scripts/perf-report.mjs";

const log = [
  "1000.000\tsnip\tstart\t",
  "1010.000\tsnip\tprepared\t",
  "1060.000\tsnip\tcaptured\tpx=1920x1080",
  "1005.000\tquick\tstart\t",
  "1025.000\tquick\tshown\t",
  "2000.000\tsnip\tstart\t",
  "2030.000\tsnip\tprepared\t",
  "2100.000\tsnip\tcaptured\tpx=3840x2160",
  "garbage line",
  "1500.000\tdrag\tstaged\t",
].join("\n");

test("parse ignores malformed lines", () => {
  assert.equal(parse(log).length, 9);
});

test("steps are offsets from each run's start, ordered by median", () => {
  const rows = summarize(log);
  const snip = rows.filter((row) => row.flow === "snip");
  assert.deepEqual(snip.map((row) => row.step), ["prepared", "captured"]);
  assert.equal(snip[0].runs, 2);
  assert.equal(snip[0].median, 10);
  assert.equal(snip[0].p95, 30);
  assert.equal(snip[1].median, 60);
  assert.equal(snip[1].p95, 100);
  assert.equal(snip[1].detail, "px=3840x2160");
  // A step logged before any start of its flow has no run to belong to.
  assert.equal(rows.some((row) => row.flow === "drag"), false);
  assert.equal(rows.find((row) => row.flow === "quick").median, 20);
});

test("only the first occurrence of a step counts within a run", () => {
  const rows = summarize("0\tquick\tstart\t\n5\tquick\tshown\t\n50\tquick\tshown\t");
  assert.equal(rows[0].median, 5);
});

test("formatTable renders a markdown table", () => {
  const table = formatTable(summarize(log));
  assert.match(table, /^\| Flow \| Step \|/);
  assert.match(table, /\| snip \| captured \| 2 \| 60\.0 \| 100\.0 \| px=3840x2160 \|/);
});
