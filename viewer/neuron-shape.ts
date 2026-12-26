/**
 * How the neuron style's cells and axons are drawn, as SVG strings. Shapes are irregular but repeatable: the
 * same seed always gives the same cell, so a live update doesn't make the map wobble. Colors are classes,
 * defined in index.html. Pure, so it is unit-tested without a DOM.
 */

export interface Point {
  x: number;
  y: number;
}

/**
 * What a cell stands for: finished work or a settled part of the code, work under way, something waiting on
 * you or risky, a step still to come, or several cells folded into one.
 */
export type Look = "done" | "now" | "hot" | "next" | "group";

const TAU = Math.PI * 2;
const rad = (degrees: number) => (degrees * Math.PI) / 180;
const n1 = (value: number) => String(Math.round(value * 10) / 10);

/** A repeatable stream of numbers from 0 to 1, by seed (FNV-1a into mulberry32). */
export function random(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The membrane reaches this far past a cell's radius. */
const MEMBRANE = 1.2;
export const membraneRadius = (r: number, look: Look): number => (look === "next" ? r : r * MEMBRANE);

const BLOB_POINTS = 28;

/** A closed, uneven circle about the origin, drawn out toward each of `arms` (angles, in degrees). */
function blob(r: number, rnd: () => number, wobble: number, arms: readonly number[] = []): string {
  const phase = [rnd() * TAU, rnd() * TAU, rnd() * TAU];
  const at = (i: number): Point => {
    const a = (i / BLOB_POINTS) * TAU;
    let q = r * (1 + wobble * (0.6 * Math.sin(2 * a + (phase[0] ?? 0)) + 0.6 * Math.sin(3 * a + (phase[1] ?? 0)) + 0.35 * Math.sin(5 * a + (phase[2] ?? 0))));
    for (const arm of arms) {
      const d = angleBetween((a * 360) / TAU, arm);
      q += r * 0.3 * Math.exp(-((d / 12) ** 2));
    }
    return { x: q * Math.cos(a), y: q * Math.sin(a) };
  };
  return closed(Array.from({ length: BLOB_POINTS }, (_, i) => at(i)));
}

/** A smooth closed path through `points`. */
function closed(points: readonly Point[]): string {
  const n = points.length;
  const point = (i: number): Point => points[(i + n) % n] ?? { x: 0, y: 0 };
  let d = `M${n1(point(0).x)} ${n1(point(0).y)}`;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [point(i - 1), point(i), point(i + 1), point(i + 2)];
    d += `C${n1(p1.x + (p2.x - p0.x) / 6)} ${n1(p1.y + (p2.y - p0.y) / 6)} ${n1(p2.x - (p3.x - p1.x) / 6)} ${n1(p2.y - (p3.y - p1.y) / 6)} ${n1(p2.x)} ${n1(p2.y)}`;
  }
  return `${d}Z`;
}

/** A cell stretched to hold a question and its answer: `w` by `h`, about the origin. */
export function stretchedCellSvg(seed: string, w: number, h: number): string {
  const rnd = random(seed);
  const [a, b] = [w / 2, h / 2];
  const phase = rnd() * TAU;
  const points = Array.from({ length: 40 }, (_, i): Point => {
    const t = (i / 40) * TAU;
    // A superellipse: nearly a rectangle, so text fits its corners.
    const bow = (v: number) => Math.sign(v) * Math.abs(v) ** 0.36;
    const wobble = 1 + 0.018 * Math.sin(3 * t + phase);
    return { x: a * bow(Math.cos(t)) * wobble, y: b * bow(Math.sin(t)) * (1 + 0.03 * Math.sin(5 * t + phase)) };
  });
  const corners = [[-a + 22, -b + 12, 232], [a - 30, -b + 12, 306], [a - 14, b - 18, 38]] as const;
  const tree = corners.map(([x, y, angle]) => dendrite(x, y, rad(angle), 26, 13, 3, rnd)).join("");
  return `<g class="n-dendrites">${tree}</g><path class="n-membrane" d="${closed(points)}"/>`;
}

/** One tapering dendrite from (x, y), and the finer ones it splits into. */
function dendrite(x: number, y: number, angle: number, length: number, width: number, depth: number, rnd: () => number): string {
  const a = angle + (rnd() - 0.5) * 0.5;
  const x2 = x + length * Math.cos(a);
  const y2 = y + length * Math.sin(a);
  const bend = (rnd() - 0.5) * 0.36 * length;
  const mx = (x + x2) / 2 - Math.sin(a) * bend;
  const my = (y + y2) / 2 + Math.cos(a) * bend;
  const px = -Math.sin(angle);
  const py = Math.cos(angle);
  const tip = width * 0.55;
  const out = `<path d="M${n1(x + (px * width) / 2)} ${n1(y + (py * width) / 2)}Q${n1(mx + px * width * 0.36)} ${n1(my + py * width * 0.36)} ${n1(x2 + (px * tip) / 2)} ${n1(y2 + (py * tip) / 2)}L${n1(x2 - (px * tip) / 2)} ${n1(y2 - (py * tip) / 2)}Q${n1(mx - px * width * 0.36)} ${n1(my - py * width * 0.36)} ${n1(x - (px * width) / 2)} ${n1(y - (py * width) / 2)}Z"/><circle cx="${n1(x2)}" cy="${n1(y2)}" r="${n1(tip / 2)}"/>`;
  if (depth <= 1) return out;
  const forks = [-1, 1].map((side) => dendrite(x2, y2, a + side * (0.35 + rnd() * 0.25), length * (0.55 + rnd() * 0.2), tip, depth - 1, rnd));
  return out + forks.join("");
}

