/**
 * Where the neuron style puts everything. The plan's steps run left to right, each one's sub-steps in an
 * outline under it, and the parts of the code go below, near the steps that work on them. Finished steps and
 * quiet parts of a long session are folded into one cell. Pure (the caller measures text), so it is
 * unit-tested without a DOM.
 */

import { isConcept, isModelBranch, isTask, type TaskStatus } from "../src/model/kinds.js";
import type { MindmapDocument, MindmapLink, MindmapNode, NodeId } from "../src/model/schema.js";
import type { Box } from "./camera.js";
import { ROOT, drawnChildren, isHldBranchNode, latestActiveTask, nodesInView, subtree, type ViewMode } from "./layout.js";
import { membraneRadius, type Look, type Point } from "./neuron-shape.js";

export interface Cell {
  id: NodeId;
  node: MindmapNode;
  /** The middle of its nucleus. */
  x: number;
  y: number;
  r: number;
  look: Look;
  /** Where its name goes: under it, beside it, or inside it. */
  label: "below" | "beside" | "inside";
  lines: string[];
  /** The line under its name, and, on a blocked step, what it's waiting on. */
  detail: string;
  notes: string[];
  /** The cell and its name. */
  box: Box;
  /** The x of the free space right of its column, where a line can go down past what's under it. */
  gutter: number;
  depth: number;
}

/** A run of steps drawn as one cell until it's opened. */
export interface FoldedRun {
  id: string;
  kind: "done" | "later";
  count: number;
  x: number;
  y: number;
  r: number;
  box: Box;
  members: NodeId[];
}

export type AxonKind = "next" | "child" | "work" | "link";

/** An axon to draw between two cells or folded runs, by id. */
export interface Connection {
  kind: AxonKind;
  from: string;
  to: string;
  via: Point[];
  pending: boolean;
  live: boolean;
  /** The agent's own link this draws, if it does. */
  link?: MindmapLink;
}

export interface NeuronLayout {
  cells: Map<NodeId, Cell>;
  runs: FoldedRun[];
  connections: Connection[];
  /** Cells drawn only to connect the view's own to the session. */
  context: Set<NodeId>;
  /** Cells that can fold, and how many each one hides (0 while it's unfolded). */
  branches: Map<NodeId, number>;
  /** Where the title goes, and the heading over the code, if it needs one. */
  title: Box;
  codeHeading: (Point & { node?: MindmapNode }) | null;
}

/** Fits a cell's text: up to `maxLines` lines no wider than `width`, at the size its label is drawn. */
export type FitText = (text: string, width: number, maxLines: number, kind: "name" | "current" | "detail") => string[];

export interface NeuronOptions {
  collapsed?: ReadonlySet<string>;
  /** Folded runs and quiet branches opened by hand. */
  opened?: ReadonlySet<string>;
  fit: FitText;
  /** The line under a cell's name. */
  detailOf: (node: MindmapNode) => string;
  titleWidth: number;
}

/** One step, with room for its axon. */
const PITCH = 214;
const INDENT = 26;
const LABEL_W = 164;
const LINE_H = 18;
const NOTE_LINE_H = 17;
const TITLE_H = 64;
/** Room above a row of cells for their dendrites. */
const HEADROOM = 58;
const LABEL_GAP = 20;
const BLOCK_GAP = 34;
const RADIUS = { done: 32, next: 29, group: 42, big: 62, busy: 40, small: 15, smallNow: 21 } as const;

/** A plan with more steps than this folds the finished ones, and those furthest off. */
export const MAX_STEPS = 7;
/** Folding fewer than this saves no room. */
const MIN_FOLD = 3;
/** Finished steps kept beside the current one, and planned ones kept after it. */
const KEEP_DONE = 1;
const KEEP_NEXT = 2;
/** With more parts of the code than this, the branches nothing is working on fold. */
export const MAX_PARTS = 14;

export const doneRun = "run:done";
export const laterRun = "run:later";

