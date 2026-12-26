/** The map's camera: pan, zoom, and bringing cards into view. */

import { isTask } from "../src/model/kinds.js";
import type { MindmapDocument } from "../src/model/schema.js";
import {
  READABLE_SCALE,
  centerCamera,
  clearCovers,
  fitCamera,
  fitScale,
  pathCamera,
  revealCamera,
  wheelZoomFactor,
  zoomAt,
  type Box,
  type Camera,
  type Size,
} from "./camera.js";
import { expandTo } from "./collapse.js";
import { byId, query, shortcutBlocked } from "./dom.js";
import { remember, remembered } from "./panels.js";
import { ROOT, ancestors, latestActiveTask, subtree, type ViewMode } from "./layout.js";
import { isHighlighted, nodeById, render, selectNode, state } from "./state.js";

// View Mode Switcher (Split / Plan / HLD)
export function setViewMode(mode: ViewMode): void {
  state.handoff = false;
  state.viewMode = mode;
  document.querySelectorAll<HTMLElement>("#view-switcher button").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === state.viewMode);
    b.setAttribute("aria-pressed", String(b.dataset.mode === state.viewMode));
  });
  requestFreshView();
  render();
}

/** Leave a finished session's handoff for its map. The caller redraws. */
export function showMap(): void {
  if (!state.handoff) return;
  state.handoff = false;
  requestFreshView(); // it was hidden, so its camera has nothing to go on
}

/** Select a node picked in the sidebar and bring it into view, switching to the split view if this view hides it. */
export function showNode(id: string): void {
  showMap();
  selectNode(id);
  const node = state.currentDoc && nodeById(state.currentDoc, id);
  if (state.currentDoc && node) expandTo(state.currentDoc, node);
  render();
  if (!nodeBoxes.has(id) && state.viewMode !== "all") setViewMode("all");
  revealNodes([id]);
}

const viewport = byId("viewport");
export const svgEl = byId("svg", SVGSVGElement);
/** The find box and the view switcher, over the top of the map. */
const topPanels = query(".map-top");

/** Zoomed out past this, the neuron style leaves out its finest detail. */
const FAR_SCALE = 0.5;

let camera: Camera = { scale: 1, tx: 0, ty: 0 };
let renderedCamera: Camera | null = null;
let cameraAnim: Animation | null = null;
/** The pointer dragging the canvas, if one is. */
let panning: number | null = null;
let startX = 0, startY = 0, startTx = 0, startTy = 0;
/** Size of the laid-out tree and the box of each visible card, in scene coordinates. */
let sceneSize: Size = { w: 0, h: 0 };
export const nodeBoxes = new Map<string, Box>();
/** Set when a session or view is opened, so the next render picks a fresh camera. */
let viewPending = true;
let lastActiveId: string | null = null;

export function setSceneSize(size: Size): void {
  sceneSize = size;
}

/** Ask for a fresh camera on the next render: a new session or view is opening. */
export function requestFreshView(): void {
  viewPending = true;
}

/**
 * Move the camera only for a new session or view, or when the agent moves on to another task;
 * otherwise live updates and clicks keep whatever the user panned to.
 */
export function placeCamera(doc: MindmapDocument): void {
  // Any view's task, not the drawn one: folding its branch away isn't the agent moving on.
  const active = latestActiveTask(doc)?.id ?? null;
  const follow = !viewPending && active !== lastActiveId;
  if (viewPending || active !== lastActiveId) {
    // Measure now: the canvas may have just come back from behind the overview, before any resize was observed.
    fitAboveOverlays();
    initialView();
  }
  viewPending = false;
  lastActiveId = active;
  applyTransform(follow);
}

/** Told where the camera is, the size it fills (above the bottom controls) and the whole canvas's. */
type CameraListener = (camera: Camera, view: Size, canvas: Size) => void;
let cameraListener: CameraListener = () => {};

export function onCameraChange(listener: CameraListener): void {
  cameraListener = listener;
}

/** The panel over the canvas that a camera would bring up, if any, in view pixels. */
type Cover = (camera: Camera, view: Size, canvas: Size) => Box | null;
let coverAt: Cover = () => null;

export function setCover(cover: Cover): void {
  coverAt = cover;
}

const canvasSize = (): Size => ({ w: viewport.clientWidth, h: viewport.clientHeight });

/** `next`, moved if need be so that the find box, the view switcher and the minimap hide none of these cards. */
function clearOfPanels(next: Camera, boxes: readonly Box[]): Camera {
  const view = viewSize();
  const canvas = canvasSize();
  // Each one's offset is from the row they're in, which is positioned on the canvas.
  const top = [...topPanels.children].flatMap((el) =>
    el instanceof HTMLElement ? [{ x: topPanels.offsetLeft + el.offsetLeft, y: topPanels.offsetTop + el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }] : [],
  );
  return clearCovers(next, boxes, view, (c) => [...top, coverAt(c, view, canvas)].flatMap((box) => (box && box.w > 0 ? [box] : [])));
}

