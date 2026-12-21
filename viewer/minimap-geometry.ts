/**
 * The minimap's math: the scene drawn small in a panel, the outline of what the canvas shows, and
 * the way back from a point in the panel to the scene. Pure, so it is unit-tested without a DOM.
 */

import type { Box, Camera, Size } from "./camera.js";

/** The largest drawing: with the panel's border, 180 by 120 pixels. */
export const MINIMAP_MAX: Size = { w: 178, h: 118 };
/** How far the panel sits from the canvas's top and right edges; index.html places it there. */
const INSET = 12;
/** A very wide or very tall map keeps its proportions, inside a panel big enough to click beside its close button. */
const MINIMAP_MIN = 72;
/** The smallest outline, so a far zoomed-in view doesn't shrink to nothing. */
const MIN_OUTLINE = 4;
/** Narrower, the panel would run into the find box; shorter, it would take too much of the map. */
const ROOMY: Size = { w: 540, h: 340 };

/** Scene coordinates map to panel pixels as `mini = scene * scale + (ox, oy)`; (w, h) is the panel's size. */
export interface MiniMap extends Size {
  scale: number;
  ox: number;
  oy: number;
  scene: Size;
}

export function miniMap(scene: Size): MiniMap {
  const scale = scene.w > 0 && scene.h > 0 ? Math.min(MINIMAP_MAX.w / scene.w, MINIMAP_MAX.h / scene.h) : 0;
  const w = Math.max(MINIMAP_MIN, scene.w * scale);
  const h = Math.max(MINIMAP_MIN, scene.h * scale);
  return { scale, w, h, ox: (w - scene.w * scale) / 2, oy: (h - scene.h * scale) / 2, scene };
}

/** Where the panel is on a canvas `view` wide, its border included. */
export function panelBox(map: MiniMap, view: Size): Box {
  return { x: view.w - INSET - (map.w + 2), y: INSET, w: map.w + 2, h: map.h + 2 };
}

export function toMini(map: MiniMap, box: Box): Box {
  return { x: box.x * map.scale + map.ox, y: box.y * map.scale + map.oy, w: box.w * map.scale, h: box.h * map.scale };
}

/** The part of the scene the canvas shows. */
export function visibleBox({ scale, tx, ty }: Camera, view: Size): Box {
  return { x: -tx / scale, y: -ty / scale, w: view.w / scale, h: view.h / scale };
}

/** The outline of the view, cut to the panel. Panned right off the map, it stays at the edge on that side. */
export function viewOutline(map: MiniMap, camera: Camera, view: Size): Box {
  const box = toMini(map, visibleBox(camera, view));
  // A pixel inside the panel, so the outline's stroke isn't cut in half.
  const span = (start: number, length: number, size: number) => {
    const from = Math.min(Math.max(start, 1), size - 1 - MIN_OUTLINE);
    return { from, length: Math.max(MIN_OUTLINE, Math.min(start + length, size - 1) - from) };
  };
  const across = span(box.x, box.w, map.w);
  const down = span(box.y, box.h, map.h);
  return { x: across.from, y: down.from, w: across.length, h: down.length };
}

/** The scene point at a panel point. Outside the drawing it stops at the map's edge. */
export function fromMini(map: MiniMap, x: number, y: number): { x: number; y: number } {
  const within = (v: number, max: number) => Math.min(max, Math.max(0, v));
  if (map.scale === 0) return { x: 0, y: 0 };
  return { x: within((x - map.ox) / map.scale, map.scene.w), y: within((y - map.oy) / map.scale, map.scene.h) };
}

/**
 * Where the middle of the view is from a point a drag starts on: grabbing the outline moves it from
 * where it is, while pressing anywhere else brings the view's middle to the pointer.
 */
export function grabOffset(point: { x: number; y: number }, camera: Camera, view: Size): { x: number; y: number } {
  const { x, y, w, h } = visibleBox(camera, view);
  const inside = point.x >= x && point.x <= x + w && point.y >= y && point.y <= y + h;
  return inside ? { x: x + w / 2 - point.x, y: y + h / 2 - point.y } : { x: 0, y: 0 };
}

/** The box around all of `boxes`, or null without any. */
export function boundsOf(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/** Whether any of `box` is off the canvas, by more than a rounding error. */
export function outOfView(box: Box, camera: Camera, view: Size): boolean {
  const seen = visibleBox(camera, view);
  const slack = 1 / camera.scale;
  return (
    box.x < seen.x - slack || box.y < seen.y - slack || box.x + box.w > seen.x + seen.w + slack || box.y + box.h > seen.y + seen.h + slack
  );
}

/**
 * Whether the canvas has room for a minimap. It asks about the whole canvas, not the part above the
 * bottom controls: the button that brings the minimap back is one of those controls, so showing it
 * could change that part's height, and with it the answer, over and over.
 */
export function roomForMinimap(canvas: Size): boolean {
  return canvas.w >= ROOMY.w && canvas.h >= ROOMY.h;
}

/** Whether the panel stays clear of the bottom controls, given the part of the canvas above them. */
export function fitsAboveControls(view: Size): boolean {
  return view.h >= MINIMAP_MAX.h + 40;
}
