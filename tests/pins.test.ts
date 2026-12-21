import { describe, expect, it } from "bun:test";
import { MindmapId, type MindmapListItem } from "../src/model/schema.js";
import { MAX_PINS, PINNED_GROUP, groupWithPinned, parsePins, pinnedFirst, withPin } from "../viewer/pins.js";

function session(id: string, fields: Partial<MindmapListItem> = {}): MindmapListItem {
  const updatedAt = "2026-10-30T12:00:00.000Z";
  const counts = { nodeCount: 1, completedTasks: 0, totalTasks: 0, blockedTasks: 0, fileCount: 0, loggedFileCount: 0, searchText: "" };
  return { id: MindmapId.parse(id), title: id, updatedAt, createdAt: updatedAt, ...counts, ...fields };
}

const ids = (items: MindmapListItem[]) => items.map((s) => String(s.id));

describe("viewer pinned sessions", () => {
  const items = [session("mm_a", { repoPath: "/code/one" }), session("mm_b", { repoPath: "/code/two" }), session("mm_c", { repoPath: "/code/one" })];

  it("adds a pin at the end, once, and takes it out", () => {
    expect(withPin(["mm_a"], "mm_b", true)).toEqual(["mm_a", "mm_b"]);
    expect(withPin(["mm_a", "mm_b"], "mm_a", true)).toEqual(["mm_a", "mm_b"]);
    expect(withPin(["mm_a", "mm_b"], "mm_a", false)).toEqual(["mm_b"]);
  });

  it("drops the oldest pins over the limit", () => {
    const full = Array.from({ length: MAX_PINS }, (_, i) => `mm_${i}`);
    const next = withPin(full, "mm_new", true);
    expect(next.length).toBe(MAX_PINS);
    expect([next[0], next.at(-1)]).toEqual(["mm_1", "mm_new"]);
    expect(parsePins([...full, "mm_new"])).toEqual(next);
  });

  it("reads only session IDs back from storage", () => {
    expect(parsePins(["mm_a", 3, null, "mm_a", "mm_b"])).toEqual(["mm_a", "mm_b"]);
    for (const damaged of [null, "mm_a", { 0: "mm_a" }]) expect(parsePins(damaged)).toEqual([]);
  });

  it("puts pinned sessions first in the order pinned, skipping unknown ones", () => {
    expect(ids(pinnedFirst(items, ["mm_c", "mm_gone", "mm_b"]))).toEqual(["mm_c", "mm_b", "mm_a"]);
  });

  it("groups them apart from their repository", () => {
    const groups = groupWithPinned(items, ["mm_c", "mm_b"]);
    expect(groups.map((g) => [g.key, ids(g.items).join()])).toEqual([[PINNED_GROUP, "mm_c,mm_b"], ["/code/one", "mm_a"]]);
    expect(groupWithPinned(items, []).map((g) => g.name)).toEqual(["one", "two"]);
  });

  it("doesn't treat an archived session as pinned", () => {
    const archived = [session("mm_a"), session("mm_b", { archivedAt: "2026-10-30T12:00:00.000Z" })];
    expect(groupWithPinned(archived, ["mm_b"]).map((g) => g.name)).toEqual(["No repository", "Archived"]);
    expect(ids(pinnedFirst(archived, ["mm_b"]))).toEqual(["mm_a", "mm_b"]);
  });
});
