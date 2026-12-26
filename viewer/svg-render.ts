/** Draws the map, as neurons (neuron-render.ts) or as cards with tree edges and flow links, and handles its mouse and keys. */

import { touchChanges } from "../src/model/file-stats.js";
import { isTask } from "../src/model/kinds.js";
import type { MindmapDocument, MindmapNode, NodeId } from "../src/model/schema.js";
import type { Box, Size } from "./camera.js";
import { nodeBoxes, placeCamera, setSceneSize, showNode, svgEl } from "./canvas.js";
import { expandTo, toggleCollapsed } from "./collapse.js";
import { STATUS_LABELS, TYPE_BADGES, nodeChanges, tallyChanges, tallySvg, toneClass } from "./display.js";
import { byId, escXml, setHtml } from "./dom.js";
import { ROOT, latestActiveTask, layoutTree, type Side, type ViewMode } from "./layout.js";
import { routeBounds, routeLinks } from "./link-routing.js";
import { FONT_FAMILY, measurer, onFontReady } from "./measure.js";
import { MOTION_MS, currentCardPoses, easeOutCubic, planCardTweens, treeEdgeD, type CardPose, type CardTween } from "./map-motion.js";
import { drawMinimap, type MiniCard } from "./minimap.js";
import { cellByArrow } from "./neuron-layout.js";
import { neuronScene, openFolded } from "./neuron-render.js";
import type { Point } from "./neuron-shape.js";
import { openSidebar } from "./panels.js";
import { updateTabUI } from "./sidebar.js";
import { isHighlighted, nodeById, render, selectNode, state, unseenCards } from "./state.js";
import { fitLine, wrapLines } from "./text-fit.js";
import { timeAgo } from "./time.js";

const CARD_W = 235;
/** What's left of a card's width for its text, between the padding on both sides. */
const TEXT_W = CARD_W - 24;
const TITLE_LINE_H = 15;
const MAX_TITLE_LINES = 2;
/** Tasks in a grid get a step number (viewer/layout.ts), so card sizes leave room for one. */
const STEP_PREFIX = "00. ";

// These match .node-title, .node-meta-text and .node-file-text in index.html.
const titleWidth = measurer(`600 12.5px ${FONT_FAMILY}`, 7);
const metaWidth = measurer(`10.5px ${FONT_FAMILY}`, 5.5);
const fileWidth = measurer("10px ui-monospace, SFMono-Regular, Menlo, monospace", 6);

const titleLines = (title: string) => wrapLines(title, TEXT_W, MAX_TITLE_LINES, titleWidth);

const NOTE_LINE_H = 13;
const MAX_BLOCKED_NOTE_LINES = 2;

/**
 * The notes row: one line of any card's notes, or, on a blocked task, up to two lines in red, because
 * that's usually what the agent is waiting on you for.
 */
function noteRow(node: MindmapNode): { lines: string[]; blocked: boolean } {
  const notes = node.notes?.replace(/\s+/g, " ").trim();
  if (!notes) return { lines: [], blocked: false };
  if (isTask(node) && node.status === "blocked") return { lines: wrapLines(`⚠ ${notes}`, TEXT_W, MAX_BLOCKED_NOTE_LINES, metaWidth), blocked: true };
  return { lines: [`💬 ${fitLine(notes, TEXT_W - 18, metaWidth)}`], blocked: false };
}

// ── Card size (layout.ts places the cards; renderMap() draws these rows) ──
function getNodeSize(node: MindmapNode) {
  const fileCount = node.files.length;
  const noteLines = noteRow(node).lines.length;
  const hasStatusOrType = node.type !== "root" && (isTask(node) || Boolean(TYPE_BADGES[node.type]));
  let h = 44 + (titleLines(`${STEP_PREFIX}${node.label}`).length - 1) * TITLE_LINE_H;
  if (hasStatusOrType) h += 16;
  if (noteLines > 0) h += 16 + (noteLines - 1) * NOTE_LINE_H;
  if (nodeChanges(node).length > 0) h += 16;
  if (fileCount > 0) h += Math.min(fileCount, 2) * 20 + 6;
  return { w: CARD_W, h };
}

