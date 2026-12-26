import { describe, expect, it } from "bun:test";
import { ROOT_ID, now, type ChildNode, type MindmapDocument } from "../src/model/schema.js";
import { readMindmapDocument } from "../viewer/local-file.js";
import { addChild, emptyDoc } from "./fixtures.js";

describe("viewer local files", () => {
  const isMindmapDocument = (value: unknown): boolean => readMindmapDocument(value) !== null;
  const roundTrip = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

  it("accepts a stored mindmap", () => {
    const doc = emptyDoc();
    addChild(doc, { type: "task", label: "Step" });
    expect(isMindmapDocument(roundTrip(doc))).toBe(true);
  });

  /** A stored mindmap with one task, changed by `tweak`, as parsed JSON. */
  function tweaked(tweak: (doc: MindmapDocument, task: ChildNode) => void): unknown {
    const doc = emptyDoc();
    const task = addChild(doc, { type: "task", label: "Step" });
    tweak(doc, task);
    return roundTrip(doc);
  }
  const timestamp = now();

  it("accepts a handoff, and rejects a broken one", () => {
    const handoff = { writtenAt: timestamp, outcome: "Done", toSettle: [{ text: "A test fails" }], choices: [], readFirst: [{ path: "a.ts" }] };
    const withHandoff = (value: unknown) => isMindmapDocument(tweaked((doc) => Reflect.set(doc, "handoff", value)));
    expect(withHandoff(handoff)).toBe(true);
    for (const bad of [true, { ...handoff, toSettle: undefined }, { ...handoff, choices: [{ text: 1 }] }, { ...handoff, readFirst: ["a.ts"] }, { ...handoff, outcome: null }]) expect(withHandoff(bad)).toBe(false);
  });

  it("rejects times the timeline can't place, and statuses it doesn't know", () => {
    const bad: Array<(doc: MindmapDocument) => void> = [
      (doc) => Reflect.set(doc, "updatedAt", "not-a-date"),
      (doc) => Reflect.deleteProperty(doc, "createdAt"),
      (doc) => doc.activityLog.push(JSON.parse('{"timestamp":"not-a-date","message":"x"}')),
      (doc) => doc.activityLog.push(JSON.parse(`{"timestamp":"${timestamp}","message":"x","status":{"toString":0}}`)),
      (doc) => doc.activityLog.push(JSON.parse(`{"timestamp":"${timestamp}","message":"x","status":"done"}`)),
      (doc) => doc.activityLog.push(JSON.parse(`{"timestamp":"${timestamp}","message":"x","removedIds":"n_1"}`)),
    ];
    for (const breakIt of bad) expect(isMindmapDocument(tweaked(breakIt))).toBe(false);
    expect(isMindmapDocument(tweaked((doc) => doc.activityLog.push({ timestamp, message: "x", status: "blocked" })))).toBe(true);
  });

  it("rejects a file whose cards can't be drawn", () => {
    const badNodes: Array<(doc: MindmapDocument, task: ChildNode) => void> = [
      (_, task) => Reflect.deleteProperty(task, "status"),
      (_, task) => Reflect.set(task, "status", "nonsense"),
      (_, task) => Reflect.set(task, "type", 'x"><image onerror="alert(1)"/><g class="'),
      (_, task) => Reflect.set(task, "notes", 42),
      (_, task) => Reflect.set(task, "files", [null]),
      (_, task) => Reflect.set(task, "files", [{ path: "a.ts", action: "read", symbols: "parse", timestamp }]),
      (_, task) => Reflect.set(task, "files", [{ path: "a.ts", action: "read", symbols: [42], timestamp }]),
      (_, task) => Reflect.set(task, "files", [{ path: "a.ts", action: "explode", changes: [], timestamp }]),
      (_, task) => Reflect.set(task, "files", [{ path: "a.ts", action: "modify", changes: [null], timestamp }]),
      (_, task) => Reflect.set(task, "files", [{ path: "a.ts", action: "rename", changes: [], timestamp }]),
      (doc) => Reflect.set(doc, "links", [null]),
      (doc, task) => Reflect.set(doc, "links", [{ id: "l_1", from: task.id, to: "n_gone", label: "calls", style: "solid" }]),
      (doc) => Reflect.set(doc, "activityLog", [null]),
    ];
    for (const breakIt of badNodes) expect(isMindmapDocument(tweaked(breakIt))).toBe(false);
  });

  it("accepts a file that leaves out the optional fields", () => {
    const withOptionals = tweaked((_, task) => {
      task.notes = "Why";
      task.files.push({ path: "a.ts", action: "read", symbols: ["parse"], timestamp });
    });
    expect(isMindmapDocument(withOptionals)).toBe(true);
    expect(isMindmapDocument(tweaked(() => {}))).toBe(true);
  });

  it("rejects a file whose tree doesn't end, which would hang the page", () => {
    const cycle = tweaked((doc, task) => {
      const other = addChild(doc, { type: "task", label: "Other", parent: task.id });
      Reflect.set(task, "parent", other.id);
      task.children = [other.id];
      const root = doc.nodes[ROOT_ID];
      if (root) root.children = [];
    });
    expect(isMindmapDocument(cycle)).toBe(false);

    const rootWithParent = tweaked((doc, task) => {
      Reflect.set(doc.nodes[ROOT_ID] ?? {}, "parent", task.id);
    });
    expect(isMindmapDocument(rootWithParent)).toBe(false);

    const twoParents = tweaked((doc, task) => {
      const other = addChild(doc, { type: "task", label: "Other" });
      other.children = [task.id];
    });
    expect(isMindmapDocument(twoParents)).toBe(false);
  });

  it("rejects what would break rendering halfway through", () => {
    const doc = emptyDoc();
    const without = (field: string): unknown => {
      const copy = roundTrip(doc);
      if (typeof copy === "object" && copy) Reflect.deleteProperty(copy, field);
      return copy;
    };
    for (const value of [null, 42, [], {}, without("links"), without("activityLog"), without("nodes"), { ...doc, nodes: {} }]) {
      expect(isMindmapDocument(value)).toBe(false);
    }
    const broken = roundTrip(doc);
    expect(isMindmapDocument(JSON.parse(JSON.stringify(broken).replace('"files":[]', '"files":"none"')))).toBe(false);
  });

  const edits = [
    { path: "a.ts", action: "create", timestamp },
    { path: "b.ts", action: "modify", timestamp },
    { path: "c.ts", action: "delete", timestamp },
    { path: "d.ts", action: "rename", previousPath: "old.ts", timestamp },
  ];

  it("gives early versions' file edits the empty change list they were written without", () => {
    const file = tweaked((_, task) => Reflect.set(task, "files", [...edits, { path: "e.ts", action: "read", timestamp }]));
    const doc = readMindmapDocument(file);
    const files = Object.values(doc?.nodes ?? {}).flatMap((node) => node.files);
    expect(files.map((f) => ("changes" in f ? f.changes : "none"))).toEqual([[], [], [], [], "none"]);
  });

  it("still refuses a change list that isn't one, and leaves a refused file as it was", () => {
    for (const changes of [null, "none", {}, [null]]) {
      expect(isMindmapDocument(tweaked((_, task) => Reflect.set(task, "files", [{ path: "a.ts", action: "modify", changes, timestamp }])))).toBe(false);
    }
    const file = tweaked((doc, task) => {
      Reflect.set(task, "files", edits);
      Reflect.set(doc, "links", [null]);
    });
    const before = JSON.stringify(file);
    expect(isMindmapDocument(file)).toBe(false);
    expect(JSON.stringify(file)).toBe(before);
  });
});
