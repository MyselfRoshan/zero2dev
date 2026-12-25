#!/usr/bin/env node
// Writes internal/tray/zero2dev.ico (tray, Explorer, taskbar) from the SVGs in docs/brand.
// Small sizes use mark-small.svg: the nodes and facets of the full mark blur below 48 px.
// Larger ones use app-icon.svg, the mark on its navy square.
//
// The file is committed; rerun this after changing the artwork, then `node scripts/winres.mjs`.
// It needs Playwright, which is not a project dependency: point NODE_PATH at an install, as for e2e.
//
// Usage: node scripts/icons.mjs
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "internal", "tray", "zero2dev.ico");
const SIZES = [
  [16, "mark-small.svg"],
  [20, "mark-small.svg"],
  [24, "mark-small.svg"],
  [32, "mark-small.svg"],
  [48, "app-icon.svg"],
  [64, "app-icon.svg"],
  [256, "app-icon.svg"],
];

const browser = await chromium.launch();
const page = await browser.newPage();
const images = [];
for (const [size, file] of SIZES) {
  const src = "data:image/svg+xml;base64," + fs.readFileSync(path.join(ROOT, "docs", "brand", file)).toString("base64");
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0"><img src="${src}" style="display:block;width:${size}px;height:${size}px">`);
  await page.waitForFunction(() => document.images[0].complete);
  images.push({ size, png: await page.screenshot({ omitBackground: true }) });
}
await browser.close();

// ICONDIR, one 16 byte ICONDIRENTRY per image, then the PNGs
const head = Buffer.alloc(6 + 16 * images.length);
head.writeUInt16LE(1, 2); // an icon
head.writeUInt16LE(images.length, 4);
let offset = head.length;
images.forEach(({ size, png }, i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(size % 256, e); // 0 means 256
  head.writeUInt8(size % 256, e + 1);
  head.writeUInt16LE(1, e + 4); // planes
  head.writeUInt16LE(32, e + 6); // bits per pixel
  head.writeUInt32LE(png.length, e + 8);
  head.writeUInt32LE(offset, e + 12);
  offset += png.length;
});
fs.writeFileSync(OUT, Buffer.concat([head, ...images.map((i) => i.png)]));
console.log(`${path.relative(ROOT, OUT)}: ${images.map((i) => i.size).join(", ")} px`);