/** How a node's cell looks. */
export function lookOf(node: MindmapNode): Look {
  if (isTask(node)) return node.status === "blocked" ? "hot" : node.status === "in_progress" ? "now" : node.status === "completed" ? "done" : "next";
  if (node.type === "risk") return "hot";
  // A hypothesis is drawn as an outline, like a step that hasn't happened: it isn't settled yet.
  return node.type === "hypothesis" ? "next" : "done";
}

const isActive = (node: MindmapNode) => isTask(node) && (node.status === "in_progress" || node.status === "blocked");

/** The parts of the code sharing a changed file with each task: what the task is working on. */
export function workedOn(doc: MindmapDocument, drawn: ReadonlySet<NodeId>): Map<NodeId, NodeId[]> {
  const parts = Object.values(doc.nodes).filter((n) => drawn.has(n.id) && isConcept(n));
  const byFile = new Map<string, NodeId[]>();
  for (const part of parts) for (const { path } of part.files) byFile.set(path, [...(byFile.get(path) ?? []), part.id]);
  const work = new Map<NodeId, NodeId[]>();
  for (const task of Object.values(doc.nodes)) {
    if (!isTask(task) || !drawn.has(task.id)) continue;
    const shared = new Map<NodeId, number>();
    // Reading a file isn't working on it, though a part may well log one it's only read.
    for (const { path, action } of task.files) if (action !== "read") for (const id of byFile.get(path) ?? []) shared.set(id, (shared.get(id) ?? 0) + 1);
    // Past work points at the one part it changed most, so finished steps don't bury the current one in lines.
    const most = [...shared].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const shown = most.slice(0, task.status === "in_progress" ? 3 : 1);
    if (shown.length) work.set(task.id, shown);
  }
  return work;
}

/** The runs of top-level steps to fold: finished ones before the last, and planned ones well after it. */
export function foldRuns(doc: MindmapDocument, steps: readonly MindmapNode[], opened: ReadonlySet<string>): { done: MindmapNode[]; later: MindmapNode[] } {
  if (steps.length <= MAX_STEPS) return { done: [], later: [] };
  // A phase's own status can lag behind the steps in it, and one with work going on inside must stay in sight.
  const all = (status: TaskStatus) => (n: MindmapNode) => subtree(doc, n).every((s) => !isTask(s) || s.status === status);
  const [finished, planned] = [all("completed"), all("planned")];
  const firstOpen = steps.findIndex((n) => !finished(n));
  const done = steps.slice(0, Math.max(0, (firstOpen < 0 ? steps.length - KEEP_NEXT : firstOpen) - KEEP_DONE));
  let lastBusy = steps.length - 1;
  while (lastBusy >= 0 && steps.slice(lastBusy, lastBusy + 1).every(planned)) lastBusy--;
  const later = firstOpen < 0 ? [] : steps.slice(Math.max(lastBusy + 1, done.length) + KEEP_NEXT);
  return {
    done: done.length >= MIN_FOLD && !opened.has(doneRun) ? done : [],
    later: later.length >= MIN_FOLD && !opened.has(laterRun) ? later : [],
  };
}

