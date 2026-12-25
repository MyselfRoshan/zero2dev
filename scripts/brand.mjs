#!/usr/bin/env node
// Draws the logo from a few measurements and writes every file of it:
//   docs/brand/     mark, mark-mono, mark-small, app-icon and the three lockups
//   web/public/     favicon.svg (the small cut)
//   web/src/lib/    mark.ts (the same shapes, painted with the accent's colours)
// The wordmark's outlines are read from web/src/lib/wordmark.ts.
//
// Usage: node scripts/brand.mjs      then: cd web && vp check --fix   (formats mark.ts)
//        node scripts/icons.mjs && node scripts/winres.mjs            (the Windows icon)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = (...p) => path.join(ROOT, ...p);

// ---- construction ----
// The mark is two ribbons. The second is the first turned half a turn about CENTER, so only one is described.
const CENTER = [626, 575];
const TOP = 70;
const BAR = 189; // height of a bar, and the width of a diagonal measured across it
const SLOPE = 0.636; // of the diagonals: across per down
const APEX = [996, TOP]; // where the top bar turns into the diagonal
const BAR_LEFT = 315;
const NODE = { x: 116, y: TOP + (BAR * 5) / 8 - 0.625, outer: 63, inner: 26 };
// the line starts inside the node's ring: right of its hole (x 142), left of its outer edge
const LINE = { from: 150, top: TOP + BAR / 2, bottom: 210.5, notch: 283 };
const CUT = { left: 815, right: 788 }; // where the diagonal ends

const round = (n) => Math.round(n * 10) / 10;
const turn = ([x, y]) => [2 * CENTER[0] - x, 2 * CENTER[1] - y];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const poly = (points) => "M" + points.map((p) => p.map(round).join(" ")).join("L") + "Z";

const bottom = TOP + BAR;
const middle = TOP + BAR / 2;
const inner = [APEX[0] - SLOPE * BAR, bottom]; // the diagonal's left edge meets the bar's lower edge
const corner = [inner[0] + BAR * Math.hypot(1, SLOPE), bottom]; // the outer corner on the right
const slant = (corner[0] - APEX[0]) / BAR; // the ends of the bar are parallel to the corner
const fold = [APEX[0] - BAR, bottom]; // 45 degrees from the apex
const barTop = [BAR_LEFT, TOP];
const barEnd = [BAR_LEFT - slant * (BAR / 2), middle];
const notch = [
  [LINE.notch + slant * (bottom - LINE.bottom), bottom],
  [LINE.notch, LINE.bottom],
  [LINE.from, LINE.bottom],
  [LINE.from, LINE.top],
];
const cutLeft = [APEX[0] - SLOPE * (CUT.left - TOP), CUT.left];
const cutRight = [corner[0] - SLOPE * (CUT.right - bottom), CUT.right];
const half = lerp(APEX, corner, 0.5); // the crease along the middle of the diagonal
const dx = cutRight[0] - cutLeft[0];
const dy = cutRight[1] - cutLeft[1];
const at = (half[0] - SLOPE * (cutLeft[1] - half[1]) - cutLeft[0]) / (dx + SLOPE * dy);
const creaseEnd = lerp(cutLeft, cutRight, at);

/** One ribbon's outline. */
const outline = [barTop, APEX, corner, cutRight, cutLeft, inner, ...notch, barEnd];
/** Its faces, in painting order. The first is the whole ribbon and every other one lies on top of it, so that
 *  no background can show along an edge that two faces share. */
const faces = {
  lower: outline,
  upper: [barTop, APEX, [APEX[0] - 76, middle], barEnd],
  fold: [APEX, [inner[0] + 80, bottom], fold],
  near: [APEX, corner, cutRight, cutLeft],
  far: [half, corner, cutRight, creaseEnd],
};

const ringPath = ([cx, cy]) => {
  const circle = (r, sweep) =>
    `M${round(cx - r)} ${round(cy)}a${r} ${r} 0 1 ${sweep} ${2 * r} 0a${r} ${r} 0 1 ${sweep} ${-2 * r} 0Z`;
  return circle(NODE.outer, 1) + circle(NODE.inner, 0); // wound against each other: the middle stays open
};

// ---- colours ----
// Each paint has the sheet's colours for the files, and the share of --logo-from for the dashboard.
const NAVY = "#101828";
const BLUE = "#3678F6";
const TEAL = "#35D5D0";
const paints = {
  // id: [x1, y1, x2, y2, hex, hex, share, share]
  tu: [263, 0, 996, 0, "#2A7EF9", "#2067F4", 100, "shade85"],
  tl: [165, 0, 905, 0, "#0CBDE6", "#216EF6", 25, 100],
  rl: [990, 90, 540, 800, "#12DED2", "#10CBD6", 0, 10],
  rr: [1070, 240, 720, 790, "#1A97EE", "#1CACE4", 70, 50],
  ll: [540, 364, 190, 895, "#14C2DD", "#1E74FB", 20, 100],
  lr: [690, 350, 260, 1030, "#2279F7", "#2A7BF8", 100, 100],
  bu: [260, 0, 970, 0, "#1D86F2", "#17C8D7", 90, 12],
  bl: [260, 0, 960, 0, "#1F6BF5", "#15DFD4", 100, 0],
};
const FOLD = { hex: "#0F4FB4", share: "shade65" };
const nodeTop = [NODE.x, NODE.y];

