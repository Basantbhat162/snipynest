import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// WCAG 2 contrast ratio, the same formula as src/lib/appearance.ts.
function luminance(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [value >> 16, (value >> 8) & 255, value & 255].map(channel => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Reads the colour tokens of one theme block, so this test follows tokens.css as it changes.
function tokens(file, selector) {
  const css = readFileSync(new URL(file, import.meta.url), "utf8");
  const start = css.indexOf(selector + " {");
  assert.ok(start >= 0, `${selector} in ${file}`);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\b/gi)].map(match => [match[1], match[2]]));
}

const themes = {
  "desktop light": tokens("../src/styles/tokens.css", ":root"),
  "desktop dark": { ...tokens("../src/styles/tokens.css", ":root"), ...tokens("../src/styles/tokens.css", ':root[data-theme="dark"]') },
  "Companion light": tokens("../extension/popup.css", ":root"),
  "Companion dark": { ...tokens("../extension/popup.css", ":root"), ...tokens("../extension/popup.css", ':root[data-theme="dark"]') },
};

// Text pairs need 4.5:1 (WCAG AA body text).
const pairs = [
  ["text", "surface"], ["text", "panel"], ["text", "raised"],
  ["muted", "surface"], ["muted", "panel"], ["muted", "raised"],
  ["accent", "panel"], ["accent", "surface"], ["accent", "accent-surface"],
  ["on-accent", "accent"], ["danger", "panel"], ["danger", "danger-surface"],
  ["success", "panel"], ["warning", "panel"],
];

for (const [name, values] of Object.entries(themes)) {
  test(`${name} text colours reach 4.5:1`, () => {
    let checked = 0;
    for (const [foreground, background] of pairs) {
      if (!values[foreground] || !values[background]) continue;
      checked++;
      const ratio = contrast(values[foreground], values[background]);
      assert.ok(ratio >= 4.5, `${foreground} on ${background}: ${ratio.toFixed(2)}:1`);
    }
    assert.ok(checked >= 12, `only ${checked} pairs were found`);
  });
}

test("the desktop and Companion share the same neutrals and accent", () => {
  for (const theme of ["light", "dark"]) {
    const desktop = themes[`desktop ${theme}`], companion = themes[`Companion ${theme}`];
    for (const key of ["surface", "panel", "text", "muted", "border", "accent", "accent-surface", "on-accent"])
      assert.equal(companion[key], desktop[key], `${theme} --${key}`);
  }
});