/** Dashed while a child is in progress, green once every child is completed. */
function edgeClass(children: readonly MindmapNode[]) {
  if (children.some((n) => isTask(n) && n.status === "in_progress")) return "edge edge-active";
  if (children.length > 0 && children.every((n) => isTask(n) && n.status === "completed")) return "edge edge-completed";
  return "edge";
}

/** A tree edge from a parent's facing side (x1, y1) to a child's facing side (x2, y2). */
function edgePath(cls: string, x1: number, y1: number, x2: number, y2: number, meta?: { from: string; to: string; side: Side }) {
  const attrs = meta ? ` data-edge-from="${escXml(meta.from)}" data-edge-to="${escXml(meta.to)}" data-edge-side="${meta.side}"` : "";
  return `<path class="${cls}"${attrs} d="${treeEdgeD(x1, y1, x2, y2)}"/>`;
}

/** What a card is called to a screen reader: the visible card says the rest with color and icons. */
function cardName(node: MindmapNode, title: string) {
  return [title, TYPE_BADGES[node.type] ? node.type.replace("_", " ") : "", isTask(node) ? node.status.replace("_", " ") : ""].filter(Boolean).join(", ");
}

/** The pill on the edge a branch grows from (the right, or the left on the centered layout's left side): folds it, or says how many cards it's hiding. */
function foldPillHtml(box: { x: number; w: number }, side: Side, centerY: number, hidden: number) {
  const label = hidden ? `+${hidden}` : "−";
  const w = hidden ? 14 + label.length * 6 : 16;
  const title = hidden ? `Unfold ${hidden} hidden card${hidden === 1 ? "" : "s"}` : "Fold this branch";
  const x = side === 1 ? box.x + box.w - 3 : box.x + 3 - w;
  return `
    <g class="fold-pill ${hidden ? "folded" : ""}">
      <title>${title}</title>
      <rect x="${x}" y="${centerY - 8}" width="${w}" height="16" rx="8" ry="8"/>
      <text x="${x + w / 2}" y="${centerY}">${label}</text>
    </g>`;
}

const EMPTY_VIEW_MESSAGES: Record<ViewMode, string> = {
  all: "No cards in this session yet",
  plan: "No plan in this session",
  hld: "No code mental model in this session",
};

const viewEmpty = byId("view-empty");
let lastActive: { session?: string; task?: string } = {};
let motion: {
  session: string;
  view: ViewMode;
  /** How it was laid out: cards move to their new places only within one layout. */
  style: string;
  poses: Map<string, CardPose>;
  tweens: Map<string, CardTween>;
  startedAt: number;
  rafId: number | null;
} | null = null;

function stopMotion(): void {
  if (motion?.rafId != null) cancelAnimationFrame(motion.rafId);
  motion = null;
}

const mapStyle = () => (!state.cards ? "neurons" : state.centered ? "centered" : "cards");

/** The middle of each cell in the neuron style, for the arrow keys. Empty when the map is cards. */
let cellCenters: ReadonlyMap<string, Point> = new Map();