/** Every shape of the coloured mark: a path and either a gradient id or a flat colour. */
const shapes = [
  { d: poly(faces.lower), paint: "tl" },
  { d: poly(faces.upper), paint: "tu" },
  { d: poly(faces.fold), flat: FOLD },
  { d: poly(faces.near), paint: "rl" },
  { d: poly(faces.far), paint: "rr" },
  { d: poly(faces.lower.map(turn)), paint: "bu" },
  { d: poly(faces.upper.map(turn)), paint: "bl" },
  { d: poly(faces.fold.map(turn)), flat: FOLD },
  { d: poly(faces.near.map(turn)), paint: "lr" },
  { d: poly(faces.far.map(turn)), paint: "ll" },
  { d: ringPath(nodeTop), flat: { hex: "#1F9AE8", share: 60 } },
  { d: ringPath(turn(nodeTop)), flat: { hex: "#17D3CE", share: 0 } },
];

const left = NODE.x - NODE.outer;
const MARK = { x: left, y: TOP, w: 2 * (CENTER[0] - left), h: 2 * (CENTER[1] - TOP) };
const markBox = `${MARK.x} ${MARK.y} ${MARK.w} ${MARK.h}`;

// ---- the SVG files ----
const defs =
  "<defs>" +
  Object.entries(paints)
    .map(
      ([id, [x1, y1, x2, y2, a, b]]) =>
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`,
    )
    .join("") +
  "</defs>";
const colour = defs + shapes.map((s) => `<path d="${s.d}" fill="${s.paint ? `url(#${s.paint})` : s.flat.hex}"/>`).join("");
const mono = (fill) =>
  [poly(outline) + poly(outline.map(turn)), ringPath(nodeTop), ringPath(turn(nodeTop))]
    .map((d) => `<path d="${d}" fill="${fill}"/>`)
    .join("");

// 16-32 px: no nodes and no faces, two flat ribbons on a 32 unit grid with a gap of at least 1 px at 16
const small = [
  [[6, 2], [27, 2], [31, 9], [23.2, 21], [15.2, 21], [23, 9], [2, 9]],
];
small.push(small[0].map(([x, y]) => [32 - x, 32 - y]));
const [smallTo, smallFrom] = small.map(poly);

const title = "<title>Zero2Dev</title>";
const svg = (viewBox, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${title}${body}</svg>\n`;
const write = (to, text) => fs.writeFileSync(file(...to.split("/")), text);

fs.mkdirSync(file("docs", "brand"), { recursive: true });
write("docs/brand/mark.svg", svg(markBox, colour));
write("docs/brand/mark-mono.svg", svg(markBox, mono("currentColor")));
const smallSvg = svg("0 0 32 32", `<path d="${smallTo}" fill="${TEAL}"/><path d="${smallFrom}" fill="${BLUE}"/>`);
write("docs/brand/mark-small.svg", smallSvg);
write("web/public/favicon.svg", smallSvg);

const scale = 340 / MARK.w;
const place = `translate(${round(256 - CENTER[0] * scale)} ${round(256 - CENTER[1] * scale)}) scale(${scale.toFixed(5)})`;
write(
  "docs/brand/app-icon.svg",
  svg(
    "0 0 512 512",
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#1B2D52"/><stop offset="1" stop-color="#08102A"/></linearGradient></defs>` +
      `<rect width="512" height="512" rx="112" fill="url(#bg)"/><g transform="${place}">${colour}</g>`,
  ),
);

const source = fs.readFileSync(file("web", "src", "lib", "wordmark.ts"), "utf8");
const part = (name) => source.match(new RegExp(`\\b${name}:\\s*"([^"]+)"`))[1];
const [wordX, , wordWidth] = part("viewBox").split(" ").map(Number);
const lockBox = `${MARK.x} ${MARK.y} ${wordX + wordWidth - MARK.x} ${MARK.h}`;
const words = (ink, two) =>
  `<path d="${part("zero")}${part("dev")}" fill="${ink}"/><path d="${part("two")}" fill="${two}"/>`;
write("docs/brand/lockup-dark.svg", svg(lockBox, colour + words("#FFFFFF", "#00E0B8")));
write("docs/brand/lockup-light.svg", svg(lockBox, colour + words(NAVY, BLUE)));
write("docs/brand/lockup-mono.svg", svg(lockBox, mono("currentColor") + words("currentColor", "currentColor")));

// ---- the dashboard's copy ----
const share = (s) =>
  String(s).startsWith("shade")
    ? `color-mix(in srgb, var(--logo-from) ${String(s).slice(5)}%, black)`
    : `color-mix(in srgb, var(--logo-from) ${s}%, var(--logo-to))`;
const data = {
  viewBox: markBox,
  gradients: Object.entries(paints).map(([id, [x1, y1, x2, y2, , , a, b]]) => [id, x1, y1, x2, y2, share(a), share(b)]),
  faces: shapes.map((s) => ({ fill: s.paint ?? share(s.flat.share), d: s.d })),
};
write(
  "web/src/lib/mark.ts",
  `// Written by scripts/brand.mjs: change the shapes there, not here.
// The mark of docs/brand/mark.svg as data, so that the dashboard can paint it with the accent's colours.

export const MARK: {
  viewBox: string;
  /** [id, x1, y1, x2, y2, first colour, second colour] */
  gradients: [string, number, number, number, number, string, string][];
  /** Painted in this order. \`fill\` is a gradient id above, or a colour. */
  faces: { fill: string; d: string }[];
} = ${JSON.stringify(data, null, 2)};

/** The small cut as a data URL, for the browser tab: a tab icon cannot read the page's CSS variables. */
export function tabIcon(from: string, to: string): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
    \`<path d="${smallTo}" fill="\${to}"/>\` +
    \`<path d="${smallFrom}" fill="\${from}"/></svg>\`;
  return \`data:image/svg+xml,\${encodeURIComponent(svg)}\`;
}
`,
);
console.log(`mark ${markBox}; nodes at ${nodeTop.map(round)} and ${turn(nodeTop).map(round)}`);
