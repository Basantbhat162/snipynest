// Synthetic showcase data for the README screenshots (`?demo=1` in tests/ui-harness.html).
// Everything here is made up and drawn on a canvas: no real clipboard content, no AI images.
import type { Clip } from "../src/types/clip";

function paint(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  return canvas.toDataURL("image/png");
}

function rounded(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string) {
  c.fillStyle = fill;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}

/** A web analytics dashboard, the kind of page people snip and mark up. */
const dashboard = paint(1600, 1000, (c) => {
  c.fillStyle = "#f4f6fb";
  c.fillRect(0, 0, 1600, 1000);
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, 1600, 72);
  c.fillStyle = "#1f2937";
  c.font = "600 28px Segoe UI";
  c.fillText("Northwind · Weekly report", 40, 46);
  rounded(c, 1360, 18, 200, 36, 18, "#e8efff");
  c.fillStyle = "#3056d3";
  c.font = "600 18px Segoe UI";
  c.fillText("Export report", 1402, 42);
  const cards: [string, string, string, string][] = [
    ["Visitors", "48,210", "+12.4%", "#16a34a"],
    ["Sign-ups", "3,904", "+8.1%", "#16a34a"],
    ["Revenue", "$92.4k", "+21.7%", "#16a34a"],
    ["Churn", "1.9%", "−0.4%", "#dc2626"],
  ];
  cards.forEach(([label, value, delta, colour], i) => {
    const x = 40 + i * 385;
    rounded(c, x, 104, 360, 150, 16, "#ffffff");
    c.fillStyle = "#6b7280";
    c.font = "20px Segoe UI";
    c.fillText(label, x + 28, 148);
    c.fillStyle = "#111827";
    c.font = "600 44px Segoe UI";
    c.fillText(value, x + 28, 206);
    c.fillStyle = colour;
    c.font = "600 20px Segoe UI";
    c.fillText(delta, x + 28, 238);
  });
  rounded(c, 40, 286, 980, 670, 16, "#ffffff");
  c.fillStyle = "#111827";
  c.font = "600 24px Segoe UI";
  c.fillText("Sign-ups by week", 72, 336);
  const bars = [38, 52, 47, 61, 58, 72, 69, 84, 79, 92, 88, 100];
  bars.forEach((v, i) => {
    const h = v * 4.6;
    const g = c.createLinearGradient(0, 900 - h, 0, 900);
    g.addColorStop(0, i === bars.length - 1 ? "#4f7cff" : "#8fb0ff");
    g.addColorStop(1, i === bars.length - 1 ? "#3056d3" : "#c7d7ff");
    c.fillStyle = g;
    c.beginPath();
    c.roundRect(84 + i * 76, 900 - h, 48, h, [8, 8, 0, 0]);
    c.fill();
  });
  c.strokeStyle = "#e5e7eb";
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(72, 902);
  c.lineTo(990, 902);
  c.stroke();
  rounded(c, 1052, 286, 508, 670, 16, "#ffffff");
  c.fillStyle = "#111827";
  c.font = "600 24px Segoe UI";
  c.fillText("Traffic sources", 1084, 336);
  const slices: [number, string, string][] = [[0.46, "#3056d3", "Search"], [0.27, "#22c3a6", "Direct"], [0.17, "#f59e0b", "Social"], [0.1, "#ef6aa6", "Email"]];
  let start = -Math.PI / 2;
  slices.forEach(([part, colour, label], i) => {
    c.strokeStyle = colour;
    c.lineWidth = 46;
    c.beginPath();
    c.arc(1306, 560, 150, start, start + part * Math.PI * 2 - 0.03);
    c.stroke();
    start += part * Math.PI * 2;
    rounded(c, 1100, 790 + i * 40, 16, 16, 4, colour);
    c.fillStyle = "#374151";
    c.font = "20px Segoe UI";
    c.fillText(`${label} · ${Math.round(part * 100)}%`, 1130, 805 + i * 40);
  });
  c.fillStyle = "#111827";
  c.font = "600 44px Segoe UI";
  c.textAlign = "center";
  c.fillText("48k", 1306, 576);
  c.textAlign = "start";
});

/** A flat landscape illustration: layered hills under a sunset. */
const landscape = paint(1600, 1000, (c) => {
  const sky = c.createLinearGradient(0, 0, 0, 700);
  sky.addColorStop(0, "#2b2d6e");
  sky.addColorStop(0.55, "#d9628c");
  sky.addColorStop(1, "#ffb36b");
  c.fillStyle = sky;
  c.fillRect(0, 0, 1600, 1000);
  c.fillStyle = "#fff1c9";
  c.beginPath();
  c.arc(1080, 560, 120, 0, Math.PI * 2);
  c.fill();
  const hills: [string, number, number][] = [["#9b4f7d", 600, 0.9], ["#6d3a6e", 690, 1.3], ["#43295a", 790, 1.7], ["#24183d", 890, 2.2]];
  hills.forEach(([colour, base, f]) => {
    c.fillStyle = colour;
    c.beginPath();
    c.moveTo(0, 1000);
    for (let x = 0; x <= 1600; x += 20) c.lineTo(x, base - Math.sin(x / (260 / f) + f) * 60 - Math.cos(x / 410) * 40);
    c.lineTo(1600, 1000);
    c.fill();
  });
});

