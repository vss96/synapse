/**
 * Pan/zoom math for the canvas: a camera maps scene coordinates (the laid-out tree) to the
 * viewport as `screen = scene * scale + (tx, ty)`. Pure, so it is unit-tested without a DOM.
 */

export interface Camera {
  scale: number;
  tx: number;
  ty: number;
}

export interface Size {
  w: number;
  h: number;
}

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 4;
/** Below this, card text is too small to read, so the initial view focuses a node instead of fitting. */
export const READABLE_SCALE = 0.75;

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/** Zoom by `factor`, keeping the scene point under viewport point (cx, cy) where it is. */
export function zoomAt(cam: Camera, factor: number, cx: number, cy: number): Camera {
  const scale = clampScale(cam.scale * factor);
  const k = scale / cam.scale;
  return { scale, tx: cx - (cx - cam.tx) * k, ty: cy - (cy - cam.ty) * k };
}

/** The part of a WheelEvent that decides the zoom; `deltaMode` is 0 for pixels, 1 for lines, 2 for pages. */
export interface WheelInput {
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
}

/** One wheel event never zooms by more than this factor (or its inverse). */
const MAX_WHEEL_ZOOM = Math.SQRT2;

/**
 * The zoom factor for one wheel event, proportional to how far it scrolled (the rate d3-zoom uses),
 * so a trackpad's stream of small events zooms as smoothly as a mouse wheel's notches. Trackpad
 * pinches arrive with `ctrlKey` and much smaller deltas, so they count ten times as much. Sideways
 * scrolling doesn't zoom.
 */
export function wheelZoomFactor({ deltaY, deltaMode, ctrlKey }: WheelInput): number {
  const perUnit = deltaMode === 1 ? 0.05 : deltaMode === 2 ? 1 : 0.002;
  const factor = 2 ** (-deltaY * perUnit * (ctrlKey ? 10 : 1));
  return Math.min(MAX_WHEEL_ZOOM, Math.max(1 / MAX_WHEEL_ZOOM, factor));
}

/** The scale that fits the whole scene into the viewport, never enlarging past 1. */
export function fitScale(scene: Size, view: Size): number {
  if (scene.w <= 0 || scene.h <= 0 || view.w <= 0 || view.h <= 0) return 1;
  return clampScale(Math.min(1, view.w / scene.w, view.h / scene.h));
}

/** The whole scene, centred. */
export function fitCamera(scene: Size, view: Size): Camera {
  const scale = fitScale(scene, view);
  return { scale, tx: (view.w - scene.w * scale) / 2, ty: (view.h - scene.h * scale) / 2 };
}

/** Scene point (x, y) in the middle of the viewport at `scale`. */
export function centerCamera(x: number, y: number, view: Size, scale = 1): Camera {
  const s = clampScale(scale);
  return { scale: s, tx: view.w / 2 - x * s, ty: view.h / 2 - y * s };
}

/** A rectangle in scene coordinates, from its top-left corner. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The last card of a path stays this far inside the viewport. Less than a margin: moving it further would push the rest of the path out. */
const PATH_END_MARGIN = 12;

/**
 * The camera that opens on a path of cards, ending at the one that matters most: as much of the path
 * as fits at a readable scale, with its last card always in view. So the first view shows where a
 * session started and what it's doing now, whenever both fit.
 */
export function pathCamera(path: readonly Box[], view: Size, margin = 40): Camera {
  const target = path[path.length - 1];
  if (!target) return { scale: 1, tx: 0, ty: 0 };
  const x = Math.min(...path.map((b) => b.x));
  const y = Math.min(...path.map((b) => b.y));
  const w = Math.max(...path.map((b) => b.x + b.w)) - x;
  const h = Math.max(...path.map((b) => b.y + b.h)) - y;
  const fits = Math.min(1, (view.w - 2 * margin) / w, (view.h - 2 * margin) / h);
  const scale = clampScale(Math.max(READABLE_SCALE, fits));
  const centered = centerCamera(x + w / 2, y + h / 2, view, scale);

  // How far to move along one axis, from centered, to bring the card [start, end] on screen.
  const nudge = (start: number, end: number, size: number) => {
    if (start < PATH_END_MARGIN || end - start > size - 2 * PATH_END_MARGIN) return PATH_END_MARGIN - start;
    return end > size - PATH_END_MARGIN ? size - PATH_END_MARGIN - end : 0;
  };
  const left = target.x * scale + centered.tx;
  const top = target.y * scale + centered.ty;
  return {
    scale,
    tx: centered.tx + nudge(left, left + target.w * scale, view.w),
    ty: centered.ty + nudge(top, top + target.h * scale, view.h),
  };
}

