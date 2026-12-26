/** Draws the map in the neuron style: steps and parts of the code as cells, joined by axons. */

import { isTask } from "../src/model/kinds.js";
import type { MindmapDocument, MindmapLink, MindmapNode } from "../src/model/schema.js";
import type { Box, Size } from "./camera.js";
import { TYPE_BADGES, toneClass } from "./display.js";
import { escXml } from "./dom.js";
import { hueOf } from "./hue.js";
import { ROOT } from "./layout.js";
import { pillLabel } from "./link-routing.js";
import { FONT_FAMILY, measurer } from "./measure.js";
import type { MiniCard } from "./minimap.js";
import { layoutNeurons, type Cell, type Connection, type FoldedRun, type NeuronLayout } from "./neuron-layout.js";
import { axon, cellSvg, freeAngles, membraneRadius, type Axon, type AxonEnd, type Point } from "./neuron-shape.js";
import { isHighlighted, nodeById, state } from "./state.js";
import { fitLine, wrapLines } from "./text-fit.js";
import { timeAgo } from "./time.js";

// These match .cell-name, .cell-current, .cell-detail and .map-title in index.html.
const measures = {
  name: measurer(`600 14px ${FONT_FAMILY}`, 8),
  current: measurer(`700 14px ${FONT_FAMILY}`, 8),
  detail: measurer(`400 12.5px ${FONT_FAMILY}`, 7),
};
const titleWidth = measurer(`700 22px ${FONT_FAMILY}`, 12);
const MAX_TITLE_W = 720;

/** Runs and quiet branches opened on the map, for the session on screen. */
let opened = { session: "", ids: new Set<string>() };

/** Branches folded because nothing is working on them, on the map last drawn. */
let quiet: string[] = [];

export const quietBranches = (): readonly string[] => quiet;

export function openFolded(id: string): void {
  opened.ids.add(id);
}

const TYPE_NAMES: Partial<Record<MindmapNode["type"], string>> = {
  component: "Component",
  data_flow: "Data flow",
  hypothesis: "Hypothesis",
  decision: "Decision",
  risk: "Risk",
  note: "Note",
  file: "File",
};
const STATUS_NAMES = { planned: "Planned", in_progress: "Now", completed: "Done", blocked: "Needs you" } as const;

/** Under a cell's name: what state it's in or what it is, how many files it changed, and when, for work under way. */
function detailOf(node: MindmapNode, nowMs: number): string {
  const files = new Set(node.files.filter((f) => f.action !== "read").map((f) => f.path)).size;
  const underWay = isTask(node) && (node.status === "in_progress" || node.status === "blocked");
  return [
    isTask(node) ? STATUS_NAMES[node.status] : (TYPE_NAMES[node.type] ?? node.type),
    files ? `${files} file${files === 1 ? "" : "s"}` : "",
    underWay ? timeAgo(node.updatedAt, nowMs) : "",
  ]
    .filter(Boolean)
    .join(", ");
}

export interface NeuronScene {
  html: string;
  size: Size;
  boxes: Map<string, Box>;
  /** The middle of each cell, for the arrow keys. */
  centers: Map<string, Point>;
  minis: MiniCard[];
  cellCount: number;
}

const headingBox = ({ x, y }: Point): Box => ({ x: x - 12, y: y - 24, w: 206, h: 34 });

const PAD = 48;
/** More above, where the find box covers the canvas. */
const PAD_TOP = 84;

const text = (cls: string, x: number, y: number, lines: readonly string[], lineH: number, anchor: "middle" | "start") =>
  lines.map((line, i) => `<text class="${cls}" text-anchor="${anchor}" x="${x}" y="${y + i * lineH}">${escXml(line)}</text>`).join("");