/** Draw `doc`, or the empty state without one. */
export function renderMap(doc: MindmapDocument | null): void {
  const svg = svgEl;
  const empty = byId("empty-state");

  if (!doc || !doc.nodes[ROOT]) {
    stopMotion();
    svg.innerHTML = "";
    viewEmpty.hidden = true;
    empty.style.display = "flex";
    drawMinimap({ w: 0, h: 0 }, []);
    return;
  }
  empty.style.display = "none";
  followActiveTask(doc);

  let prevPoses: Map<string, CardPose> | null = null;
  if (motion) {
    if (motion.rafId != null) {
      cancelAnimationFrame(motion.rafId);
      const elapsed = performance.now() - motion.startedAt;
      motion.poses = currentCardPoses(motion.poses, motion.tweens, elapsed / MOTION_MS);
      motion.rafId = null;
    }
    if (motion.session === doc.id && motion.view === state.viewMode && motion.style === mapStyle()) {
      prevPoses = motion.poses;
    }
  }

  const drawing = state.cards ? drawCards(doc) : drawNeurons(doc);
  if (!drawing) {
    stopMotion();
    svg.innerHTML = "";
    drawMinimap({ w: 0, h: 0 }, []);
    return;
  }
  const emptyView = drawing.cards <= 1 ? EMPTY_VIEW_MESSAGES[state.viewMode] : "";
  viewEmpty.textContent = emptyView;
  viewEmpty.hidden = !emptyView;
  drawMinimap(drawing.scene, drawing.minis); // before the camera is placed, which updates its outline
  placeCamera(doc);

  const nextPoses = new Map<string, CardPose>();
  for (const [id, box] of nodeBoxes) {
    const parent = nodeById(doc, id)?.parent;
    nextPoses.set(id, { ...box, ...(parent ? { parent } : {}) });
  }
  const tweens = prevPoses && prevPoses.size > 0 ? planCardTweens(prevPoses, nextPoses) : new Map<string, CardTween>();
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canAnimate = tweens.size > 0 && !reduced && typeof requestAnimationFrame === "function" && typeof svg.animate === "function";
  if (!canAnimate) {
    motion = { session: doc.id, view: state.viewMode, style: mapStyle(), poses: nextPoses, tweens: new Map(), startedAt: 0, rafId: null };
    return;
  }

  const cardEls = new Map<string, SVGGElement>();
  for (const el of svg.querySelectorAll<SVGGElement>(".node-group[data-node-id]")) {
    const id = el.dataset.nodeId;
    if (id !== undefined && tweens.has(id)) cardEls.set(id, el);
  }
  const edgeEls: { el: SVGPathElement; from: string; to: string; side: Side; fadeIn: boolean }[] = [];
  for (const el of svg.querySelectorAll<SVGPathElement>("path.edge[data-edge-from][data-edge-to]")) {
    const from = el.dataset.edgeFrom;
    const to = el.dataset.edgeTo;
    if (from === undefined || to === undefined || (!tweens.has(from) && !tweens.has(to))) continue;
    const side: Side = el.dataset.edgeSide === "-1" ? -1 : 1;
    edgeEls.push({ el, from, to, side, fadeIn: tweens.get(to)?.fadeIn ?? false });
  }

  // Axons don't follow the cells: they fade in as the cells arrive.
  const axons = svg.querySelectorAll(".axons");
  const applyFrame = (progress: number) => {
    const e = easeOutCubic(progress);
    const remain = 1 - e;
    const done = progress >= 1;
    axons.forEach((el) => (done ? el.removeAttribute("opacity") : el.setAttribute("opacity", e.toFixed(3))));
    for (const [id, tw] of tweens) {
      const el = cardEls.get(id);
      if (!el) continue;
      if (done) {
        el.removeAttribute("transform");
        if (tw.fadeIn) el.removeAttribute("opacity");
      } else {
        el.setAttribute("transform", `translate(${(tw.fromDx * remain).toFixed(2)} ${(tw.fromDy * remain).toFixed(2)})`);
        if (tw.fadeIn) el.setAttribute("opacity", e.toFixed(3));
      }
    }
    if (edgeEls.length === 0) return;
    const poses = done ? nextPoses : currentCardPoses(nextPoses, tweens, progress);
    for (const edge of edgeEls) {
      const p = poses.get(edge.from);
      const c = poses.get(edge.to);
      if (!p || !c) continue;
      const left = edge.side === -1;
      edge.el.setAttribute("d", treeEdgeD(left ? p.x : p.x + p.w, p.y + p.h / 2, left ? c.x + c.w : c.x, c.y + c.h / 2));
      if (edge.fadeIn) {
        if (done) edge.el.removeAttribute("opacity");
        else edge.el.setAttribute("opacity", e.toFixed(3));
      }
    }
  };

  const current = {
    session: doc.id,
    view: state.viewMode,
    style: mapStyle(),
    poses: nextPoses,
    tweens,
    startedAt: performance.now(),
    rafId: null as number | null,
  };
  motion = current;
  applyFrame(0);
  const tick = (now: number) => {
    if (motion !== current) return;
    const progress = (now - current.startedAt) / MOTION_MS;
    if (progress >= 1) {
      applyFrame(1);
      current.rafId = null;
      return;
    }
    applyFrame(progress);
    current.rafId = requestAnimationFrame(tick);
  };
  current.rafId = requestAnimationFrame(tick);
}

