import { describe, expect, it } from "bun:test";
import { MindmapId, NodeId, ROOT_ID, Timestamp, type MindmapDocument, type MindmapListItem, type MindmapNode } from "../src/model/schema.js";
import { changedSince, mergeSeen, parseSeen, seeNode, seenAll, unseenEntries, unseenNodes } from "../viewer/seen.js";
import { addChild, emptyDoc } from "./fixtures.js";

const T = (minute: number) => Timestamp.parse(`2026-10-30T12:${String(minute).padStart(2, "0")}:00.000Z`);

/** A session last saved at minute 10, with cards changed at minutes 1, 5 and 8. */
function session(): MindmapDocument {
  const doc = emptyDoc("mm_a", "A");
  doc.updatedAt = T(10);
  for (const [id, minute] of [["n_old", 1], ["n_mid", 5], ["n_new", 8]] as const) addChild(doc, { type: "task", label: id, id }).updatedAt = T(minute);
  return doc;
}

function node(doc: MindmapDocument, id: string): MindmapNode {
  const found = doc.nodes[NodeId.parse(id)];
  if (!found) throw new Error(`no node ${id}`);
  return found;
}

const ids = (doc: MindmapDocument, seen: Parameters<typeof unseenNodes>[1]) => unseenNodes(doc, seen).map((n): string => n.id);

describe("what's new since you last looked", () => {
  it("lists the cards changed since, oldest change first, never the root", () => {
    const doc = session();
    node(doc, ROOT_ID).updatedAt = T(9);
    expect(ids(doc, { at: T(3), nodes: {} })).toEqual(["n_mid", "n_new"]);
    expect(ids(doc, seenAll(doc))).toEqual([]);
  });

  it("sees cards one at a time, and folds them away once none is left", () => {
    const doc = session();
    const seen = { at: T(3), nodes: {} };
    const mid = node(doc, "n_mid");
    const afterMid = seeNode(doc, seen, mid);
    expect(ids(doc, afterMid)).toEqual(["n_new"]);
    expect(afterMid.nodes).toEqual({ n_mid: T(5) });

    const afterAll = seeNode(doc, afterMid, node(doc, "n_new"));
    expect(afterAll).toEqual(seenAll(doc));
  });

  it("shows a card again when it changes after it was seen", () => {
    const doc = session();
    const mid = node(doc, "n_mid");
    const seen = seeNode(doc, { at: T(3), nodes: {} }, mid);
    mid.updatedAt = T(9);
    expect(ids(doc, seen)).toEqual(["n_new", "n_mid"]);
  });

  it("marks a session changed since you looked, but not one you never opened", () => {
    const counts = { nodeCount: 1, completedTasks: 0, totalTasks: 0, blockedTasks: 0, fileCount: 0, loggedFileCount: 0, searchText: "" };
    const item: MindmapListItem = { id: MindmapId.parse("mm_a"), title: "A", createdAt: T(0), updatedAt: T(10), ...counts };
    expect(changedSince(item, { at: T(5), nodes: {} })).toBe(true);
    expect(changedSince(item, { at: T(10), nodes: {} })).toBe(false);
    expect(changedSince(item, undefined)).toBe(false);
  });

  it("reads back only valid records", () => {
    expect(parseSeen({ at: T(1), nodes: { n_a: T(2), n_bad: 3 } })).toEqual({ at: T(1), nodes: { n_a: T(2) } });
    expect(parseSeen({ at: T(1) })).toEqual({ at: T(1), nodes: {} });
    expect(parseSeen({ nodes: {} })).toBeUndefined();
    expect(parseSeen(null)).toBeUndefined();
    expect(parseSeen("x")).toBeUndefined();
  });

  it("drops times that aren't times, so they can't hide every later change", () => {
    expect(parseSeen({ at: "oops", nodes: {} })).toBeUndefined();
    expect(parseSeen({ at: T(1), nodes: { n_a: "oops", n_b: T(2) } })).toEqual({ at: T(1), nodes: { n_b: T(2) } });
  });

  it("copes with a card named like something every object has", () => {
    const doc = session();
    addChild(doc, { type: "task", label: "odd", id: "toString" }).updatedAt = T(6);
    expect(ids(doc, { at: T(3), nodes: {} })).toEqual(["n_mid", "toString", "n_new"]);
  });

  it("leaves the record alone when the card was already seen as it is", () => {
    const doc = session();
    const seen = seeNode(doc, { at: T(3), nodes: {} }, node(doc, "n_mid"));
    expect(seeNode(doc, seen, node(doc, "n_mid"))).toBe(seen);
    expect(seeNode(doc, seen, node(doc, "n_old"))).toBe(seen);
  });

  it("combines what two tabs have seen without either taking the other's back", () => {
    const older = { at: T(3), nodes: { n_mid: T(5), n_new: T(4) } };
    const newer = { at: T(4), nodes: { n_new: T(8) } };
    expect(mergeSeen(older, newer)).toEqual({ at: T(4), nodes: { n_mid: T(5), n_new: T(8) } });
    expect(mergeSeen(newer, older)).toEqual(mergeSeen(older, newer));
    expect(mergeSeen(older, { at: T(9), nodes: {} })).toEqual({ at: T(9), nodes: {} });
  });
});

describe("activity logged since you last looked", () => {
  /** The session with entries logged at minutes 2, 6 and 9, newest first as the store keeps them. */
  function logged(): MindmapDocument {
    const doc = session();
    doc.activityLog = [
      { timestamp: T(9), message: "Finished new", nodeId: NodeId.parse("n_new") },
      { timestamp: T(6), message: "Note without a card" },
      { timestamp: T(2), message: "Started old", nodeId: NodeId.parse("n_old") },
    ];
    return doc;
  }
  const messages = (doc: MindmapDocument, seen: Parameters<typeof unseenEntries>[1]) => unseenEntries(doc, seen).map((e) => e.message);

  it("lists the entries after the last look, newest first", () => {
    expect(messages(logged(), { at: T(3), nodes: {} })).toEqual(["Finished new", "Note without a card"]);
    expect(messages(logged(), seenAll(logged()))).toEqual([]);
  });

  it("leaves out an entry whose card was seen after it was logged", () => {
    expect(messages(logged(), { at: T(3), nodes: { n_new: T(9) } })).toEqual(["Note without a card"]);
    // Seen before the entry came in: it's still new.
    expect(messages(logged(), { at: T(3), nodes: { n_new: T(8) } })).toEqual(["Finished new", "Note without a card"]);
  });

  it("isn't fooled by an entry about a card named like an object member", () => {
    const doc = logged();
    doc.activityLog.unshift({ timestamp: T(9), message: "Odd card", nodeId: NodeId.parse("toString") });
    expect(messages(doc, { at: T(8), nodes: {} })).toEqual(["Odd card", "Finished new"]);
  });
});
