import { describe, expect, it } from "bun:test";
import { Timestamp } from "../src/model/schema.js";
import { nowNext } from "../viewer/now-next.js";
import { addChild, emptyDoc } from "./fixtures.js";

const ids = (tasks: readonly { id: string }[]) => tasks.map((t) => t.id);

describe("now / next", () => {
  it("lists the steps blocked and in progress, not the phases above them", () => {
    const doc = emptyDoc();
    const phase = addChild(doc, { type: "plan", label: "Phase", status: "in_progress", id: "n_phase" });
    addChild(doc, { type: "task", label: "Doing", status: "in_progress", id: "n_doing", parent: phase.id });
    const stuck = addChild(doc, { type: "plan", label: "Stuck phase", status: "blocked", id: "n_stuck_phase" });
    addChild(doc, { type: "task", label: "Stuck", status: "blocked", id: "n_stuck", parent: stuck.id });
    const { blocked, working } = nowNext(doc);
    expect(ids(blocked)).toEqual(["n_stuck"]);
    expect(ids(working)).toEqual(["n_doing"]);
  });

  it("puts the most recently changed first", () => {
    const doc = emptyDoc();
    addChild(doc, { type: "task", label: "Old", status: "in_progress", id: "n_old" }).updatedAt = Timestamp.parse("2026-01-01T00:00:00.000Z");
    addChild(doc, { type: "task", label: "New", status: "in_progress", id: "n_new" }).updatedAt = Timestamp.parse("2026-01-02T00:00:00.000Z");
    expect(ids(nowNext(doc).working)).toEqual(["n_new", "n_old"]);
  });

  it("names the first planned step in outline order as next", () => {
    const doc = emptyDoc();
    addChild(doc, { type: "task", label: "Done", status: "completed", id: "n_done" });
    const later = addChild(doc, { type: "plan", label: "Later phase", id: "n_later" });
    addChild(doc, { type: "task", label: "Step one", id: "n_step1", parent: later.id });
    addChild(doc, { type: "task", label: "Step two", id: "n_step2", parent: later.id });
    expect(String(nowNext(doc).next?.id)).toBe("n_step1");
  });

  it("falls back to a planned phase with no steps, and says when everything is done", () => {
    const doc = emptyDoc();
    addChild(doc, { type: "plan", label: "Only", id: "n_only" });
    expect(String(nowNext(doc).next?.id)).toBe("n_only");
    expect(nowNext(doc).done).toBe(false);
    const finished = emptyDoc();
    addChild(finished, { type: "plan", label: "Only", status: "completed" });
    expect(nowNext(finished)).toMatchObject({ next: undefined, done: true, blocked: [], working: [] });
    expect(nowNext(emptyDoc()).done).toBe(false);
  });

  it("ignores the code mental model", () => {
    const doc = emptyDoc();
    addChild(doc, { type: "component", label: "API" });
    expect(nowNext(doc)).toMatchObject({ next: undefined, done: false, blocked: [], working: [] });
  });
});