interface Drawing {
  scene: Size;
  minis: MiniCard[];
  /** How many cards or cells, the session's own included. */
  cards: number;
}

function drawNeurons(doc: MindmapDocument): Drawing | null {
  const scene = neuronScene(doc, new Set(unseenCards().map((n) => n.id)));
  if (!scene) return null;
  setSceneSize(scene.size);
  nodeBoxes.clear();
  for (const [id, box] of scene.boxes) nodeBoxes.set(id, box);
  cellCenters = scene.centers;
  setHtml(svgEl, scene.html);
  return { scene: scene.size, minis: scene.minis, cards: scene.boxes.size };
}

function drawCards(doc: MindmapDocument): Drawing | null {
  cellCenters = new Map();
  const nodes = doc.nodes;
  const nowMs = Date.now();
  const unseen = new Set(unseenCards().map((n) => n.id));
  const layout = layoutTree(doc, state.viewMode, getNodeSize, state.collapsed, { centered: state.centered });
  if (!layout) return null;
  const { positions, grids, context, branches } = layout;
  // Tab reaches the map at one card, the selected one; the arrow keys go from there.
  const focusable = [...positions.keys()].find((id) => id === state.selectedNodeId) ?? ROOT;
  // Cards in a grid share one edge to its frame, and the tasks in it are numbered in reading order.
  const inGrid = new Set<NodeId>(grids.flatMap((g) => g.members));
  const stepNumbers = new Map<NodeId, number>();
  for (const g of grids) {
    let step = 0;
    for (const id of g.members) {
      const member = nodes[id];
      if (member && isTask(member)) stepNumbers.set(id, ++step);
    }
  }

  const routes = routeLinks(doc.links, positions);
  const boxes: Box[] = [
    ...[...positions.values()].map((p) => ({ x: p.x, y: p.y - p.h / 2, w: p.w, h: p.h })),
    ...grids,
    ...routes.map(routeBounds),
  ];
  const minX = Math.min(...boxes.map((b) => b.x));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxY = Math.max(...boxes.map((b) => b.y + b.h));

  const PAD = 80;
  const scene = { w: maxX - minX + PAD * 2, h: maxY - minY + PAD * 2 };
  setSceneSize(scene);
  const OFX = PAD - minX;
  const OFY = PAD - minY;
  nodeBoxes.clear();

  let edges = "";
  let gridEls = "";
  let nodeEls = "";
  const miniCards: MiniCard[] = [];

  for (const [id, p] of positions) {
    const node = nodes[id];
    if (!node) continue;
    const px = p.x + OFX;
    const py = p.y + OFY;
    nodeBoxes.set(id, { x: px, y: py - p.h / 2, w: p.w, h: p.h });

    // Draw cubic bezier tree edges to children (grid members get one edge to their frame, below)
    for (const cid of node.children) {
      const cp = positions.get(cid);
      const childNode = nodes[cid];
      if (!cp || !childNode || inGrid.has(cid)) continue;
      // From the side of the parent facing the child, to the child's side facing back.
      const side: Side = cp.side === -1 ? -1 : 1;
      const left = side === -1;
      edges += edgePath(edgeClass([childNode]), left ? px : px + p.w, py, cp.x + OFX + (left ? cp.w : 0), cp.y + OFY, { from: id, to: cid, side });
    }

    // Determine node classes
    const classes = ["node-group"];
    if (node.type === "root") classes.push("root");
    classes.push(`type-${escXml(node.type)}`);
    if (isTask(node)) classes.push(`status-${escXml(node.status)}`);
    // Concepts are colored by type, tasks by status (planned tasks stay neutral).
    const tone = TYPE_BADGES[node.type] ? node.type : isTask(node) ? node.status : undefined;
    const toned = tone && tone !== "planned" ? toneClass(tone) : "";
    if (toned) classes.push("toned", toned);
    miniCards.push({ box: { x: px, y: py - p.h / 2, w: p.w, h: p.h }, tone: toned });
    const selected = id === state.selectedNodeId;
    if (selected) classes.push("selected");
    if (isHighlighted(node)) classes.push("file-highlighted");
    if (context.has(id)) classes.push("context");
    if (unseen.has(id)) classes.push("unseen");

    const topY = py - p.h / 2;
    let cursorY = topY + 20;
    // Agents often number steps themselves ("1. Configure…"); don't number those twice.
    const step = /^\s*\d+[.)]\s/.test(node.label) ? undefined : stepNumbers.get(id);

    const title = step ? `${step}. ${node.label}` : node.label;

    const lines = titleLines(title);
    let innerContent = lines.map((line, i) => `<text class="node-title" x="${px + 12}" y="${cursorY + i * TITLE_LINE_H}">${escXml(line)}</text>`).join("");
    cursorY += (lines.length - 1) * TITLE_LINE_H;

    // Status (tasks only) or Semantic Thinking Type row
    const typeLabel = TYPE_BADGES[node.type];
    const stLabel = isTask(node) ? STATUS_LABELS[node.status] : "";
    if (node.type !== "root" && (typeLabel || stLabel)) {
      cursorY += 16;
      const combined = [typeLabel, stLabel].filter(Boolean).join("  ·  ");
      // When the agent last changed the card, so the eye finds where the work is happening now.
      const age = timeAgo(node.updatedAt, nowMs);
      innerContent += `<text class="node-status-pill svg-tone ${tone ? toneClass(tone) : ""}" x="${px + 12}" y="${cursorY}">${escXml(combined)}${age ? `<tspan class="node-age">  ·  ${escXml(age)}</tspan>` : ""}</text>`;
    }

    // Notes preview row
    const note = noteRow(node);
    note.lines.forEach((line, i) => {
      cursorY += i === 0 ? 15 : NOTE_LINE_H;
      innerContent += `<text class="node-meta-text${note.blocked ? " node-blocked-note" : ""}" x="${px + 12}" y="${cursorY}">${escXml(line)}</text>`;
    });

    // Change tally for everything this node touched (e.g. "+2 ✱1 ✓3")
    const allNodeChanges = nodeChanges(node);
    if (allNodeChanges.length > 0) {
      cursorY += 16;
      innerContent += `<text class="node-status-pill" x="${px + 12}" y="${cursorY}">${tallySvg(allNodeChanges)}</text>`;
    }

    // File chips (up to 2 shown directly on the node card), most recent first
    const files = [...node.files].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    files.slice(0, 2).forEach((f, i) => {
      cursorY += 20;
      const action = f.action;
      const name = f.path.split("/").pop() ?? "";
      const shownName = f.action === "rename" ? `${f.previousPath.split("/").pop()}→${name}` : name;
      const extraCount = i === 1 && files.length > 2 ? ` +${files.length - 2}` : "";
      const changes = touchChanges(f);
      const tallyW = fileWidth("0".repeat(tallyChanges(changes).reduce((n, [, c]) => n + String(c).length + 2, 0)));
      innerContent += `
        <rect class="node-file-chip ${toneClass(action)}" x="${px + 10}" y="${cursorY - 12}" width="${p.w - 20}" height="16"/>
        <text class="node-file-text" x="${px + 15}" y="${cursorY - 1}"><tspan class="svg-tone ${toneClass(action)}" font-weight="700">${escXml(action.charAt(0).toUpperCase())}</tspan> ${escXml(fitLine(shownName + extraCount, Math.max(60, p.w - 42 - tallyW), fileWidth))} ${tallySvg(changes)}</text>
      `;
    });

    const hiddenCards = branches.get(id);
    const expandedAttr = hiddenCards === undefined ? "" : `aria-expanded="${hiddenCards === 0}"`;
    nodeEls += `
      <g class="${classes.join(" ")}" data-node-id="${escXml(id)}" data-focus="node:${escXml(id)}" role="treeitem" tabindex="${id === focusable ? 0 : -1}" aria-level="${p.depth + 1}" aria-selected="${selected}" aria-label="${escXml(cardName(node, title))}" ${expandedAttr}>
        <title>${escXml(node.notes ? `${title}\n\n${node.notes}` : title)}</title>
        ${selected ? `<rect class="node-select-ring" x="${px - 5}" y="${topY - 5}" width="${p.w + 10}" height="${p.h + 10}"/>` : ""}
        <rect class="node-rect" x="${px}" y="${topY}" width="${p.w}" height="${p.h}"/>
        ${unseen.has(id) ? `<circle class="node-unseen-dot" cx="${px + p.w - 6}" cy="${topY + 6}" r="3.5"><title>Changed since you last looked</title></circle>` : ""}
        ${innerContent}
        ${hiddenCards === undefined ? "" : foldPillHtml({ x: px, w: p.w }, p.side ?? 1, py, hiddenCards)}
      </g>`;
  }

  for (const g of grids) {
    const p = positions.get(g.parent);
    if (!p) continue;
    const members = g.members.flatMap((id) => nodes[id] ?? []);
    const left = g.side === -1;
    edges += edgePath(edgeClass(members), p.x + OFX + (left ? 0 : p.w), p.y + OFY, g.x + OFX + (left ? g.w : 0), g.y + OFY + g.h / 2);
    gridEls += `<rect class="node-grid" x="${g.x + OFX}" y="${g.y + OFY}" width="${g.w}" height="${g.h}"/>`;
  }

  // Lines go under the cards, so they never cover a card's text; their labels stay on top.
  let flowLinksSvg = "";
  let flowLabelsSvg = "";
  for (const { link, x1, y1, cx, cy, x2, y2, label, pill } of routes) {
    const ends = `data-link="${escXml(link.id)}" data-from="${escXml(link.from)}" data-to="${escXml(link.to)}"`;
    const styleCls = link.style || "solid";
    flowLinksSvg += `
      <path class="flow-link ${escXml(styleCls)}" ${ends} marker-end="url(#flow-arrow)" d="M${x1 + OFX},${y1 + OFY} Q${cx + OFX},${cy + OFY} ${x2 + OFX},${y2 + OFY}"/>
    `;
    flowLabelsSvg += `
      <g class="flow-label" ${ends}>
        <title>${escXml(link.notes ? `${link.label}\n\n${link.notes}` : link.label)}</title>
        <rect class="flow-label-bg" x="${pill.x + OFX}" y="${pill.y + OFY}" width="${pill.w}" height="${pill.h}"/>
        <text class="flow-label-text" x="${pill.x + OFX + pill.w / 2}" y="${pill.y + OFY + pill.h / 2}">${escXml(label)}</text>
      </g>
    `;
  }

  setHtml(svgEl, `
    <defs>
      <marker id="flow-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path class="flow-arrow-head" d="M 0 1 L 10 5 L 0 9 z"/>
      </marker>
    </defs>
    <g class="scene">
      ${edges}
      ${gridEls}
      ${flowLinksSvg}
      ${nodeEls}
      ${flowLabelsSvg}
    </g>`);

  return { scene, minis: miniCards, cards: positions.size };
}

