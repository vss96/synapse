import { describe, expect, it } from "bun:test";
import {
  MAX_SCALE,
  MIN_SCALE,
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
} from "../viewer/camera.js";

const toScreen = (cam: Camera, x: number, y: number) => ({ x: x * cam.scale + cam.tx, y: y * cam.scale + cam.ty });

describe("viewer camera", () => {
  it("zooms around the given point instead of the top-left corner", () => {
    const cam = { scale: 0.5, tx: 40, ty: -20 };
    // The scene point currently under (300, 200) must stay under it.
    const scene = { x: (300 - cam.tx) / cam.scale, y: (200 - cam.ty) / cam.scale };
    for (const factor of [1.2, 1 / 1.2, 3]) {
      const next = zoomAt(cam, factor, 300, 200);
      const p = toScreen(next, scene.x, scene.y);
      expect(p.x).toBeCloseTo(300);
      expect(p.y).toBeCloseTo(200);
    }
  });

  it("clamps zoom and keeps the anchor at the limit", () => {
    expect(zoomAt({ scale: 3, tx: 0, ty: 0 }, 10, 0, 0).scale).toBe(MAX_SCALE);
    expect(zoomAt({ scale: 0.1, tx: 0, ty: 0 }, 0.01, 0, 0).scale).toBe(MIN_SCALE);
  });

  describe("wheel zoom", () => {
    const px = (deltaY: number, ctrlKey = false) => wheelZoomFactor({ deltaY, deltaMode: 0, ctrlKey });

    it("zooms out on scroll down and in on scroll up, and not at all on sideways scrolling", () => {
      expect(px(100)).toBeLessThan(1);
      expect(px(-100)).toBeGreaterThan(1);
      expect(px(0)).toBe(1);
    });

    it("follows how far the wheel moved, so many small trackpad events add up to one big one", () => {
      expect(px(4) ** 25).toBeCloseTo(px(100));
      expect(px(4)).toBeGreaterThan(0.99); // one trackpad event barely zooms
    });

    it("zooms a mouse wheel notch by a noticeable but modest step, in pixels or lines", () => {
      for (const notch of [px(100), wheelZoomFactor({ deltaY: 3, deltaMode: 1, ctrlKey: false })]) {
        expect(notch).toBeGreaterThan(0.75);
        expect(notch).toBeLessThan(0.95);
      }
    });

    it("counts a pinch (ctrlKey) more, but caps any single event", () => {
      expect(px(5, true)).toBeLessThan(px(5));
      expect(px(10_000)).toBeCloseTo(Math.SQRT1_2);
      expect(px(-100, true)).toBeCloseTo(Math.SQRT2);
      expect(wheelZoomFactor({ deltaY: 1, deltaMode: 2, ctrlKey: false })).toBeCloseTo(Math.SQRT1_2);
    });
  });

  it("fits the whole scene, centred, without enlarging small scenes", () => {
    const view = { w: 800, h: 600 };
    const big = fitCamera({ w: 1600, h: 600 }, view);
    expect(big.scale).toBe(0.5);
    expect(toScreen(big, 800, 300)).toEqual({ x: 400, y: 300 });
    expect(fitScale({ w: 200, h: 100 }, view)).toBe(1);
    expect(fitScale({ w: 200, h: 100 }, { w: 0, h: 0 })).toBe(1);
  });

  it("centres a scene point in the viewport", () => {
    const cam = centerCamera(1000, 50, { w: 400, h: 300 });
    expect(cam.scale).toBe(1);
    expect(toScreen(cam, 1000, 50)).toEqual({ x: 200, y: 150 });
  });

  describe("revealing cards", () => {
    const view = { w: 800, h: 600 };
    const card: Box = { x: 1000, y: 2000, w: 235, h: 100 };
    const onScreen = (cam: Camera, b: Box, margin = 40) => {
      const tl = toScreen(cam, b.x, b.y);
      const br = toScreen(cam, b.x + b.w, b.y + b.h);
      return tl.x >= margin - 1e-9 && tl.y >= margin - 1e-9 && br.x <= view.w - margin + 1e-9 && br.y <= view.h - margin + 1e-9;
    };

    it("leaves the camera alone when the card is already in view", () => {
      const cam = centerCamera(card.x + 100, card.y + 50, view);
      expect(revealCamera(cam, card, view)).toBe(cam);
    });

    it("pans to an off-screen card without changing the zoom", () => {
      const cam = { scale: 1.5, tx: 0, ty: 0 };
      const next = revealCamera(cam, card, view);
      expect(next.scale).toBe(1.5);
      expect(onScreen(next, card)).toBe(true);
    });

    it("zooms in from an unreadable scale, but only to a readable one", () => {
      const cam = fitCamera({ w: 4000, h: 6000 }, view);
      expect(cam.scale).toBeLessThan(READABLE_SCALE);
      const next = revealCamera(cam, card, view);
      expect(next.scale).toBe(READABLE_SCALE);
      expect(onScreen(next, card)).toBe(true);
    });

    it("zooms out as far as a group of cards needs", () => {
      const group: Box = { x: 0, y: 0, w: 900, h: 2000 };
      const next = revealCamera({ scale: 1, tx: 0, ty: 0 }, group, view);
      expect(next.scale).toBeCloseTo((view.h - 80) / group.h);
      expect(onScreen(next, group)).toBe(true);
    });
  });

  describe("opening on a path of cards", () => {
    const view = { w: 800, h: 600 };
    const card = (x: number, y: number): Box => ({ x, y, w: 235, h: 60 });
    const onScreen = (cam: Camera, box: Box) => {
      const a = toScreen(cam, box.x, box.y);
      const b = toScreen(cam, box.x + box.w, box.y + box.h);
      return a.x >= 0 && a.y >= 0 && b.x <= view.w && b.y <= view.h;
    };

    it("shows the whole path when it fits at a readable scale", () => {
      const path = [card(0, 0), card(340, 200)];
      const cam = pathCamera(path, view);
      expect(cam.scale).toBeGreaterThanOrEqual(READABLE_SCALE);
      for (const box of path) expect(onScreen(cam, box)).toBe(true);
    });

    it("never enlarges a short path past full size", () => {
      expect(pathCamera([card(0, 0), card(10, 70)], view).scale).toBe(1);
    });

    it("stays readable on a path too long to fit, and keeps its last card in view", () => {
      const path = [card(0, 0), card(340, 900), card(680, 1800), card(1020, 2700), card(1360, 3600)];
      const cam = pathCamera(path, view);
      expect(cam.scale).toBe(READABLE_SCALE);
      expect(onScreen(cam, card(1360, 3600))).toBe(true);
    });

    it("opens a map with no active task on as much of it as is readable, with the root in view", () => {
      const root = card(0, 1200);
      const cam = pathCamera([{ x: 0, y: 0, w: 3000, h: 2400 }, root], view);
      expect(cam.scale).toBe(READABLE_SCALE);
      expect(onScreen(cam, root)).toBe(true);
      // Beside the root, the first column of a map that grows to the right is in view too.
      expect(onScreen(cam, card(340, 1200))).toBe(true);
    });

    it("has a camera for an empty path", () => {
      expect(pathCamera([], view).scale).toBe(1);
    });
  });
});

