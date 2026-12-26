import { describe, expect, it } from "bun:test";
import { boardSteps } from "../src/model/board-steps.js";
import type { TaskStatus } from "../src/model/kinds.js";
import type { MindmapDocument, MindmapListItem } from "../src/model/schema.js";
import { boardCells, pairRows, type BoardCell } from "../viewer/board-cells.js";
import { addChild, emptyDoc } from "./fixtures.js";

function planOf(...statuses: TaskStatus[]): MindmapDocument {
  const doc = emptyDoc();
  statuses.forEach((status, i) => addChild(doc, { type: "task", label: `T${i}`, status, id: `t${i}` }));
  return doc;
}

const item = (id: string, doc = emptyDoc()): MindmapListItem => ({
  id: emptyDoc(id).id, title: id, updatedAt: doc.updatedAt, createdAt: doc.createdAt,
  nodeCount: 1, completedTasks: 0, totalTasks: 0, blockedTasks: 0, fileCount: 0, loggedFileCount: 0, searchText: "", steps: boardSteps(doc),
});

const done = (n: number): TaskStatus[] => Array.from({ length: n }, () => "completed");
const planned = (n: number): TaskStatus[] => Array.from({ length: n }, () => "planned");

describe("boardSteps", () => {
  const labels = (doc: MindmapDocument) => boardSteps(doc)?.shown.map((s) => s.label);

  it("shows the steps around the current one and counts the rest", () => {
    const steps = boardSteps(planOf(...done(5), "in_progress", ...planned(6)));
    expect(steps?.shown.map((s) => s.label)).toEqual(["T4", "T5", "T6", "T7"]);
    expect([steps?.earlier, steps?.current, steps?.later]).toEqual([4, boardSteps(planOf(...done(5), "in_progress"))?.current, 4]);
  });

  it("puts a blocked step before one in progress, and never counts a single step", () => {
    expect(String(boardSteps(planOf("in_progress", "completed", "blocked"))?.current)).toBe("t2");
    const one = boardSteps(planOf("completed", "completed", "in_progress", ...planned(3)));
    expect([one?.earlier, one?.later, one?.shown.length]).toEqual([0, 0, 6]);
  });

  it("keeps the last steps of a finished plan, lists nested tasks in order, and has nothing for no tasks", () => {
    expect(labels(planOf(...done(9)))).toEqual(["T5", "T6", "T7", "T8"]);
    const nested = planOf("completed", "planned");
    addChild(nested, { type: "task", label: "Sub", status: "completed", id: "sub", parent: Object.values(nested.nodes).find((n) => n.label === "T0")?.id });
    expect(labels(nested)).toEqual(["T0", "Sub", "T1"]);
    expect(boardSteps(emptyDoc())).toBeUndefined();
  });
});

describe("boardCells", () => {
  const name = (c: BoardCell) => (c.kind === "step" ? c.step.label : c.kind === "earlier" ? `<${c.count}` : `+${c.count}`);
  const drawn = (doc: MindmapDocument, room: number) => boardCells(item("mm_a", doc), room, () => 1).map(name);

  it("gives up the steps after next, then the ones before, then the counts, but never the current one", () => {
    const doc = planOf(...done(3), "in_progress", ...planned(4));
    expect(drawn(doc, 6)).toEqual(["<2", "T2", "T3", "T4", "T5", "+2"]);
    expect(drawn(doc, 5)).toEqual(["<2", "T2", "T3", "T4", "+3"]);
    expect(drawn(doc, 4)).toEqual(["<3", "T3", "T4", "+3"]);
    expect(drawn(doc, 3)).toEqual(["<3", "T3", "+4"]);
    expect(drawn(doc, 2)).toEqual(["<3", "T3"]);
    expect(drawn(doc, 0.5)).toEqual(["T3"]);
  });

  it("draws nothing for a session without steps", () => {
    expect(drawn(emptyDoc(), 5)).toEqual([]);
  });
});

describe("pairRows", () => {
  it("moves a session sharing files up under the first one it shares with, and pairs each only once", () => {
    const shared = new Set(["mm_a mm_c", "mm_c mm_a", "mm_c mm_d", "mm_d mm_c"]);
    const rows = pairRows(["mm_a", "mm_b", "mm_c", "mm_d"].map((id) => item(id)), (a, b) => shared.has(`${a} ${b}`));
    expect(rows.map((r) => [String(r.item.id), r.pairedWithNext])).toEqual([["mm_a", true], ["mm_c", false], ["mm_b", false], ["mm_d", false]]);
  });
});