/**
 * Unfold the branches hiding a task as the agent moves on to it. Only then: folding it again sticks,
 * and so does a fold a session is opened with, which isn't the agent moving on.
 */
function followActiveTask(doc: MindmapDocument) {
  const active = latestActiveTask(doc);
  if (active && doc.id === lastActive.session && active.id !== lastActive.task) expandTo(doc, active);
  lastActive = { session: doc.id, task: active?.id };
}

/** How many cards a drawn card says it's hiding. */
const foldedCount = (id: string): number => Number(svgEl.querySelector(`.node-group[data-node-id="${CSS.escape(id)}"] .fold-pill.folded text`)?.textContent?.slice(1) ?? 0);

function openRun(run: string): void {
  openFolded(run);
  render();
}

/** Pick a card, the way clicking it does. */
function pickCard(id: string) {
  selectNode(id);
  state.activeTab = "inspector";
  state.changeKindFilter = null;
  updateTabUI();
  openSidebar();
  render();
}

function toggleFold(id: string) {
  // A branch the neuron map folded by itself, because nothing is working on it, isn't in the saved folds.
  const foldedByItself = !state.cards && !state.collapsed.has(id) && foldedCount(id) > 0;
  // And one unfolded by hand mustn't fold itself again right away.
  if (foldedByItself || state.collapsed.has(id)) openFolded(id);
  if (!foldedByItself) toggleCollapsed(id);
  render();
}