describe("clearing the panels over the canvas", () => {
  const view = { w: 800, h: 600 };
  const cam: Camera = { scale: 1, tx: 0, ty: 0 };
  /** A panel at the top right: from x 600 to 788, y 12 to 132. */
  const panel = { x: 600, y: 12, w: 188, h: 120 };
  const always = () => [panel];
  const card = (x: number, y: number, w = 200, h = 80): Box => ({ x, y, w, h });

  it("leaves the camera alone while no card is under one", () => {
    expect(clearCovers(cam, [card(100, 40)], view, always)).toBe(cam);
    expect(clearCovers(cam, [card(550, 40)], view, () => [])).toBe(cam);
  });

  it("moves a covered card the shorter way out: down, or aside", () => {
    // Below the panel is 100px away, past its left side 168.
    expect(clearCovers(cam, [card(560, 40)], view, always)).toEqual({ scale: 1, tx: 0, ty: 100 });
    expect(clearCovers(cam, [card(410, 40)], view, always)).toEqual({ scale: 1, tx: -18, ty: 0 });
  });

  it("works in view pixels at any zoom", () => {
    expect(clearCovers({ scale: 2, tx: 10, ty: 0 }, [card(275, 20, 100, 40)], view, always)).toEqual({ scale: 2, tx: 10, ty: 100 });
  });

  it("clears every card without pushing one off the canvas", () => {
    // Going down would take the low card off the bottom, so they go left.
    expect(clearCovers(cam, [card(560, 40), card(300, 500)], view, always)).toEqual({ scale: 1, tx: -168, ty: 0 });
    const two = [card(560, 40), card(380, 90)];
    const moved = clearCovers(cam, two, view, always);
    expect(two.every((b) => b.x + moved.tx + b.w <= panel.x - 8 || b.y + moved.ty >= panel.y + panel.h + 8)).toBe(true);
  });

  it("gets out from under two panels at once", () => {
    const find = { x: 12, y: 12, w: 270, h: 30 };
    expect(clearCovers(cam, [card(100, 12)], view, () => [find, panel])).toEqual({ scale: 1, tx: 0, ty: 38 });
  });

  it("stays put for a card too big to get clear, and clears the others it can", () => {
    expect(clearCovers(cam, [card(8, 8, 784, 584)], view, always)).toBe(cam);
    const moved = clearCovers(cam, [card(560, 40), card(8, 40, 600, 80)], view, always);
    expect(moved.ty).toBe(100);
  });

  it("counts on the panel going away, or coming up, as the camera moves", () => {
    // The panel goes once the camera is 50px along, so that's all the card needs.
    const goes = (c: Camera) => (c.ty < 50 ? [panel] : []);
    expect(clearCovers(cam, [card(560, 40)], view, goes)).toEqual({ scale: 1, tx: 0, ty: 100 });
    // Clear of the find box it would be under a panel that only comes up once it has moved down.
    const find = { x: 560, y: 12, w: 100, h: 30 };
    const comesUp = (c: Camera) => (c.ty > 0 ? [find, { ...panel, y: 50, h: 300 }] : [find]);
    const moved = clearCovers(cam, [card(560, 12)], view, comesUp);
    expect(moved.ty).toBe(0);
    expect(moved.tx).not.toBe(0);
  });
});