function labelSvg(cell: Cell): string {
  const { x, y, r, lines, label, detail, notes } = cell;
  const reach = membraneRadius(r, cell.look);
  if (label === "beside") {
    const left = x + 38;
    const top = y - ((lines.length + 1 + notes.length) * 17) / 2 + 13;
    const after = top + lines.length * 17;
    return text("cell-name", left, top, lines, 17, "start") + text("cell-detail", left, after, [detail], 17, "start") + text("cell-detail node-blocked-note", left, after + 17, notes, 17, "start");
  }
  const under = y + reach + 24;
  const inside = label === "inside";
  const name = inside ? text("cell-current", x, y - ((lines.length - 1) * 17) / 2 + 5, lines, 17, "middle") : text("cell-name", x, under, lines, 18, "middle");
  const after = under + (inside ? 0 : lines.length * 18);
  return name + text("cell-detail", x, after, [detail], 18, "middle") + text("cell-detail node-blocked-note", x, after + 18, notes, 17, "middle");
}

/** The pill that folds a branch, or says how many cells it's hiding. */
function pillSvg(cell: Cell, hidden: number): string {
  const label = hidden ? `+${hidden}` : "−";
  const w = hidden ? 16 + label.length * 7 : 20;
  const reach = membraneRadius(cell.r, cell.look) * 0.74;
  const [cx, cy] = [cell.x + reach, cell.y + reach];
  return `<g class="fold-pill ${hidden ? "folded" : ""}"><title>${hidden ? `Unfold ${hidden} hidden` : "Fold what's under this"}</title><rect x="${cx - w / 2}" y="${cy - 10}" width="${w}" height="20" rx="10"/><text x="${cx}" y="${cy}">${label}</text></g>`;
}

/** Draw `doc`, or null if it has nothing to draw. */
export function neuronScene(doc: MindmapDocument, unseen: ReadonlySet<string>): NeuronScene | null {
  const nowMs = Date.now();
  if (opened.session !== doc.id) opened = { session: doc.id, ids: new Set() };
  const place = () =>
    layoutNeurons(doc, state.viewMode, {
      collapsed: state.collapsed,
      opened: opened.ids,
      detailOf: (node) => detailOf(node, nowMs),
      titleWidth: Math.min(MAX_TITLE_W, titleWidth(doc.title)) + 8,
      fit: (value, width, maxLines, kind) => wrapLines(value, width, maxLines, measures[kind]),
    });
  let layout = place();
  if (!layout) return null;
  // Whatever is selected is on the map: picking a step in the sidebar opens the run it's folded into.
  if (openAround(doc, layout, state.selectedNodeId)) layout = place() ?? layout;
  quiet = [...layout.branches].flatMap(([id, hidden]) => (hidden > 0 && !state.collapsed.has(id) ? [id] : []));
  return draw(doc, layout, unseen);
}

/** Open the run or quiet branch hiding a node, if one is. A branch folded by hand is left alone. */
function openAround(doc: MindmapDocument, layout: NeuronLayout, id: string): boolean {
  const node = nodeById(doc, id);
  if (!node || layout.cells.has(node.id)) return false;
  const run = layout.runs.find((r) => r.members.includes(node.id));
  if (run) {
    opened.ids.add(run.id);
    return true;
  }
  for (let up = node.parent; up !== null; up = doc.nodes[up]?.parent ?? null) {
    if ((layout.branches.get(up) ?? 0) === 0 || state.collapsed.has(up)) continue;
    opened.ids.add(up);
    return true;
  }
  return false;
}

