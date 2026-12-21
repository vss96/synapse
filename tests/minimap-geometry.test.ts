import { describe, expect, it } from "bun:test";
import {
  MINIMAP_MAX,
  boundsOf,
  fitsAboveControls,
  fromMini,
  grabOffset,
  miniMap,
  outOfView,
  panelBox,
  roomForMinimap,
  toMini,
  viewOutline,
  visibleBox,
} from "../viewer/minimap-geometry.js";

const view = { w: 800, h: 600 };
/** A 3560 x 1580 scene: drawn at a twentieth, 178 x 79. */
const map = miniMap({ w: 3560, h: 1580 });

describe("miniMap", () => {
  it("keeps the map's proportions within the largest size", () => {
    expect(map).toMatchObject({ scale: 0.05, w: 178, h: 79, ox: 0, oy: 0 });
    const tall = miniMap({ w: 1770, h: 2360 });
    expect(tall.w).toBeCloseTo(88.5);
    expect(tall).toMatchObject({ h: MINIMAP_MAX.h, scale: 0.05 });
  });

  it("centers a very thin map in a panel still big enough to click", () => {
    const column = miniMap({ w: 400, h: 2360 });
    expect(column.w).toBe(72);
    expect(column.h).toBe(118);
    expect(column.ox).toBeCloseTo((72 - 20) / 2);
    expect(toMini(column, { x: 0, y: 0, w: 400, h: 100 }).w).toBeCloseTo(20);
  });

  it("draws nothing to scale for an empty scene", () => {
    expect(miniMap({ w: 0, h: 0 }).scale).toBe(0);
    expect(fromMini(miniMap({ w: 0, h: 0 }), 10, 10)).toEqual({ x: 0, y: 0 });
  });
});

describe("panelBox", () => {
  it("is the panel with its border, 12px in from the canvas's top right", () => {
    expect(panelBox(map, view)).toEqual({ x: 608, y: 12, w: 180, h: 81 });
  });
});

describe("the view in the minimap", () => {
  it("is what the camera shows of the scene", () => {
    expect(visibleBox({ scale: 2, tx: -100, ty: -40 }, view)).toEqual({ x: 50, y: 20, w: 400, h: 300 });
    expect(viewOutline(map, { scale: 1, tx: -1000, ty: -100 }, view)).toEqual({ x: 50, y: 5, w: 40, h: 30 });
  });

  it("is cut to the panel, and stays at the edge when panned off the map", () => {
    expect(viewOutline(map, { scale: 1, tx: 200, ty: 0 }, view)).toEqual({ x: 1, y: 1, w: 29, h: 29 });
    const gone = viewOutline(map, { scale: 1, tx: -90_000, ty: 90_000 }, view);
    expect(gone).toEqual({ x: map.w - 5, y: 1, w: 4, h: 4 });
  });

  it("goes back from a point in the panel to the scene, stopping at the map's edges", () => {
    expect(fromMini(map, 89, 39.5)).toEqual({ x: 1780, y: 790 });
    expect(fromMini(map, -50, 500)).toEqual({ x: 0, y: 1580 });
    const card = { x: 700, y: 300, w: 235, h: 60 };
    const mini = toMini(map, card);
    expect(fromMini(map, mini.x, mini.y).x).toBeCloseTo(card.x);
  });

  it("is held where it was grabbed, and otherwise centers on the pointer", () => {
    const camera = { scale: 1, tx: -1000, ty: 0 };
    expect(grabOffset({ x: 1100, y: 100 }, camera, view)).toEqual({ x: 300, y: 200 });
    expect(grabOffset({ x: 100, y: 100 }, camera, view)).toEqual({ x: 0, y: 0 });
  });
});

describe("when there's a minimap", () => {
  const bounds = boundsOf([
    { x: 80, y: 80, w: 200, h: 100 },
    { x: 400, y: 300, w: 200, h: 100 },
  ]);

  it("measures the cards", () => {
    expect(bounds).toEqual({ x: 80, y: 80, w: 520, h: 320 });
    expect(boundsOf([])).toBeNull();
  });

  it("is only while part of the map is out of view", () => {
    if (!bounds) throw new Error("no bounds");
    expect(outOfView(bounds, { scale: 1, tx: 0, ty: 0 }, view)).toBe(false);
    // Flush against the edge, give or take a rounding error, is still in view.
    expect(outOfView(bounds, { scale: 1, tx: -80.5, ty: 0 }, view)).toBe(false);
    expect(outOfView(bounds, { scale: 1, tx: -90, ty: 0 }, view)).toBe(true);
    expect(outOfView(bounds, { scale: 2, tx: 0, ty: 0 }, view)).toBe(true);
  });

  it("needs a canvas with room for it, clear of the controls", () => {
    expect(roomForMinimap({ w: 810, h: 700 })).toBe(true);
    expect(roomForMinimap({ w: 390, h: 700 })).toBe(false);
    expect(roomForMinimap({ w: 810, h: 250 })).toBe(false);
    expect(fitsAboveControls({ w: 810, h: 600 })).toBe(true);
    expect(fitsAboveControls({ w: 810, h: 120 })).toBe(false);
  });
});