/** A code editor window. */
const code = paint(1600, 1000, (c) => {
  c.fillStyle = "#1e1f29";
  c.fillRect(0, 0, 1600, 1000);
  c.fillStyle = "#16171f";
  c.fillRect(0, 0, 1600, 56);
  ["#ff5f57", "#febc2e", "#28c840"].forEach((colour, i) => rounded(c, 28 + i * 30, 20, 16, 16, 8, colour));
  c.fillStyle = "#a6accd";
  c.font = "20px Consolas";
  c.fillText("capture.ts", 140, 36);
  const lines: [string, string][][] = [
    [["#c792ea", "export async function "], ["#82aaff", "snip"], ["#a6accd", "(display: "], ["#ffcb6b", "Display"], ["#a6accd", ") {"]],
    [["#a6accd", "  const frame = "], ["#c792ea", "await "], ["#82aaff", "freeze"], ["#a6accd", "(display);"]],
    [["#a6accd", "  const area = "], ["#c792ea", "await "], ["#82aaff", "select"], ["#a6accd", "(frame, { loupe: "], ["#f78c6c", "true"], ["#a6accd", " });"]],
    [["#676e95", "  // Copy first, then save: paste works before the database is done."]],
    [["#c792ea", "  await "], ["#82aaff", "copyToClipboard"], ["#a6accd", "(area.png);"]],
    [["#c792ea", "  return "], ["#82aaff", "library"], ["#a6accd", "."], ["#82aaff", "save"], ["#a6accd", "(area, { source: "], ["#c3e88d", "\"Screen snip\""], ["#a6accd", " });"]],
    [["#a6accd", "}"]],
  ];
  lines.forEach((parts, row) => {
    c.fillStyle = "#4b5069";
    c.font = "24px Consolas";
    c.fillText(String(row + 1).padStart(2, " "), 32, 120 + row * 44);
    let x = 92;
    parts.forEach(([colour, text]) => {
      c.fillStyle = colour;
      c.fillText(text, x, 120 + row * 44);
      x += c.measureText(text).width;
    });
  });
});

/** A palette moodboard. */
const palette = paint(1600, 1000, (c) => {
  c.fillStyle = "#faf7f2";
  c.fillRect(0, 0, 1600, 1000);
  const swatches = ["#1d3557", "#457b9d", "#a8dadc", "#f1faee", "#e63946", "#ffb703", "#2a9d8f", "#264653"];
  swatches.forEach((colour, i) => {
    const x = 80 + (i % 4) * 370;
    const y = 90 + Math.floor(i / 4) * 440;
    rounded(c, x, y, 330, 300, 24, colour);
    c.fillStyle = "#3d3d3d";
    c.font = "600 30px Segoe UI";
    c.fillText(colour.toUpperCase(), x + 8, y + 350);
  });
});

const images: Record<string, string> = { "0": dashboard, "4": landscape, "9": code, "15": palette };

/** The image for a media URL path such as `thumb/4` or `full/0`. */
export function showcaseImage(path: string) {
  const id = path.split("/").pop() ?? "0";
  return images[id] ?? dashboard;
}

const minutes = (n: number) => new Date(Date.now() - n * 60000).toISOString();
const entries: [Clip["clip_type"], string | null, string, number][] = [
  ["image", null, "SnipyNest.exe", 1],
  ["text", "Let's move the design review to Thursday 3 pm. I'll share the updated mockups before then.", "Slack.exe", 4],
  ["link", "https://github.com/Basantbhat162/snipynest", "chrome.exe", 9],
  ["code", "pnpm install --frozen-lockfile && pnpm tauri build", "WindowsTerminal.exe", 14],
  ["image", null, "Figma.exe", 22],
  ["text", "#3056D3", "Figma.exe", 31],
  ["code", "const total = orders.reduce((sum, order) => sum + order.amount, 0);", "Code.exe", 40],
  ["text", "Hi Priya, thanks for the quick turnaround. The new onboarding flow tested really well with the team.", "OUTLOOK.EXE", 55],
  ["link", "https://developer.mozilla.org/docs/Web/API/Clipboard_API", "msedge.exe", 70],
  ["image", null, "Code.exe", 95],
  ["text", "Flight AI 504 · Gate 22 · Boarding 18:40", "WhatsApp.exe", 130],
  ["code", "{ \"theme\": \"system\", \"panel\": \"right\", \"keepOpen\": true }", "Code.exe", 180],
  ["link", "https://www.figma.com/community", "chrome.exe", 240],
  ["text", "Weekly report: sign-ups up 8.1%, churn down to 1.9%.", "WINWORD.EXE", 320],
  ["text", "Remember: back up the photo library before the trip.", "Notepad.exe", 400],
  ["image", null, "chrome.exe", 520],
  ["link", "https://tauri.app", "brave.exe", 700],
  ["text", "Q4 goals: ship 2.0, write the launch post, collect feedback from 30 users.", "Notion.exe", 900],
];

export const showcaseClips: Clip[] = entries.map(([clip_type, text, source_app, age], i) => ({
  id: String(i),
  hash: (i.toString(16) + "f".repeat(64)).slice(0, 64),
  clip_type,
  text_content: text ?? undefined,
  char_count: text?.length ?? 0,
  byte_size: clip_type === "image" ? 412000 + i * 1300 : (text?.length ?? 0) * 2,
  dimensions: clip_type === "image" ? "1600 × 1000" : undefined,
  source_app,
  source_title: undefined,
  created_at: minutes(age),
  is_pinned: i === 3 || i === 17,
  is_deleted: false,
  thumbnail: clip_type === "image" ? showcaseImage(String(i)) : undefined,
}));