export function layoutNeurons(doc: MindmapDocument, mode: ViewMode, { collapsed = new Set(), opened = new Set(), fit, detailOf, titleWidth }: NeuronOptions): NeuronLayout | null {
  const root = doc.nodes[ROOT];
  if (!root) return null;
  const { drawn, context } = nodesInView(doc, mode);
  const work = workedOn(doc, drawn);
  const active = latestActiveTask(doc);
  /** The parts being worked on now, which stay unfolded and are drawn larger. */
  const busy = new Set(Object.values(doc.nodes).flatMap((n) => (isTask(n) && n.status === "in_progress" ? (work.get(n.id) ?? []) : [])));
  for (const link of doc.links) if (link.from === active?.id) busy.add(link.to);

  const cells = new Map<NodeId, Cell>();
  const runs: FoldedRun[] = [];
  const connections: Connection[] = [];
  const branches = new Map<NodeId, number>();
  // The branch map_architecture files the parts under is their heading, not a cell with all of them in its outline.
  // Folded by hand, or linked or worked on like a part, it's drawn as one.
  const isHeading = (n: MindmapNode) =>
    isModelBranch(n) && !collapsed.has(n.id) && n.files.length === 0 && drawnChildren(doc, n, drawn).length > 0 && !doc.links.some((l) => l.from === n.id || l.to === n.id);
  const underRoot = drawnChildren(doc, root, drawn);
  const heading = underRoot.find(isHeading);
  const top = underRoot.flatMap((n) => (n === heading ? drawnChildren(doc, n, drawn) : [n]));
  const steps = top.filter((n) => !isHldBranchNode(doc, n));
  const parts = top.filter((n) => isHldBranchNode(doc, n));

  const manyParts = parts.flatMap((n) => subtree(doc, n)).filter((n) => drawn.has(n.id)).length > MAX_PARTS;
  /** Folded by hand, or because nothing is working on it in a session with many parts. */
  const isFolded = (node: MindmapNode, topPart: boolean) =>
    collapsed.has(node.id) || (topPart && manyParts && !opened.has(node.id) && !subtree(doc, node).some((n) => busy.has(n.id) || isActive(n)));

  interface Block {
    node: MindmapNode;
    r: number;
    look: Look;
    label: Cell["label"];
    lines: string[];
    detail: string;
    notes: string[];
    folded: boolean;
    rows: Row[];
    w: number;
    /** From the cell's middle: to its highest dendrite, to the bottom of its name, and of everything under it. */
    up: number;
    labelH: number;
    down: number;
  }
  /** One line of the outline under a top-level cell. */
  interface Row {
    node: MindmapNode;
    parent: NodeId;
    depth: number;
    r: number;
    look: Look;
    lines: string[];
    detail: string;
    notes: string[];
    h: number;
  }

  function fold(node: MindmapNode, topPart: boolean): boolean {
    const inView = drawnChildren(doc, node, drawn);
    if (inView.length === 0) return false;
    const folded = isFolded(node, topPart);
    branches.set(node.id, folded ? subtree(doc, node).filter((n) => n.id !== node.id && drawn.has(n.id)).length : 0);
    return folded;
  }

  /** What a blocked step is waiting on. */
  const waitingOn = (node: MindmapNode, width: number): string[] =>
    isTask(node) && node.status === "blocked" && node.notes ? fit(node.notes.replace(/\s+/g, " ").trim(), width, 3, "detail") : [];

  function outline(node: MindmapNode, depth: number): Row[] {
    return drawnChildren(doc, node, drawn).flatMap((child) => {
      const look = lookOf(child);
      const r = look === "now" || (look === "hot" && isTask(child)) ? RADIUS.smallNow : RADIUS.small;
      const lines = fit(child.label, LABEL_W - 14, 2, "name");
      const notes = waitingOn(child, LABEL_W - 14);
      const row: Row = { node: child, parent: node.id, depth, r, look, lines, detail: detailOf(child), notes, h: Math.max(2 * r + 26, (lines.length + 1) * LINE_H + notes.length * NOTE_LINE_H + 18) };
      return [row, ...(fold(child, false) ? [] : outline(child, depth + 1))];
    });
  }

  function block(node: MindmapNode): Block {
    const look = lookOf(node);
    const step = isTask(node);
    const big = step && (look === "now" || look === "hot");
    const r = big ? RADIUS.big : busy.has(node.id) ? RADIUS.busy : look === "next" ? RADIUS.next : RADIUS.done;
    const lines = big ? fit(node.label, r * 1.6, 4, "current") : fit(node.label, LABEL_W, 3, "name");
    const notes = waitingOn(node, LABEL_W + 14);
    const folded = fold(node, !step && isHldBranchNode(doc, node));
    const rows = folded ? [] : outline(node, 1);
    const labelH = membraneRadius(r, look) + LABEL_GAP + ((big ? 0 : lines.length) * LINE_H + LINE_H) + notes.length * NOTE_LINE_H;
    const w = PITCH + (big ? 16 : 0) + Math.max(0, ...rows.map((row) => (row.depth - 1) * INDENT));
    return { node, r, look, label: big ? "inside" : "below", lines, detail: detailOf(node), notes, folded, rows, w, up: membraneRadius(r, look) + HEADROOM, labelH, down: labelH + (rows.length ? 14 : 0) + rows.reduce((sum, row) => sum + row.h, 0) };
  }

  /** Put a block down with its cell's middle at (x, y), and its outline under it. */
  function put(b: Block, x: number, y: number): void {
    const { node, r, look, label, lines, detail, notes } = b;
    const reach = membraneRadius(r, look);
    const half = Math.max(reach, LABEL_W / 2);
    const gutter = x - PITCH / 2 + b.w - 8;
    cells.set(node.id, { id: node.id, node, x, y, r, look, label, lines, detail, notes, depth: 1, gutter, box: { x: x - half, y: y - reach - 10, w: 2 * half, h: reach + 10 + b.labelH } });
    const left = x - PITCH / 2;
    let rowTop = y + b.labelH + 14;
    for (const row of b.rows) {
      const cx = left + 40 + (row.depth - 1) * INDENT;
      const cy = rowTop + row.h / 2;
      const smallReach = membraneRadius(row.r, row.look);
      cells.set(row.node.id, {
        id: row.node.id, node: row.node, x: cx, y: cy, r: row.r, look: row.look, label: "beside", lines: row.lines, detail: row.detail, notes: row.notes, depth: row.depth + 1, gutter,
        box: { x: cx - smallReach - 4, y: rowTop + 3, w: smallReach + 4 + RADIUS.smallNow * 1.2 + 12 + LABEL_W - 14, h: row.h - 6 },
      });
      const parent = cells.get(row.parent);
      // Down the outline's left edge, then across to the cell.
      const trunk = cx - 27;
      const via = parent ? [{ x: trunk, y: Math.min(cy - 24, parent.y + (row.depth === 1 ? b.r + 40 : 26)) }, { x: trunk, y: cy - 20 }] : [];
      connections.push({ kind: "child", from: row.parent, to: row.node.id, via, pending: row.look === "next", live: false });
      rowTop += row.h;
    }
  }

  // ── The plan: one row, its cells' middles on one line ──
  const planBlocks = new Map(steps.map((node) => [node.id, block(node)]));
  const folded = foldRuns(doc, steps, opened);
  const runOf = new Map([...folded.done.map((n) => [n.id, doneRun] as const), ...folded.later.map((n) => [n.id, laterRun] as const)]);
  const shownBlocks = [...planBlocks.values()].filter((b) => !runOf.has(b.node.id));
  for (const n of [...folded.done, ...folded.later]) for (const below of subtree(doc, n)) branches.delete(below.id);

  const planY = TITLE_H + Math.max(RADIUS.group * 1.2 + HEADROOM, ...shownBlocks.map((b) => b.up));
  let x = 0;
  let previous: string | null = null;
  const columns: { id: string; x: number }[] = [];
  function follow(id: string, pending: boolean) {
    if (previous !== null) connections.push({ kind: "next", from: previous, to: id, via: [], pending, live: false });
    previous = id;
  }
  function putRun(id: string, kind: FoldedRun["kind"], nodes: readonly MindmapNode[]) {
    if (nodes.length === 0) return;
    const r = kind === "done" ? RADIUS.group : RADIUS.next;
    const cx = x + PITCH / 2;
    runs.push({ id, kind, count: nodes.length, x: cx, y: planY, r, members: nodes.flatMap((n) => subtree(doc, n).map((s) => s.id)), box: { x: cx - 70, y: planY - r * 1.2, w: 140, h: r * 2.4 + 44 } });
    follow(id, kind === "later");
    x += PITCH;
  }
  putRun(doneRun, "done", folded.done);
  for (const b of shownBlocks) {
    const cx = x + (b.label === "inside" ? PITCH + 16 : PITCH) / 2;
    put(b, cx, planY);
    columns.push({ id: b.node.id, x: cx });
    follow(b.node.id, b.look === "next" && isTask(b.node));
    x += b.w;
  }
  putRun(laterRun, "later", folded.later);
  const planBottom = steps.length ? planY + Math.max(0, ...shownBlocks.map((b) => b.down), runs.length ? 100 : 0) : TITLE_H;

  // ── The code: packed into columns, each part near what works on it or links to it ──
  const partBlocks = parts.map(block);
  const topOf = new Map<string, NodeId>();
  for (const node of top) for (const n of subtree(doc, node)) topOf.set(n.id, node.id);
  const related = new Map<string, Set<string>>();
  const relate = (a: string, b: string) => {
    const [ta, tb] = [topOf.get(a), topOf.get(b)];
    if (ta === undefined || tb === undefined || ta === tb) return;
    related.set(ta, (related.get(ta) ?? new Set()).add(tb));
    related.set(tb, (related.get(tb) ?? new Set()).add(ta));
  };
  for (const [task, ids] of work) for (const id of ids) relate(task, id);
  for (const link of doc.links) relate(link.from, link.to);

  const wide = Math.max(...partBlocks.map((b) => b.w), PITCH);
  const count = Math.max(1, Math.min(partBlocks.length, Math.max(4, Math.min(7, Math.round(x / wide)))));
  const heights = Array.from({ length: count }, (_, i): number => (i % 2 ? 58 : 0)); // staggered, so level links pass between cells
  const codeTop = planBottom + (parts.length === 0 ? 0 : steps.length ? 92 : heading ? 50 : 0);
  const columnX = (i: number) => i * wide + PITCH / 2;
  // Parts tied to a step go first, so they get the row right under the plan.
  const stepIds = new Set<string>(steps.map((n) => n.id));
  const tied = (b: Block) => [...(related.get(b.node.id) ?? [])].some((id) => stepIds.has(id));
  for (const b of [...partBlocks.filter(tied), ...partBlocks.filter((p) => !tied(p))]) {
    const near = [...(related.get(b.node.id) ?? [])].flatMap((id) => columns.find((c) => c.id === id)?.x ?? []);
    const cost = (i: number) => (heights[i] ?? 0) / 230 + (near.reduce((sum, nx) => sum + Math.abs(columnX(i) - nx), 0) / (near.length || 1) / wide) * 0.8 + i * 0.001;
    const column = heights.map((_, i) => i).sort((a, c) => cost(a) - cost(c))[0] ?? 0;
    const y = codeTop + (heights[column] ?? 0) + b.up;
    put(b, columnX(column), y);
    columns.push({ id: b.node.id, x: columnX(column) });
    heights[column] = (heights[column] ?? 0) + b.up + b.down + BLOCK_GAP;
  }

  // ── What works on what, and the agent's own links ──
  /** The gap between the plan and the code is shared out, so lines crossing it don't run on top of each other. */
  let lane = 0;
  function around(a: Cell, b: Cell): Point[] {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const acrossBands = isHldBranchNode(doc, a.node) !== isHldBranchNode(doc, b.node);
    if (acrossBands) {
      const [upper, lower] = a.y < b.y ? [a, b] : [b, a];
      const level = planBottom + 14 + (lane++ % 4) * 14;
      // Out past its own name: under it from a cell in an outline, whose name is beside it.
      const beside = upper.label === "beside";
      const { gutter } = upper;
      const route = beside ? [{ x: upper.x + 34, y: upper.box.y + upper.box.h + 3 }, { x: gutter - 26, y: upper.box.y + upper.box.h + 3 }] : [];
      const leaves = beside ? upper.box.y + upper.box.h + 34 : upper.y + membraneRadius(upper.r, upper.look) + 26;
      route.push({ x: gutter, y: Math.min(leaves, level) });
      // With an outline under it, straight down past that first; without one, there's no room for another bend.
      if (level - leaves > 60) route.push({ x: gutter, y: level - 10 });
      // Below the first row, the way in is down the left of the column rather than through the cells above it.
      if (lower.y > codeTop + 220) route.push({ x: lower.x - PITCH / 2 + 8, y: codeTop + 40 }, { x: lower.x - PITCH / 2 + 8, y: lower.y - 60 });
      return upper === a ? route : route.reverse();
    }
    if (Math.abs(dx) < PITCH / 2 && Math.abs(dy) > 120) return [{ x: Math.max(a.x, b.x) + PITCH / 2 - 16, y: a.y + dy / 2 }];
    if (Math.abs(dx) > PITCH * 1.5) return [{ x: a.x + dx / 2, y: a.y + dy / 2 - Math.min(140, 60 + Math.abs(dx) * 0.12) }];
    return [];
  }
  /** From the title, over the plan or down the left of it, then down the left of the cell's column. */
  function fromTitle(to: Cell): Point[] {
    const column = cells.get(topOf.get(to.id) ?? to.id) ?? to;
    const beside = column.x - PITCH / 2 - 6;
    const inCode = isHldBranchNode(doc, column.node) && steps.length > 0;
    const deep = to !== column || to.y > (inCode ? codeTop : 0) + 220;
    const margin = -34;
    // The first column is right beside the margin, so there's nothing to go around.
    if (deep && beside < 0) return [{ x: margin, y: TITLE_H + 40 }, { x: margin, y: to.y - 50 }];
    const level = inCode ? planBottom + 14 + (lane++ % 4) * 14 : TITLE_H + 14;
    const across = { x: Math.max(beside, 30), y: level };
    return [
      ...(inCode ? [{ x: margin, y: TITLE_H + 40 }, { x: margin, y: level - 40 }, { x: margin + 30, y: level }] : []),
      across,
      ...(deep ? [{ x: beside, y: to.y - 50 }] : []),
    ];
  }
  const connected = new Set<string>();
  for (const link of doc.links) connected.add(`${link.from} ${link.to}`);
  for (const [task, ids] of work) {
    for (const id of ids) {
      const [a, b] = [cells.get(task), cells.get(id)];
      // An outline's finished steps would fill the map with lines: the current ones are what you're following.
      if (a?.label === "beside" && a.look !== "now") continue;
      if (!a || !b || connected.has(`${task} ${id}`) || topOf.get(task) === topOf.get(id)) continue;
      connections.push({ kind: "work", from: task, to: id, via: around(a, b), pending: false, live: isTask(a.node) && a.node.status === "in_progress" });
    }
  }
  for (const link of doc.links) {
    if (link.from === link.to) continue;
    const [a, b] = [cells.get(link.from), cells.get(link.to)];
    // The title stands for the root, which has no cell.
    const via = a && b ? around(a, b) : link.from === ROOT && b ? fromTitle(b) : link.to === ROOT && a ? fromTitle(a).reverse() : null;
    if (via) connections.push({ kind: "link", from: link.from, to: link.to, via, pending: link.style === "dashed", live: link.style === "animated", link });
  }

  return {
    cells,
    runs,
    connections,
    context,
    branches,
    title: { x: 0, y: 0, w: titleWidth, h: 46 },
    codeHeading: parts.length && (steps.length || heading) ? { x: 0, y: codeTop - 14, ...(heading ? { node: heading } : {}) } : null,
  };
}

/**
 * The cell an arrow key leads to: the nearest in that direction, preferring one straight ahead. Up from the
 * top row leads to the session's title.
 */
export function cellByArrow(centers: ReadonlyMap<string, Point>, from: string, key: string): string | undefined {
  const at = centers.get(from);
  if (!at) return undefined;
  const [ux, uy] = key === "ArrowLeft" ? [-1, 0] : key === "ArrowRight" ? [1, 0] : key === "ArrowUp" ? [0, -1] : [0, 1];
  let best: string | undefined;
  let bestCost = Infinity;
  for (const [id, p] of centers) {
    if (id === from) continue;
    const [dx, dy] = [p.x - at.x, p.y - at.y];
    const ahead = dx * ux + dy * uy;
    const aside = Math.abs(dx * uy + dy * ux);
    if (ahead < 8 || (aside > ahead * 3 && id !== ROOT)) continue;
    const cost = ahead + aside * 2;
    if (cost < bestCost) [best, bestCost] = [id, cost];
  }
  return best;
}