function draw(doc: MindmapDocument, { cells, runs, connections, context, branches, title, codeHeading }: NeuronLayout, unseen: ReadonlySet<string>): NeuronScene {
  const runById = new Map<string, FoldedRun>(runs.map((run) => [run.id, run]));
  const cellById = new Map<string, Cell>(cells);
  const endOf = (id: string): AxonEnd | undefined => {
    if (id === ROOT) return { x: title.x + 6, y: title.y + title.h + 8, reach: 4 }; // just under the title
    const cell = cellById.get(id);
    if (cell) return { x: cell.x, y: cell.y, reach: membraneRadius(cell.r, cell.look) };
    const run = runById.get(id);
    return run && { x: run.x, y: run.y, reach: membraneRadius(run.r, run.kind === "done" ? "group" : "next") };
  };

  const arms = new Map<string, number[]>();
  const taken = new Map<string, number[]>();
  const note = (map: Map<string, number[]>, id: string, angle: number) => map.set(id, [...(map.get(id) ?? []), angle]);
  const axons: { connection: Connection; shape: Axon }[] = [];
  for (const connection of connections) {
    const [from, to] = [endOf(connection.from), endOf(connection.to)];
    if (!from || !to) continue;
    const width = connection.kind === "next" ? 7 : connection.kind === "work" ? (connection.live ? 7 : 4.6) : connection.kind === "child" ? 3.6 : 4.6;
    const shape = axon({ from, to, via: connection.via, pending: connection.pending, live: connection.live, plain: connection.kind === "child", width });
    if (!shape) continue;
    axons.push({ connection, shape });
    if (!connection.pending) note(arms, connection.from, shape.leaves);
    note(taken, connection.from, shape.leaves);
    // Its terminals fan out around where it arrives, so dendrites keep clear of either side too.
    for (const fan of connection.kind === "child" ? [0] : [-24, 0, 24]) note(taken, connection.to, shape.arrives + fan);
  }

  const classOf = (id: string) => {
    const cell = cellById.get(id);
    return cell?.look === "hot" ? "hot" : "";
  };
  const drawAxon = ({ connection: { kind, from, to, link }, shape }: (typeof axons)[number]) =>
    `<g class="axon axon-${kind} ${classOf(from)}" data-axon-to="${escXml(to)}" ${link ? linkEnds(link) : ""}>${shape.svg}</g>`;

  let cellEls = "";
  const minis: MiniCard[] = [];
  const boxes = new Map<string, Box>();
  const centers = new Map<string, Point>();
  const everything: Box[] = [title, ...[...cells.values()].map((c) => c.box), ...runs.map((r) => r.box)];
  for (const c of connections) everything.push(...c.via.map((p) => ({ ...p, w: 0, h: 0 })));
  const minX = Math.min(...everything.map((b) => b.x));
  const minY = Math.min(...everything.map((b) => b.y));
  const size = { w: Math.max(...everything.map((b) => b.x + b.w)) - minX + 2 * PAD, h: Math.max(...everything.map((b) => b.y + b.h)) - minY + PAD + PAD_TOP };
  const [ox, oy] = [PAD - minX, PAD_TOP - minY];
  const shift = (b: Box): Box => ({ ...b, x: b.x + ox, y: b.y + oy });

  const focusable = cellById.has(state.selectedNodeId) || codeHeading?.node?.id === state.selectedNodeId ? state.selectedNodeId : ROOT;
  const root = doc.nodes[ROOT];
  if (root) {
    const tasks = Object.values(doc.nodes).filter(isTask);
    const done = tasks.filter((t) => t.status === "completed").length;
    const box = shift(title);
    boxes.set(ROOT, box);
    centers.set(ROOT, { x: box.x + 40, y: box.y + box.h / 2 });
    minis.push({ box, tone: "" });
    const selected = state.selectedNodeId === ROOT;
    cellEls += `<g class="node-group root ${selected ? "selected" : ""} ${isHighlighted(root) ? "file-highlighted" : ""} ${unseen.has(ROOT) ? "unseen" : ""}" ${treeItem(root, 0, selected, focusable === ROOT)}>
      <title>${escXml(root.notes ? `${doc.title}\n\n${root.notes}` : doc.title)}</title>
      <rect class="cell-halo" x="${title.x - 12}" y="${title.y - 8}" width="${title.w + 24}" height="${title.h + 16}" rx="16"/>
      <text class="map-title" x="${title.x}" y="${title.y + 20}">${escXml(fitLine(doc.title, MAX_TITLE_W, titleWidth))}</text>
      <text class="cell-detail" x="${title.x}" y="${title.y + 43}">${tasks.length ? `${done} of ${tasks.length} steps done` : "No steps yet"}</text>
    </g>`;
  }

  for (const cell of cells.values()) {
    const { id, node, x, y, r, look, label } = cell;
    const box = shift(cell.box);
    boxes.set(id, box);
    centers.set(id, { x: x + ox, y: y + oy });
    minis.push({ box, tone: TYPE_BADGES[node.type] ? toneClass(node.type) : isTask(node) && node.status !== "planned" ? toneClass(node.status) : "" });
    const used = [...(taken.get(id) ?? []), label === "beside" ? 0 : 90];
    const candidates = label === "beside" ? [225, 135, 300] : [236, 304, 205, 335, 270, 160, 20];
    const count = label === "beside" ? 2 : look === "next" ? 3 : label === "inside" ? 5 : 4;
    const selected = id === state.selectedNodeId;
    const classes = ["node-group", `type-${node.type}`, `look-${look}`];
    if (isTask(node)) classes.push(`status-${node.status}`);
    if (look === "hot") classes.push("hot");
    if (selected) classes.push("selected");
    if (isHighlighted(node)) classes.push("file-highlighted");
    if (context.has(id)) classes.push("context");
    if (unseen.has(id)) classes.push("unseen");
    const hidden = branches.get(id);
    const reach = membraneRadius(r, look);
    cellEls += `<g class="${escXml(classes.join(" "))}" ${treeItem(node, cell.depth, selected, id === focusable, hidden)}>
      <title>${escXml(node.notes ? `${node.label}\n\n${node.notes}` : node.label)}</title>
      <rect class="cell-hit" x="${cell.box.x}" y="${cell.box.y}" width="${cell.box.w}" height="${cell.box.h}"/>
      <circle class="cell-halo" cx="${x}" cy="${y}" r="${reach + 8}"/>
      <g transform="translate(${x} ${y})">${cellSvg({ seed: id, r, look, dendrites: freeAngles(candidates, used, count, label === "beside" ? 40 : 30), arms: arms.get(id) ?? [] })}</g>
      ${labelSvg(cell)}
      ${unseen.has(id) ? `<circle class="node-unseen-dot" cx="${x + reach * 0.72}" cy="${y - reach * 0.72}" r="6"><title>Changed since you last looked</title></circle>` : ""}
      ${hidden === undefined ? "" : pillSvg(cell, hidden)}
    </g>`;
  }

  for (const run of runs) {
    const { id, kind, count, x, y, r, members } = run;
    const highlighted = members.some((m) => {
      const node = doc.nodes[m];
      return node !== undefined && isHighlighted(node);
    });
    const name = kind === "done" ? `${count} earlier steps, done` : `${count} later steps`;
    minis.push({ box: shift(run.box), tone: kind === "done" ? toneClass("completed") : "" });
    cellEls += `<g class="run-group ${highlighted ? "file-highlighted" : ""}" data-run="${id}" data-first="${escXml(members[0] ?? "")}" data-focus="${id}" role="button" tabindex="0" aria-label="${name}. Show them">
      <title>Show them</title>
      <circle class="cell-halo" cx="${x}" cy="${y}" r="${r * 1.2 + 8}"/>
      <g transform="translate(${x} ${y})">${cellSvg({ seed: `${doc.id}${id}`, r, look: kind === "done" ? "group" : "next", dendrites: freeAngles([215, 255, 300, 335], taken.get(id) ?? [], 3, 30), arms: arms.get(id) ?? [] })}</g>
      <text class="${kind === "done" ? "run-count" : "cell-name"}" text-anchor="middle" x="${x}" y="${y + (kind === "done" ? 9 : 5)}">${kind === "done" ? count : `+${count}`}</text>
      <text class="cell-name" text-anchor="middle" x="${x}" y="${y + r * 1.2 + 24}">${kind === "done" ? "Earlier steps" : "Later steps"}</text>
      <text class="cell-detail" text-anchor="middle" x="${x}" y="${y + r * 1.2 + 42}">Click to open</text>
    </g>`;
  }

  const heading = codeHeading ? headingSvg(codeHeading) : "";
  if (codeHeading?.node) {
    const box = shift(headingBox(codeHeading));
    boxes.set(codeHeading.node.id, box);
    centers.set(codeHeading.node.id, { x: box.x + 40, y: box.y + box.h / 2 });
  }

  /** Over the code. As the branch the parts are filed under, it can be selected like a cell, for its notes. */
  function headingSvg({ x, y, node }: NonNullable<NeuronLayout["codeHeading"]>): string {
    const said = `<text class="map-heading" x="${x}" y="${y}">The code it touches</text>`;
    if (!node) return said;
    const box = headingBox({ x, y });
    const selected = state.selectedNodeId === node.id;
    return `<g class="node-group ${selected ? "selected" : ""} ${isHighlighted(node) ? "file-highlighted" : ""}" ${treeItem(node, 1, selected, focusable === node.id)}>
      <title>${escXml(node.notes ? `${node.label}\n\n${node.notes}` : node.label)}</title>
      <rect class="cell-halo" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="12"/><rect class="cell-hit" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}"/>${said}
    </g>`;
  }

  const labels = linkLabels(axons, [title, ...[...cells.values()].map((c) => c.box)]);
  const hue = hueOf(doc.id);
  return {
    size,
    boxes,
    centers,
    minis,
    cellCount: cells.size,
    html: `<g class="scene neurons hue-${hue}"><g transform="translate(${ox} ${oy})">
      <g class="axons">${axons.map(drawAxon).join("")}</g>
      ${heading}
      ${cellEls}
      <g class="axons transmitters">${axons.map(({ connection, shape }) => (shape.over ? `<g class="${classOf(connection.from)}">${shape.over}</g>` : "")).join("")}</g>
      ${labels}
    </g></g>`,
  };
}