/**
 * The camera that shows `box` (e.g. the selected or highlighted cards) at least `margin` pixels
 * inside the viewport. It zooms out only as far as the box needs, zooms in only up to a readable
 * scale, and is `cam` itself when the box is already in view at such a scale.
 */
export function revealCamera(cam: Camera, box: Box, view: Size, margin = 40): Camera {
  const room = { w: view.w - 2 * margin, h: view.h - 2 * margin };
  if (box.w <= 0 || box.h <= 0 || room.w <= 0 || room.h <= 0) return cam;
  const fits = clampScale(Math.min(room.w / box.w, room.h / box.h));
  const scale = Math.min(fits, Math.max(cam.scale, Math.min(READABLE_SCALE, fits)));
  const left = box.x * cam.scale + cam.tx;
  const top = box.y * cam.scale + cam.ty;
  const inView =
    left >= margin && top >= margin && left + box.w * cam.scale <= view.w - margin && top + box.h * cam.scale <= view.h - margin;
  if (scale === cam.scale && inView) return cam;
  return centerCamera(box.x + box.w / 2, box.y + box.h / 2, view, scale);
}

/** Cards keep this far from a panel floating over the canvas, and from the edges when moved clear of one. */
const COVER_GAP = 8;

/**
 * `cam`, panned as little as possible so that none of `boxes` is under a panel floating over the
 * canvas, without pushing any of them off it. `coversAt` gives the panels, in view pixels, for a
 * camera: panning can bring one up or take it away. A card with no room to get clear stays where
 * it is, and of several as many as possible are cleared.
 */
export function clearCovers(cam: Camera, boxes: readonly Box[], view: Size, coversAt: (cam: Camera) => readonly Box[]): Camera {
  const onScreen = (b: Box, c: Camera): Box => ({ x: b.x * c.scale + c.tx, y: b.y * c.scale + c.ty, w: b.w * c.scale, h: b.h * c.scale });
  const under = (b: Box, cover: Box) =>
    b.x < cover.x + cover.w + COVER_GAP && b.x + b.w > cover.x - COVER_GAP && b.y < cover.y + cover.h + COVER_GAP && b.y + b.h > cover.y - COVER_GAP;
  const covered = (c: Camera) => {
    const covers = coversAt(c);
    return boxes.filter((b) => covers.some((cover) => under(onScreen(b, c), cover)));
  };
  const hidden = covered(cam);
  if (hidden.length === 0) return cam;

  const shown = boxes.map((b) => onScreen(b, cam));
  const left = Math.min(...shown.map((b) => b.x));
  const top = Math.min(...shown.map((b) => b.y));
  const all = { x: left, y: top, w: Math.max(...shown.map((b) => b.x + b.w)) - left, h: Math.max(...shown.map((b) => b.y + b.h)) - top };

  // The moves worth trying: each one puts a hidden card (or all of them) just past one side of a panel.
  const covers = coversAt(cam);
  const moving = [...hidden.map((b) => onScreen(b, cam)), all];
  const shifts = (start: "x" | "y", length: "w" | "h") => {
    const inside = (d: number) => d === 0 || (all[start] + d >= COVER_GAP && all[start] + all[length] + d <= view[length] - COVER_GAP);
    const past = covers.flatMap((cover) =>
      moving.flatMap((b) => [cover[start] - COVER_GAP - (b[start] + b[length]), cover[start] + cover[length] + COVER_GAP - b[start]]),
    );
    return [...new Set([0, ...past])].filter(inside);
  };

  let best = { cam, hidden: hidden.length, distance: 0 };
  const down = shifts("y", "h");
  for (const dx of shifts("x", "w")) {
    for (const dy of down) {
      const next = { ...cam, tx: cam.tx + dx, ty: cam.ty + dy };
      const count = covered(next).length;
      const distance = Math.abs(dx) + Math.abs(dy);
      if (count < best.hidden || (count === best.hidden && distance < best.distance)) best = { cam: next, hidden: count, distance };
    }
  }
  return best.cam;
}