function applyTransform(animate = false) {
  const { scale, tx, ty } = camera;
  const prev = renderedCamera;
  cameraAnim?.cancel();
  cameraAnim = null;
  // Measured before the scene changes, so panning doesn't make the browser lay the page out twice.
  const view = viewSize();
  const canvas = canvasSize();
  const scene = svgEl.querySelector(".scene");
  scene?.setAttribute("transform", `translate(${tx} ${ty}) scale(${scale})`);
  svgEl.classList.toggle("far", scale < FAR_SCALE);
  cameraListener(camera, view, canvas);
  const moved = prev !== null && (Math.abs(prev.tx - tx) > 0.5 || Math.abs(prev.ty - ty) > 0.5 || Math.abs(prev.scale - scale) > 0.002);
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (animate && moved && scene && typeof scene.animate === "function" && !reduced) {
    cameraAnim = scene.animate(
      [
        { transform: `translate(${prev.tx}px, ${prev.ty}px) scale(${prev.scale})` },
        { transform: `translate(${tx}px, ${ty}px) scale(${scale})` },
      ],
      { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    cameraAnim.finished.catch(() => {});
    cameraAnim.onfinish = () => {
      cameraAnim = null;
    };
  }
  renderedCamera = { ...camera };
}

/** Put scene point (x, y) in the middle of the view, at the same zoom. */
export function moveView(x: number, y: number): void {
  camera = centerCamera(x, y, viewSize(), camera.scale);
  applyTransform();
}

function viewSize(): Size {
  const r = svgEl.getBoundingClientRect();
  return { w: r.width, h: r.height };
}

/** The task the agent is working on (latest updated in progress) if it is in this view, else the root. */
function activeNodeId(doc: MindmapDocument): string {
  const active = Object.values(doc.nodes)
    .filter((n) => isTask(n) && n.status === "in_progress" && nodeBoxes.has(n.id))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  return active?.id ?? ROOT;
}

function focusActive(animate = false) {
  if (!state.currentDoc) return;
  const id = activeNodeId(state.currentDoc);
  const box = nodeBoxes.get(id);
  const view = viewSize();
  // With no active task, keep the root at the left edge so its branches fill the view; centered, they grow both ways.
  const atLeftEdge = id === ROOT && !(state.cards && state.centered);
  if (box) camera = centerCamera(atLeftEdge ? box.x - 40 + view.w / 2 : box.x + box.w / 2, box.y + box.h / 2, view);
  applyTransform(animate);
}

/** The session's title, or its root card, if any of it is on screen: it's what tells you where you are. */
function titleOnScreen({ scale, tx, ty }: Camera): Box[] {
  const box = nodeBoxes.get(ROOT);
  if (!box) return [];
  const view = viewSize();
  const [x, y] = [box.x * scale + tx, box.y * scale + ty];
  return x + box.w * scale > 0 && y + box.h * scale > 0 && x < view.w && y < view.h ? [box] : [];
}

function fitView(animate = false) {
  const view = viewSize();
  camera = fitCamera(sceneSize, view);
  if (clearOfPanels(camera, titleOnScreen(camera)) !== camera) {
    // The title would be under the panels at the top, so fit the map below them.
    const top = topPanels.offsetTop + topPanels.offsetHeight;
    const below = fitCamera(sceneSize, { w: view.w, h: view.h - top });
    camera = { ...below, ty: below.ty + top };
  }
  applyTransform(animate);
}

/**
 * Fit the whole map when it is readable that way. Otherwise frame the way from the root to the active
 * task or, with none, as much of the map as is readable with the root in view.
 */
function initialView() {
  const doc = state.currentDoc;
  if (fitScale(sceneSize, viewSize()) >= READABLE_SCALE) return fitView();
  const active = doc && nodeById(doc, activeNodeId(doc));
  if (!doc || !active) return focusActive();
  if (active.type === "root") {
    const root = nodeBoxes.get(ROOT);
    if (!root) return focusActive();
    camera = clearOfPanels(pathCamera([{ x: 0, y: 0, ...sceneSize }, root], viewSize()), [root]);
    return applyTransform();
  }
  const path = [...ancestors(doc, active), active].flatMap((n) => nodeBoxes.get(n.id) ?? []);
  const whole = pathCamera(path, viewSize());
  camera = clearOfPanels(whole, [...titleOnScreen(whole), ...path.slice(-1)]); // the active task, at its end
  applyTransform();
}

/** Move the camera, if needed, to show these cards (the ones drawn in the current view). */
export function revealNodes(ids: readonly string[]): void {
  const boxes = ids.flatMap((id) => nodeBoxes.get(id) ?? []);
  if (boxes.length === 0) return;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const w = Math.max(...boxes.map((b) => b.x + b.w)) - x;
  const h = Math.max(...boxes.map((b) => b.y + b.h)) - y;
  camera = clearOfPanels(revealCamera(camera, { x, y, w, h }, viewSize()), boxes);
  applyTransform(true);
}

export function revealHighlighted(): void {
  if (state.currentDoc) revealNodes(Object.values(state.currentDoc.nodes).filter(isHighlighted).map((n) => n.id));
}

/**
 * Show the selected card and the branch under it: all of it if it's readable that way, else as much as
 * is, with the card in view. A card hidden by a fold or by this view is brought back first.
 */
export function zoomToSelection(): void {
  const doc = state.currentDoc;
  const node = doc && nodeById(doc, state.selectedNodeId);
  if (!doc || !node) return;
  if (!nodeBoxes.has(node.id)) showNode(node.id);
  const card = nodeBoxes.get(node.id);
  if (!card) return;
  camera = pathCamera([...subtree(doc, node).flatMap((n) => nodeBoxes.get(n.id) ?? []), card], viewSize());
  applyTransform(true);
}

// By position, not character: Shift+1 types a different character on each keyboard layout.
document.addEventListener("keydown", (e) => {
  if (!e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || state.overview || state.handoff || !state.currentDoc || shortcutBlocked(e)) return;
  if (e.code === "Digit1") fitView(true);
  else if (e.code === "Digit2") zoomToSelection();
  else return;
  e.preventDefault();
});

function zoomFromCenter(factor: number) {
  const { w, h } = viewSize();
  camera = zoomAt(camera, factor, w / 2, h / 2);
  applyTransform(true);
}

const CENTERED_KEY = "synapse.centered";
const layoutBtn = byId("layout-btn");
state.centered = remembered(CENTERED_KEY) === "1";

function updateLayoutButton() {
  layoutBtn.setAttribute("aria-pressed", String(state.centered));
  layoutBtn.title = state.centered ? "Grow every branch to the right of the root" : "Put the root in the middle, with branches on both sides";
}
updateLayoutButton();

layoutBtn.onclick = () => {
  state.centered = !state.centered;
  remember(CENTERED_KEY, state.centered);
  updateLayoutButton();
  requestFreshView();
  render();
};

const CARDS_KEY = "synapse.cards";
const styleBtn = byId("style-btn");
state.cards = remembered(CARDS_KEY) === "1";

function updateStyleButton() {
  document.body.classList.toggle("cards-map", state.cards); // for the legend
  styleBtn.setAttribute("aria-pressed", String(state.cards));
  styleBtn.title = state.cards ? "Draw the map as neurons" : "Draw the map as cards, with every note and file on them";
  layoutBtn.hidden = !state.cards; // only cards grow from a root
}
updateStyleButton();

styleBtn.onclick = () => {
  state.cards = !state.cards;
  remember(CARDS_KEY, state.cards);
  updateStyleButton();
  requestFreshView();
  render();
};

byId("zoom-in").onclick = () => zoomFromCenter(1.2);
byId("zoom-out").onclick = () => zoomFromCenter(1 / 1.2);
byId("zoom-fit").onclick = () => fitView(true);
byId("zoom-focus").onclick = () => focusActive(true);

// End #svg above the bottom overlays (legend, zoom controls) so fitting and centering use the
// unobstructed area; panned content still shows beneath them because #svg doesn't clip.
const bottomOverlays = query(".canvas-bottom");
const fitAboveOverlays = () => {
  svgEl.style.height = `${Math.max(0, bottomOverlays.offsetTop - 8)}px`;
};
fitAboveOverlays(); // now, not only when observed: the first view is measured against this size
const overlayObserver = new ResizeObserver(() => {
  fitAboveOverlays();
  applyTransform(); // the camera stays, but what it shows has changed
});
[viewport, bottomOverlays].forEach((el) => overlayObserver.observe(el));

// Pointer events, so touch and pen pan the canvas too. Capture keeps the drag going outside it. Only the
// pointer that started a drag moves it, or a second finger would make the canvas jump between the two.
viewport.addEventListener("pointerdown", (e) => {
  if (panning !== null || (e.target instanceof Element && e.target.closest(".node-group, .run-group, .flow-label, .canvas-bottom, .map-top > *, .minimap"))) return;
  panning = e.pointerId;
  startX = e.clientX; startY = e.clientY;
  startTx = camera.tx; startTy = camera.ty;
  viewport.setPointerCapture(e.pointerId);
});
viewport.addEventListener("pointermove", (e) => {
  if (e.pointerId !== panning) return;
  camera = { ...camera, tx: startTx + (e.clientX - startX), ty: startTy + (e.clientY - startY) };
  applyTransform();
});
const stopPanning = (e: PointerEvent) => {
  if (e.pointerId === panning) panning = null;
};
viewport.addEventListener("pointerup", stopPanning);
viewport.addEventListener("pointercancel", stopPanning);

// Zoom around the cursor, so whatever is under it stays put.
viewport.addEventListener("wheel", (e) => {
  e.preventDefault();
  const r = svgEl.getBoundingClientRect();
  camera = zoomAt(camera, wheelZoomFactor(e), e.clientX - r.left, e.clientY - r.top);
  applyTransform();
}, { passive: false });