function treeItem(node: MindmapNode, depth: number, selected: boolean, focusable: boolean, hidden?: number): string {
  const kind = TYPE_BADGES[node.type] ? node.type.replace("_", " ") : "";
  const name = [node.label, kind, isTask(node) ? node.status.replace("_", " ") : ""].filter(Boolean).join(", ");
  return `data-node-id="${escXml(node.id)}" data-focus="node:${escXml(node.id)}" role="treeitem" tabindex="${focusable ? 0 : -1}" aria-level="${depth + 1}" aria-selected="${selected}" aria-label="${escXml(name)}" ${hidden === undefined ? "" : `aria-expanded="${hidden === 0}"`}`;
}

/** What pointing at a link, or its name, traces it by. */
const linkEnds = (link: MindmapLink) => `data-link="${escXml(link.id)}" data-from="${escXml(link.from)}" data-to="${escXml(link.to)}"`;

/** The names of the agent's links, moved off each other and off the cells. */
function linkLabels(axons: readonly { connection: Connection; shape: Axon }[], cellBoxes: readonly Box[]): string {
  const placed: Box[] = [];
  const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  return axons
    .flatMap(({ connection, shape }) => {
      const { link } = connection;
      if (!link) return [];
      const label = pillLabel(link.label);
      const w = measures.detail(label) + 8;
      const at = ([dx, dy]: readonly [number, number]): Box => ({ x: shape.middle.x - w / 2 + dx, y: shape.middle.y - 26 + dy, w, h: 18 });
      const clear = (b: Box) => ![...placed, ...cellBoxes].some((other) => overlaps(b, other));
      // On the line if it fits there, or else up, down or beside it.
      const beside = w / 2 + 10;
      const spots = [[0, 0], [0, 34], [0, -20], [beside, 17], [-beside, 17], [0, 54], [0, -40], [0, 74]] as const;
      const box = spots.map(at).find(clear) ?? at([0, 0]);
      placed.push(box);
      return `<g class="flow-label" ${linkEnds(link)}><title>${escXml(link.notes ? `${link.label}\n\n${link.notes}` : link.label)}</title><rect class="cell-hit" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}"/><text class="link-name" text-anchor="middle" x="${box.x + w / 2}" y="${box.y + 13}">${escXml(label)}</text></g>`;
    })
    .join("");
}
