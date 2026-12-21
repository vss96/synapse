import { describe, expect, it } from "bun:test";
import { aggregateFiles } from "../src/model/file-stats.js";
import { upsertFileTouch } from "../src/model/file-touch.js";
import { Timestamp, type FileTouch, type MindmapNode } from "../src/model/schema.js";
import { parseMarks, reviewOf, serializeMarks, setMark, type Marks } from "../viewer/viewed.js";
import { addChild, emptyDoc } from "./fixtures.js";

const at = (minute: number) => Timestamp.parse(`2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`);
const edit = (minute: number): FileTouch => ({ path: "a.ts", action: "modify", changes: [], timestamp: at(minute) });
const auto = (minute: number): FileTouch => ({ path: "a.ts", action: "modify", changes: [], source: "watcher", timestamp: at(minute) });
const read = (minute: number): FileTouch => ({ path: "a.ts", action: "read", timestamp: at(minute) });

/** The file's state once these touches are logged, one node per list, in the nodes' order. */
function stateOf(...perNode: FileTouch[][]): string {
  const doc = emptyDoc("mm_one");
  const nodes: MindmapNode[] = perNode.map((touches, i) => {
    const node = addChild(doc, { type: "task", label: `Task ${i}`, id: `task_${i}` });
    for (const touch of touches) upsertFileTouch(node, touch);
    return node;
  });
  return aggregateFiles(nodes).get("a.ts")?.touch.timestamp ?? "";
}

describe("a file's state, for its Viewed mark", () => {
  const marks = new Map([["a.ts", at(5)]]);
  const review = (...perNode: FileTouch[][]) => reviewOf(marks, "a.ts", stateOf(...perNode));

  it("holds while nothing edits the file, though it's read again", () => {
    expect(review([edit(5)])).toBe("viewed");
    expect(review([edit(5)], [read(9)])).toBe("viewed");
    expect(review([read(9)], [edit(5)])).toBe("viewed");
    expect(review([edit(5), read(9)])).toBe("viewed");
  });

  it("is cleared by a later edit, on any node and in any node order", () => {
    expect(review([edit(5)], [edit(7)])).toBe("changed");
    expect(review([edit(7)], [edit(5)])).toBe("changed");
    expect(review([edit(5)], [read(9)], [edit(7)])).toBe("changed");
  });

  it("is cleared by a later auto-detected touch, of a logged file or an auto-detected one", () => {
    expect(review([edit(5), auto(7)])).toBe("changed");
    expect(review([edit(5)], [auto(7)])).toBe("changed");
    expect(review([auto(5)], [auto(7)])).toBe("changed");
    expect(review([auto(5)])).toBe("viewed");
  });

  it("holds when the node with the latest touch is removed", () => {
    expect(review([edit(3)])).toBe("viewed");
  });

  it("is nothing for a file that was never marked", () => {
    expect(reviewOf(marks, "b.ts", at(1))).toBe("unviewed");
    expect(reviewOf(undefined, "a.ts", at(1))).toBe("unviewed");
  });
});

describe("stored Viewed marks", () => {
  it("survives a round trip, with paths that name object properties", () => {
    const marks: Marks = new Map();
    setMark(marks, "mm_one", "__proto__", at(1));
    setMark(marks, "mm_two", "constructor", at(2));
    expect(parseMarks(JSON.parse(serializeMarks(marks)))).toEqual(marks);
  });

  it("drops what isn't a mark", () => {
    for (const value of [null, "x", {}, 3]) expect(parseMarks(value).size).toBe(0);
    const stored = [["mm_one", [["a.ts", at(1)], ["b.ts", "soon"], ["c.ts", 4], "d.ts", [1, at(1)]]], ["mm_two", "no"], 7];
    expect(parseMarks(stored)).toEqual(new Map([["mm_one", new Map([["a.ts", at(1)]])]]));
  });

  it("unmarks, and forgets a session with no marks left", () => {
    const marks: Marks = new Map();
    setMark(marks, "mm_one", "a.ts", at(1));
    setMark(marks, "mm_one", "a.ts", undefined);
    expect(marks.size).toBe(0);
  });

  it("keeps the latest marks over all sessions", () => {
    const marks: Marks = new Map();
    setMark(marks, "old", "a", at(1), 3);
    setMark(marks, "old", "b", at(1), 3);
    setMark(marks, "new", "c", at(1), 3);
    setMark(marks, "old", "a", at(2), 3); // marked again, so it's recent
    setMark(marks, "new", "d", at(3), 3);
    expect([...marks].map(([id, files]) => [id, [...files.keys()]])).toEqual([["old", ["a"]], ["new", ["c", "d"]]]);
  });
});
