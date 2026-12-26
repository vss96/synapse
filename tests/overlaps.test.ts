import { describe, expect, it } from "bun:test";
import { MindmapId, type MindmapListItem } from "../src/model/schema.js";
import { findOverlaps, overlapText } from "../viewer/overlaps.js";

const NOW = Date.parse("2026-01-02T00:00:00.000Z");

/** A session in a worktree of /code/app named after it, unless `fields` says otherwise. */
function session(id: string, fields: Partial<MindmapListItem> = {}): MindmapListItem {
  const counts = { nodeCount: 1, completedTasks: 0, totalTasks: 1, blockedTasks: 0, fileCount: 0, loggedFileCount: 0, searchText: "" };
  const at = "2026-01-01T12:00:00.000Z";
  return { id: MindmapId.parse(id), title: id, createdAt: at, updatedAt: at, repoPath: "/code/app", workspacePath: `/code/app/.worktrees/${id}`, ...counts, ...fields };
}

const main = { workspacePath: "/code/app" };

/** Each session's overlaps as `{ session: { other: files } }`. */
const found = (...items: MindmapListItem[]) =>
  Object.fromEntries([...findOverlaps(items, NOW)].map(([id, overlaps]) => [id, Object.fromEntries(overlaps.map((o) => [o.other.id, o.files]))]));

describe("findOverlaps", () => {
  it("tells both sessions which files the other changed too", () => {
    expect(found(session("a", { changedPaths: ["x.ts", "y.ts", "only-a.ts"] }), session("b", { changedPaths: ["y.ts", "x.ts"] }))).toEqual({
      a: { b: ["x.ts", "y.ts"] },
      b: { a: ["x.ts", "y.ts"] },
    });
  });

  it("counts auto-detected changes between worktrees", () => {
    expect(found(session("a", { detectedPaths: ["x.ts"] }), session("b", { detectedPaths: ["x.ts"] }))).toEqual({ a: { b: ["x.ts"] }, b: { a: ["x.ts"] } });
    expect(Object.keys(found(session("a", { ...main, detectedPaths: ["x.ts"] }), session("b", { changedPaths: ["x.ts"] })))).toEqual(["b", "a"]);
  });

  it("needs both agents to have logged a file in one working tree", () => {
    const logged = { ...main, changedPaths: ["x.ts"] };
    const detected = { ...main, detectedPaths: ["x.ts"] };
    expect(found(session("a", logged), session("b", detected))).toEqual({});
    expect(found(session("a", detected), session("b", detected))).toEqual({});
    expect(found(session("a", logged), session("b", logged))).toEqual({ a: { b: ["x.ts"] }, b: { a: ["x.ts"] } });
    // A subfolder of the checkout is the same working tree.
    expect(found(session("a", logged), session("b", { workspacePath: "/code/app/src", detectedPaths: ["x.ts"] }))).toEqual({});
  });

  it("goes by the worktree a file is in when a session in the main checkout edits it there", () => {
    const logged = session("a", { ...main, changedPaths: [".worktrees/fix/x.ts"] });
    const detected = { detectedPaths: ["x.ts"] };
    // The watcher in that worktree saw the very edit the other session logged.
    expect(found(logged, session("fix", detected))).toEqual({});
    expect(found(logged, session("b", { ...main, ...detected }))).toEqual({ a: { b: ["x.ts"] }, b: { a: ["x.ts"] } });
  });

  it("compares subfolder workspaces by where the files are in the repository", () => {
    const web = session("a", { workspacePath: "/code/app/packages/web", changedPaths: ["package.json"] });
    const api = session("b", { workspacePath: "/code/app/packages/api", changedPaths: ["package.json"] });
    expect(found(web, api)).toEqual({});
    expect(found(web, session("c", { changedPaths: ["packages/web/package.json"] }))).toMatchObject({ c: { a: ["packages/web/package.json"] } });
  });

  it("keeps repositories apart, falling back to the workspace, and needs a workspace", () => {
    const x = { changedPaths: ["x.ts"] };
    expect(found(session("a", x), session("b", { ...x, repoPath: "/code/lib", workspacePath: "/code/lib" }))).toEqual({});
    const noRepo = { ...x, repoPath: undefined, workspacePath: "/notes" };
    expect(Object.keys(found(session("a", noRepo), session("b", noRepo)))).toHaveLength(2);
    const nowhere = { ...x, repoPath: undefined, workspacePath: undefined };
    expect(found(session("a", nowhere), session("b", nowhere))).toEqual({});
  });

  it("leaves out archived and day-old sessions", () => {
    const x = { changedPaths: ["x.ts"] };
    const a = session("a", x);
    for (const out of [{ archivedAt: a.updatedAt }, { updatedAt: "2025-12-31T23:59:00.000Z" }]) {
      expect(found(a, session("b", { ...x, ...out }))).toEqual({});
    }
  });
});

describe("a finished session", () => {
  const x = { changedPaths: ["x.ts"], completedTasks: 1 };

  it("still counts in another worktree, where its changes may not be merged yet", () => {
    expect(Object.keys(found(session("a", { changedPaths: ["x.ts"] }), session("b", x)))).toHaveLength(2);
    expect(Object.keys(found(session("a", x), session("b", x)))).toHaveLength(2);
  });

  it("doesn't count in its own tree, where the next session starts from its changes", () => {
    const main = { workspacePath: "/code/app" };
    expect(found(session("a", { ...main, changedPaths: ["x.ts"] }), session("b", { ...x, ...main }))).toEqual({});
  });
});

describe("overlapText", () => {
  it("counts each file once, names one session and counts the rest", () => {
    const a = session("a", { changedPaths: ["x.ts", "y.ts"] });
    const others = [session("b", { title: "Speed up search", changedPaths: ["x.ts", "y.ts"] }), session("c", { changedPaths: ["x.ts"] })];
    const said = overlapText(findOverlaps([a, ...others], NOW).get("a") ?? []);
    expect(said?.text).toBe("2 files also changed in “Speed up search” and 1 other session");
    expect(said?.detail).toBe("Also changed in “Speed up search”:\nx.ts\ny.ts\n\nAlso changed in “c”:\nx.ts");
    expect(overlapText([])).toBeUndefined();
  });

  it("names only so many files", () => {
    const changedPaths = Array.from({ length: 12 }, (_, i) => `f${String(i).padStart(2, "0")}.ts`);
    const said = overlapText(findOverlaps([session("a", { changedPaths }), session("b", { changedPaths })], NOW).get("a") ?? []);
    expect(said?.detail).toEndWith("f09.ts\n…and 2 more");
  });
});
