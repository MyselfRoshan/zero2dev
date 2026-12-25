// Written by scripts/brand.mjs: change the shapes there, not here.
// The mark of docs/brand/mark.svg as data, so that the dashboard can paint it with the accent's colours.

export const MARK: {
  viewBox: string;
  /** [id, x1, y1, x2, y2, first colour, second colour] */
  gradients: [string, number, number, number, number, string, string][];
  /** Painted in this order. `fill` is a gradient id above, or a colour. */
  faces: { fill: string; d: string }[];
} = {
  viewBox: "53 70 1146 1010",
  gradients: [
    [
      "tu",
      263,
      0,
      996,
      0,
      "color-mix(in srgb, var(--logo-from) 100%, var(--logo-to))",
      "color-mix(in srgb, var(--logo-from) 85%, black)",
    ],
    [
      "tl",
      165,
      0,
      905,
      0,
      "color-mix(in srgb, var(--logo-from) 25%, var(--logo-to))",
      "color-mix(in srgb, var(--logo-from) 100%, var(--logo-to))",
    ],
    [
      "rl",
      990,
      90,
      540,
      800,
      "color-mix(in srgb, var(--logo-from) 0%, var(--logo-to))",
      "color-mix(in srgb, var(--logo-from) 10%, var(--logo-to))",
    ],
    [
      "rr",
      1070,
      240,
      720,
      790,
      "color-mix(in srgb, var(--logo-from) 70%, var(--logo-to))",
      "color-mix(in srgb, var(--logo-from) 50%, var(--logo-to))",
    ],
    [
      "ll",
      540,
      364,
      190,
      895,
      "color-mix(in srgb, var(--logo-from) 20%, var(--logo-to))",
      "color-mix(in srgb, var(--logo-from) 100%, var(--logo-to))",
    ],
    [
      "lr",
      690,
      350,
      260,
      1030,
      "color-mix(in srgb, var(--logo-from) 100%, var(--logo-to))",
      "color-mix(in srgb, var(--logo-from) 100%, var(--logo-to))",
    ],
    [
      "bu",
      260,
      0,
      970,
      0,
      "color-mix(in srgb, var(--logo-from) 90%, var(--logo-to))",
      "color-mix(in srgb, var(--logo-from) 12%, var(--logo-to))",
    ],
    [
      "bl",
      260,
      0,
      960,
      0,
      "color-mix(in srgb, var(--logo-from) 100%, var(--logo-to))",
      "color-mix(in srgb, var(--logo-from) 0%, var(--logo-to))",
    ],
  ],
  faces: [
    {
      fill: "tl",
      d: "M315 70L996 70L1099.8 259L763.3 788L522.2 815L875.8 259L309.6 259L283 210.5L150 210.5L150 164.5L263.1 164.5Z",
    },
    {
      fill: "tu",
      d: "M315 70L996 70L920 164.5L263.1 164.5Z",
    },
    {
      fill: "color-mix(in srgb, var(--logo-from) 65%, black)",
      d: "M996 70L955.8 259L807 259Z",
    },
    {
      fill: "rl",
      d: "M996 70L1099.8 259L763.3 788L522.2 815Z",
    },
    {
      fill: "rr",
      d: "M1047.9 164.5L1099.8 259L763.3 788L642.8 801.5Z",
    },
    {
      fill: "bu",
      d: "M937 1080L256 1080L152.2 891L488.7 362L729.8 335L376.2 891L942.4 891L969 939.5L1102 939.5L1102 985.5L988.9 985.5Z",
    },
    {
      fill: "bl",
      d: "M937 1080L256 1080L332 985.5L988.9 985.5Z",
    },
    {
      fill: "color-mix(in srgb, var(--logo-from) 65%, black)",
      d: "M256 1080L296.2 891L445 891Z",
    },
    {
      fill: "lr",
      d: "M256 1080L152.2 891L488.7 362L729.8 335Z",
    },
    {
      fill: "ll",
      d: "M204.1 985.5L152.2 891L488.7 362L609.2 348.5Z",
    },
    {
      fill: "color-mix(in srgb, var(--logo-from) 60%, var(--logo-to))",
      d: "M53 187.5a63 63 0 1 1 126 0a63 63 0 1 1 -126 0ZM90 187.5a26 26 0 1 0 52 0a26 26 0 1 0 -52 0Z",
    },
    {
      fill: "color-mix(in srgb, var(--logo-from) 0%, var(--logo-to))",
      d: "M1073 962.5a63 63 0 1 1 126 0a63 63 0 1 1 -126 0ZM1110 962.5a26 26 0 1 0 52 0a26 26 0 1 0 -52 0Z",
    },
  ],
};

/** The small cut as a data URL, for the browser tab: a tab icon cannot read the page's CSS variables. */
export function tabIcon(from: string, to: string): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
    `<path d="M6 2L27 2L31 9L23.2 21L15.2 21L23 9L2 9Z" fill="${to}"/>` +
    `<path d="M26 30L5 30L1 23L8.8 11L16.8 11L9 23L30 23Z" fill="${from}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
