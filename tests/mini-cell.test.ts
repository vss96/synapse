import { describe, expect, it } from "bun:test";
import { beadCounts, progressBeads } from "../viewer/mini-cell.js";

describe("beadCounts", () => {
  it("has a bead for each step of a short plan, one of them the current", () => {
    expect(beadCounts({ total: 4, done: 2, at: "now" })).toEqual({ done: 2, at: 1, next: 1 });
    expect(beadCounts({ total: 3, done: 3, at: null })).toEqual({ done: 3, at: 0, next: 0 });
  });

  it("scales a long plan down, and never shows an unfinished one as finished", () => {
    expect(beadCounts({ total: 200, done: 199, at: "hot" })).toEqual({ done: 9, at: 1, next: 0 });
    expect(beadCounts({ total: 200, done: 199, at: null })).toEqual({ done: 9, at: 0, next: 1 });
    expect(beadCounts({ total: 200, done: 0, at: null })).toEqual({ done: 0, at: 0, next: 10 });
  });

  it("draws nothing for a session without steps", () => {
    expect(progressBeads({ total: 0, done: 0, at: null })).toBe("");
  });
});