/** The angle between two directions, in degrees: 0 to 180. */
export function angleBetween(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Up to `count` of `candidates` that keep clear of the directions axons and labels take. */
export function freeAngles(candidates: readonly number[], taken: readonly number[], count: number, clearance = 34): number[] {
  return candidates.filter((c) => taken.every((t) => angleBetween(c, t) >= clearance)).slice(0, count);
}

export interface CellShape {
  seed: string;
  r: number;
  look: Look;
  /** Directions its dendrites grow in, and those its axons leave in, in degrees. */
  dendrites?: readonly number[];
  arms?: readonly number[];
}

const drawn = new Map<string, string>();
/** Shapes kept: a cell is redrawn on every live update, but its shape rarely changes. */
const MAX_DRAWN = 2000;

/** A cell about the origin: dendrites, membrane and nucleus. */
export function cellSvg({ seed, r, look, dendrites = [], arms = [] }: CellShape): string {
  const key = [seed, r, look, dendrites, arms.map(Math.round)].join("|");
  const known = drawn.get(key);
  if (known !== undefined) return known;
  if (drawn.size >= MAX_DRAWN) drawn.clear();
  const svg = drawCell({ seed, r, look, dendrites, arms });
  drawn.set(key, svg);
  return svg;
}

function drawCell({ seed, r, look, dendrites = [], arms = [] }: CellShape): string {
  const rnd = random(seed);
  const outer = membraneRadius(r, look);
  const branches = dendrites
    .map((degrees) => {
      const a = rad(degrees);
      const from = outer * 0.9;
      const [length, width, depth] = look === "next" ? [r * 0.42, 2.6, 2] : [Math.min(34, r * 0.72), Math.max(4.5, Math.min(17, r * 0.3)), 3];
      return dendrite(from * Math.cos(a), from * Math.sin(a), a, length, width, depth, rnd);
    })
    .join("");
  const tree = branches && `<g class="n-dendrites">${branches}</g>`;
  if (look === "next") return `${tree}<path class="n-outline" d="${blob(r, rnd, 0.05)}"/>`;
  const membrane = `<path class="n-membrane" d="${blob(outer, rnd, 0.04, [...arms, ...dendrites])}"/>`;
  if (look === "hot" && r < 50) return `${tree}${membrane}<circle class="n-core" r="${n1(r * 0.34)}"/>`;
  if (look === "hot") return `${tree}${membrane}`;
  if (look === "now") return `${tree}${membrane}<path class="n-core" d="${blob(r * 0.96, rnd, 0.04)}"/>`;
  if (look === "group") return `${tree}${membrane}<path class="n-body" d="${blob(r * 0.96, rnd, 0.04)}"/>`;
  return `${tree}${membrane}<path class="n-body" d="${blob(r * 0.86, rnd, 0.05)}"/><circle class="n-core" r="${n1(r * 0.42)}"/>`;
}

/** Where an axon starts or ends: a cell's middle, and how far its membrane reaches. */
export interface AxonEnd extends Point {
  reach: number;
}

export interface AxonShape {
  from: AxonEnd;
  to: AxonEnd;
  /** Points it passes on the way, for going around what's between its ends. */
  via?: readonly Point[];
  /** Dotted, for a step still to come. */
  pending?: boolean;
  /** Transmitter crosses the gap: something is happening here now. */
  live?: boolean;
  /** A bare line with one terminal, for joining an outline together. */
  plain?: boolean;
  /** Its thickness; 7 for the plan's own line, less for the rest. */
  width?: number;
}

/** The gap between an axon's terminals and the cell they reach. */
const GAP = 15;
const SAMPLES = 14;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** A smooth line through `points` (Catmull-Rom), as many short steps. */
function smooth(points: readonly Point[]): Point[] {
  const at = (i: number): Point => points[Math.max(0, Math.min(points.length - 1, i))] ?? { x: 0, y: 0 };
  const line: Point[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const curve = (a: number, b: number, c: number, d: number, t: number) =>
      0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3);
    for (let s = 0; s < SAMPLES; s++) line.push({ x: curve(p0.x, p1.x, p2.x, p3.x, s / SAMPLES), y: curve(p0.y, p1.y, p2.y, p3.y, s / SAMPLES) });
  }
  return [...line, at(points.length - 1)];
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The part of `line` that's more than `r1` from its start and more than `r2` from its end. */
function between(line: readonly Point[], r1: number, r2: number): Point[] {
  const [start, end] = [line[0], line.at(-1)];
  if (!start || !end) return [];
  const crossing = (a: Point, b: Point, center: Point, r: number): Point => {
    const [da, db] = [distance(a, center), distance(b, center)];
    const t = da === db ? 0 : (r - da) / (db - da);
    return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
  };
  const first = line.findIndex((p) => distance(p, start) > r1);
  let last = line.length - 1;
  while (last >= 0 && distance(line[last] ?? end, end) <= r2) last--;
  if (first < 1 || last < first - 1 || last >= line.length - 1) return [];
  const [before, after, beforeEnd, afterEnd] = [line[first - 1], line[first], line[last], line[last + 1]];
  if (!before || !after || !beforeEnd || !afterEnd) return [];
  return [crossing(before, after, start, r1), ...line.slice(first, last + 1), crossing(beforeEnd, afterEnd, end, r2)];
}

export interface Axon {
  svg: string;
  /** The transmitter, which goes over the cells rather than under them. */
  over: string;
  /** The middle of it, for a label, and the directions it leaves and arrives in, in degrees. */
  middle: Point;
  leaves: number;
  arrives: number;
}

const degrees = (from: Point, to: Point) => ((Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI + 360) % 360;

/** An axon from one cell to the edge of another, ending in terminals just short of it. Null if there's no room for one. */
export function axon({ from, to, via = [], pending = false, live = false, plain = false, width = 7 }: AxonShape): Axon | null {
  const line = smooth([from, ...via, to]);
  const far = Math.min(28, Math.max(8, (distance(from, to) - from.reach - to.reach - GAP) * 0.4));
  const stem = between(line, from.reach * 0.95, to.reach + GAP + far);
  const [start, end] = [stem[0], stem.at(-1)];
  const middle = stem[Math.floor(stem.length / 2)];
  if (!start || !end || !middle) return null;
  const d = `M${stem.map((p) => `${n1(p.x)} ${n1(p.y)}`).join("L")}`;
  const arrives = Math.atan2(end.y - to.y, end.x - to.x);
  // Terminals spread as far apart around a small cell as around a large one.
  const spread = Math.min(0.75, 30 / (to.reach + GAP));
  let svg = "";
  let over = "";
  const size = width * 0.95;
  const offsets = plain ? [0] : pending ? [-0.6, 0.6] : width < 5 ? [-0.6, 0.6] : [-1, 0, 1];
  if (pending) svg += `<path class="n-pending" stroke-width="${n1(width * 0.55)}" stroke-dasharray="0.1 ${n1(width * 1.5)}" d="${d}"/>`;
  else {
    svg += `<path class="n-axon" stroke-width="${n1(width * 0.6)}" d="${d}"/>`;
    if (!plain)
      // The sheath, in segments: round caps add their width to each one.
      svg += `<path class="n-axon n-sheath" stroke-width="${n1(width * 1.5)}" stroke-dasharray="${n1(width * 2.6)} ${n1(width * 2.1)}" stroke-dashoffset="${n1(-width * 1.8)}" d="M${stem.slice(0, Math.max(2, stem.length - 1)).map((p) => `${n1(p.x)} ${n1(p.y)}`).join("L")}"/>`;
  }
  offsets.forEach((offset, i) => {
    const a = arrives + offset * spread;
    const reach = to.reach + GAP;
    const [bx, by] = [to.x + reach * Math.cos(a), to.y + reach * Math.sin(a)];
    const mid = { x: end.x - Math.cos(arrives) * far * 0.5, y: end.y - Math.sin(arrives) * far * 0.5 };
    const cls = pending ? "n-pending" : "n-axon";
    svg += `<path class="${cls}" stroke-width="${n1(width * 0.55)}" d="M${n1(end.x)} ${n1(end.y)}Q${n1(mid.x)} ${n1(mid.y)} ${n1(bx)} ${n1(by)}"/><circle class="${pending ? "n-bud" : "n-bouton"}" cx="${n1(bx)}" cy="${n1(by)}" r="${n1(pending ? width * 0.65 : size)}"/>`;
    if (!live || pending) return;
    const [dx, dy] = [-Math.cos(a), -Math.sin(a)];
    for (const [ahead, aside] of [[size + 1, -3], [size + 2, 3], [size + 5, 0]] as const) {
      over += `<circle class="n-transmitter" style="--dx:${n1(dx * 7)}px;--dy:${n1(dy * 7)}px;animation-delay:${n1(i * 0.3 + ahead * 0.05)}s" cx="${n1(bx + dx * ahead - dy * aside)}" cy="${n1(by + dy * ahead + dx * aside)}" r="2.2"/>`;
    }
  });
  return { svg, over, middle, leaves: degrees(from, start), arrives: degrees(to, end) };
}
