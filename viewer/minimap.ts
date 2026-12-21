/**
 * The minimap: the whole map drawn small at the top right of the canvas, with the part in view
 * outlined. Click or drag in it to move there. It is for the mouse: the keyboard already moves from
 * card to card, so it is hidden from assistive technology and has no tab stop.
 */

import type { Box, Camera, Size } from "./camera.js";
import { moveView, onCameraChange } from "./canvas.js";
import { byId, setHtml } from "./dom.js";
import {
  boundsOf,
  fitsAboveControls,
  fromMini,
  grabOffset,
  miniMap,
  outOfView,
  roomForMinimap,
  toMini,
  viewOutline,
} from "./minimap-geometry.js";
import { remember, remembered } from "./panels.js";

/** A card as the minimap draws it: where it is in the scene, and its tone class ("" when neutral). */
export interface MiniCard {
  box: Box;
  tone: string;
}

const CLOSED_KEY = "synapse.minimapClosed";
const panel = byId("minimap");
const drawing = byId("minimap-svg", SVGSVGElement);
const cardLayer = byId("minimap-cards", SVGElement);
const outline = byId("minimap-view", SVGElement);
const closeBtn = byId("minimap-close");
const showBtn = byId("minimap-btn");

let closed = remembered(CLOSED_KEY) === "1";
let map = miniMap({ w: 0, h: 0 });
/** The box around the cards: the scene's margins going out of view don't count. */
let cardBounds: Box | null = null;
let camera: Camera = { scale: 1, tx: 0, ty: 0 };
let view: Size = { w: 0, h: 0 };
let canvas: Size = { w: 0, h: 0 };
/** The pointer dragging in the minimap, if one is, and where it holds the view (see grabOffset). */
let drag: { pointer: number; dx: number; dy: number } | null = null;

/** Show or hide the panel and move its outline. Runs on every camera move, so it leaves the cards alone. */
function update() {
  const roomy = roomForMinimap(canvas);
  showBtn.hidden = !closed || !roomy;
  // Mid-drag it stays even once everything is in view, rather than vanish from under the pointer.
  const wanted =
    cardBounds !== null && !closed && roomy && fitsAboveControls(view) && (drag !== null || outOfView(cardBounds, camera, view));
  panel.hidden = !wanted;
  if (!wanted) return;
  const { x, y, w, h } = viewOutline(map, camera, view);
  outline.setAttribute("x", String(x));
  outline.setAttribute("y", String(y));
  outline.setAttribute("width", String(w));
  outline.setAttribute("height", String(h));
}

/** Redraw the cards, after the canvas has drawn them; none clears the minimap. */
export function drawMinimap(scene: Size, cards: readonly MiniCard[]): void {
  map = miniMap(scene);
  cardBounds = boundsOf(cards.map((c) => c.box));
  drawing.setAttribute("width", String(map.w));
  drawing.setAttribute("height", String(map.h));
  setHtml(
    cardLayer,
    cards
      .map(({ box, tone }) => {
        const { x, y, w, h } = toMini(map, box);
        return `<rect class="minimap-card ${tone}" x="${x}" y="${y}" width="${Math.max(1, w)}" height="${Math.max(1, h)}"/>`;
      })
      .join(""),
  );
  update();
}

onCameraChange((nextCamera, nextView, nextCanvas) => {
  camera = nextCamera;
  view = nextView;
  canvas = nextCanvas;
  update();
});

function setClosed(next: boolean) {
  closed = next;
  remember(CLOSED_KEY, closed);
  update();
}

closeBtn.onclick = () => setClosed(true);
showBtn.onclick = () => setClosed(false);

/** The scene point under the pointer. */
function scenePoint(e: PointerEvent) {
  const r = drawing.getBoundingClientRect();
  return fromMini(map, e.clientX - r.left, e.clientY - r.top);
}

// Pointer events and capture, as on the canvas: one pointer drags, and it may leave the panel. The
// canvas ignores presses in here (canvas.ts), so it doesn't pan at the same time.
panel.addEventListener("pointerdown", (e) => {
  e.preventDefault(); // keyboard focus stays on the card it was on
  if (drag || e.button !== 0 || e.target === closeBtn) return;
  const point = scenePoint(e);
  const offset = grabOffset(point, camera, view);
  drag = { pointer: e.pointerId, dx: offset.x, dy: offset.y };
  panel.setPointerCapture(e.pointerId);
  moveView(point.x + drag.dx, point.y + drag.dy);
});
panel.addEventListener("pointermove", (e) => {
  if (e.pointerId !== drag?.pointer) return;
  const point = scenePoint(e);
  moveView(point.x + drag.dx, point.y + drag.dy);
});
const stopDragging = (e: PointerEvent) => {
  if (e.pointerId !== drag?.pointer) return;
  drag = null;
  update();
};
// Capture is also lost when the panel is hidden mid-drag (another session opens), with no pointerup.
for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) panel.addEventListener(type, stopDragging);

// Scrolling over the minimap does nothing: zooming around a point hidden behind it would be a surprise.
panel.addEventListener("wheel", (e) => {
  e.preventDefault();
  e.stopPropagation();
}, { passive: false });
