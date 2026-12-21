import { describe, expect, it } from "bun:test";
import { currentCardPoses, easeOutCubic, planCardTweens, treeEdgeD, type CardPose } from "../viewer/map-motion.js";

describe("viewer map motion", () => {
  it("clamps and eases progress from 0 to 1", () => {
    expect(easeOutCubic(-0.2)).toBe(0);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(1.5)).toBe(1);
  });

  it("draws symmetric cubic bezier edges", () => {
    expect(treeEdgeD(10, 20, 110, 80)).toBe("M10,20 C60,20 60,80 110,80");
  });

  it("tweens moved cards and skips unchanged ones", () => {
    const prev = new Map<string, CardPose>([
      ["still", { x: 100, y: 100, w: 200, h: 60 }],
      ["moved", { x: 100, y: 100, w: 200, h: 60 }],
    ]);
    const next = new Map<string, CardPose>([
      ["still", { x: 100.2, y: 100.1, w: 200, h: 60 }],
      ["moved", { x: 140, y: 160, w: 200, h: 80 }],
    ]);
    const tweens = planCardTweens(prev, next);
    expect(tweens.has("still")).toBe(false);
    // Horizontal tracks left edge (-40); vertical tracks center (130 - 200 = -70).
    expect(tweens.get("moved")).toEqual({ fromDx: -40, fromDy: -70, fadeIn: false });
  });

  it("fades new cards in slightly from their parent and caps the offset", () => {
    const prev = new Map<string, CardPose>([["root", { x: 0, y: 0, w: 200, h: 60 }]]);
    const next = new Map<string, CardPose>([
      ["root", { x: 0, y: 0, w: 200, h: 60 }],
      ["child", { x: 100, y: 200, w: 200, h: 60, parent: "root" }],
      ["far", { x: 1000, y: 1000, w: 200, h: 60, parent: "root" }],
      ["orphan", { x: 50, y: 50, w: 200, h: 60 }],
    ]);
    const tweens = planCardTweens(prev, next);
    expect(tweens.get("child")).toEqual({ fromDx: -16, fromDy: -24, fadeIn: true });
    expect(tweens.get("far")).toEqual({ fromDx: -40, fromDy: -24, fadeIn: true });
    expect(tweens.get("orphan")).toEqual({ fromDx: -14, fromDy: 0, fadeIn: true });
  });

  it("computes mid-flight poses for smooth retargeting", () => {
    const next = new Map<string, CardPose>([["a", { x: 200, y: 100, w: 100, h: 40 }]]);
    const tweens = new Map([["a", { fromDx: -80, fromDy: 40, fadeIn: false }]]);
    const start = currentCardPoses(next, tweens, 0).get("a");
    const mid = currentCardPoses(next, tweens, 0.5).get("a");
    const end = currentCardPoses(next, tweens, 1).get("a");
    expect(start).toEqual({ x: 120, y: 140, w: 100, h: 40 });
    expect(mid?.x).toBeCloseTo(190);
    expect(mid?.y).toBeCloseTo(105);
    expect(end).toEqual({ x: 200, y: 100, w: 100, h: 40 });
  });
});
