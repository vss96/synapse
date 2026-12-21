import { describe, expect, it } from "bun:test";
import { cardPosition, neighbourCard } from "../viewer/peek-nav.js";

const lanes = [["a", "b", "c"], [], ["d"], ["e", "f"]];

describe("cardPosition", () => {
  it("finds a card's lane and row", () => {
    expect(cardPosition(lanes, "f")).toEqual({ lane: 3, row: 1 });
    expect(cardPosition(lanes, "gone")).toBeUndefined();
  });
});

describe("neighbourCard", () => {
  it("goes up and down a lane, and stops at its ends", () => {
    expect(neighbourCard(lanes, { lane: 0, row: 1 }, "ArrowUp")).toBe("a");
    expect(neighbourCard(lanes, { lane: 0, row: 1 }, "ArrowDown")).toBe("c");
    expect(neighbourCard(lanes, { lane: 0, row: 0 }, "ArrowUp")).toBeUndefined();
    expect(neighbourCard(lanes, { lane: 0, row: 2 }, "ArrowDown")).toBeUndefined();
  });

  it("goes left and right past empty lanes, as far down as the next one reaches", () => {
    expect(neighbourCard(lanes, { lane: 0, row: 2 }, "ArrowRight")).toBe("d");
    expect(neighbourCard(lanes, { lane: 2, row: 0 }, "ArrowLeft")).toBe("a");
    expect(neighbourCard(lanes, { lane: 3, row: 1 }, "ArrowLeft")).toBe("d");
    expect(neighbourCard(lanes, { lane: 0, row: 0 }, "ArrowLeft")).toBeUndefined();
    expect(neighbourCard(lanes, { lane: 3, row: 0 }, "ArrowRight")).toBeUndefined();
  });
});
