/**
 * Small cartoon faces generated from a nickname. The same name always gives
 * the same face, so a player keeps their look after reconnecting, and no
 * images need to be stored or uploaded. Built with DOM APIs, never innerHTML.
 */

const SVG_NS = "http://www.w3.org/2000/svg";
const INK = "#1f1645";
const COLORS = ["#ff8a3d", "#ffc93c", "#2ec27e", "#3ab0ff", "#ff5d8f", "#a78bfa", "#34d1bf", "#f87171"];

type Shape = { tag: "circle" | "path" | "ellipse"; attrs: Record<string, string | number> };

const EYES: Shape[][] = [
  // dots
  [
    { tag: "circle", attrs: { cx: 14.5, cy: 17, r: 2.4, fill: INK } },
    { tag: "circle", attrs: { cx: 25.5, cy: 17, r: 2.4, fill: INK } },
  ],
  // happy
  [
    { tag: "path", attrs: { d: "M11.5 18.5q3-4 6 0", fill: "none", stroke: INK, "stroke-width": 2.2, "stroke-linecap": "round" } },
    { tag: "path", attrs: { d: "M22.5 18.5q3-4 6 0", fill: "none", stroke: INK, "stroke-width": 2.2, "stroke-linecap": "round" } },
  ],
  // wink
  [
    { tag: "circle", attrs: { cx: 14.5, cy: 17, r: 2.4, fill: INK } },
    { tag: "path", attrs: { d: "M22.5 17.5h6", fill: "none", stroke: INK, "stroke-width": 2.2, "stroke-linecap": "round" } },
  ],
  // big eyes
  [
    { tag: "circle", attrs: { cx: 14.5, cy: 16.5, r: 4, fill: "#fff", stroke: INK, "stroke-width": 1.6 } },
    { tag: "circle", attrs: { cx: 15.2, cy: 17, r: 1.8, fill: INK } },
    { tag: "circle", attrs: { cx: 25.5, cy: 16.5, r: 4, fill: "#fff", stroke: INK, "stroke-width": 1.6 } },
    { tag: "circle", attrs: { cx: 26.2, cy: 17, r: 1.8, fill: INK } },
  ],
];

const MOUTHS: Shape[] = [
  { tag: "path", attrs: { d: "M13.5 24.5q6.5 6.5 13 0", fill: "none", stroke: INK, "stroke-width": 2.2, "stroke-linecap": "round" } },
  { tag: "ellipse", attrs: { cx: 20, cy: 26, rx: 3.6, ry: 3, fill: INK } },
  { tag: "path", attrs: { d: "M13.5 23.5h13q-6.5 8-13 0z", fill: INK, stroke: INK, "stroke-width": 1.4, "stroke-linejoin": "round" } },
  { tag: "path", attrs: { d: "M16 26q4 2.5 8 0", fill: "none", stroke: INK, "stroke-width": 2.2, "stroke-linecap": "round" } },
];

/** FNV-1a: a small, fast string hash. Only needs to spread names evenly, not be secure. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function shape({ tag, attrs }: Shape): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

export function createAvatar(nickname: string, className = "avatar"): SVGSVGElement {
  const h = hash(nickname.trim().toLowerCase());
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 40 40");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");

  svg.append(shape({ tag: "circle", attrs: { cx: 20, cy: 20, r: 17.5, fill: COLORS[h % COLORS.length]!, stroke: INK, "stroke-width": 2.5 } }));
  for (const part of EYES[(h >>> 3) % EYES.length]!) svg.append(shape(part));
  svg.append(shape(MOUTHS[(h >>> 6) % MOUTHS.length]!));
  if ((h >>> 9) % 2 === 0) {
    svg.append(shape({ tag: "circle", attrs: { cx: 10.5, cy: 23, r: 2.6, fill: "#ff6b9a", opacity: 0.45 } }));
    svg.append(shape({ tag: "circle", attrs: { cx: 29.5, cy: 23, r: 2.6, fill: "#ff6b9a", opacity: 0.45 } }));
  }
  return svg;
}