// The canvas is redrawn on every update, so its events are delegated to the <svg>, which stays.
svgEl.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const run = e.target.closest<SVGGElement>(".run-group")?.dataset.run;
  if (run) return openRun(run);
  const id = e.target.closest<SVGGElement>(".node-group")?.dataset.nodeId;
  if (id && e.target.closest(".fold-pill")) toggleFold(id);
  else if (id) pickCard(id);
  else {
    const from = e.target.closest<SVGGElement>(".flow-label")?.dataset.from;
    if (from) showNode(from);
  }
});

/** Trace a link to the cards at its ends, or clear the trace. */
function traceLink(link: SVGElement | null | undefined) {
  svgEl.querySelectorAll(".traced").forEach((el) => el.classList.remove("traced"));
  if (!link) return;
  const { from = "", to = "", link: linkId = "" } = link.dataset;
  const ends = [from, to].map((id) => `.node-group[data-node-id="${CSS.escape(id)}"]`);
  svgEl.querySelectorAll([`[data-link="${CSS.escape(linkId)}"]`, ...ends].join(",")).forEach((el) => el.classList.add("traced"));
}

svgEl.addEventListener("mouseover", (e) => {
  if (e.target instanceof Element) traceLink(e.target.closest<SVGElement>("[data-link]"));
});
svgEl.addEventListener("mouseleave", () => traceLink(null));

/** Move keyboard focus to a card, selecting it and bringing it into view. */
export function focusCard(id: string): void {
  showNode(id);
  const card = svgEl.querySelector<SVGGElement>(`[data-focus="node:${CSS.escape(id)}"]`);
  card?.focus({ preventScroll: true });
}

/** The card an arrow key leads to: Left to the parent, Right to the first child, Up and Down to siblings. */
function cardByArrow(doc: MindmapDocument, node: MindmapNode, key: string): string | undefined {
  // As drawn: the layout puts the plan above the mental model, whichever came first.
  const boxOf = (id: string) => nodeBoxes.get(id) ?? { x: 0, y: 0 };
  const drawn = (ids: readonly string[]) => ids.filter((id) => nodeBoxes.has(id)).sort((a, b) => boxOf(a).y - boxOf(b).y || boxOf(a).x - boxOf(b).x);
  // Away from the root goes to the children: rightward, or leftward on the centered layout's left side.
  const centerX = (id: string) => {
    const box = nodeBoxes.get(id);
    return box ? box.x + box.w / 2 : 0;
  };
  const onLeft = (id: string) => centerX(id) < centerX(ROOT);
  if (key === "ArrowRight" || key === "ArrowLeft") {
    const towardLeft = key === "ArrowLeft";
    if (node.type === "root") return drawn(node.children.filter((id) => onLeft(id) === towardLeft))[0];
    return onLeft(node.id) === towardLeft ? drawn(node.children)[0] : (node.parent ?? undefined);
  }
  const siblings = drawn(node.parent === null ? [] : (doc.nodes[node.parent]?.children ?? []));
  return siblings[siblings.indexOf(node.id) + (key === "ArrowDown" ? 1 : -1)];
}

svgEl.addEventListener("keydown", (e) => {
  const doc = state.currentDoc;
  if (!doc || !(e.target instanceof Element) || e.metaKey || e.ctrlKey || e.altKey) return;
  const { run, first } = e.target.closest<SVGGElement>(".run-group")?.dataset ?? {};
  if (run && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    openRun(run);
    // The run is gone, so the keyboard goes on from the first step it held.
    if (first) focusCard(first);
    return;
  }
  const node = nodeById(doc, e.target.closest<SVGGElement>(".node-group")?.dataset.nodeId ?? "");
  if (!node) return;
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
    const next = state.cards ? cardByArrow(doc, node, e.key) : cellByArrow(cellCenters, node.id, e.key);
    if (next) focusCard(next);
  } else if (e.key === "Enter" || e.key === " ") {
    pickCard(node.id);
  } else if (e.key === "-" || e.key === "+" || e.key === "=") {
    const isFolded = state.collapsed.has(node.id) || foldedCount(node.id) > 0;
    const folds = node.type !== "root" && (isFolded || node.children.some((id) => nodeBoxes.has(id)));
    if (folds && isFolded === (e.key !== "-")) toggleFold(node.id);
  } else {
    return;
  }
  e.preventDefault();
});

onFontReady(render);
