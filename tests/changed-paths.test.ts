import { describe, expect, it } from "bun:test";
import { MAX_CHANGED_PATHS_TEXT, changedPaths, checkoutOf, placeOf, sessionRelative, workspaceRelative } from "../src/model/changed-paths.js";
import { Timestamp, type FileTouch } from "../src/model/schema.js";
import { addChild, emptyDoc } from "./fixtures.js";

describe("workspaceRelative", () => {
  const ws = "/code/app";

  it("names a file the same however it was logged", () => {
    for (const logged of ["src/a.ts", "./src/a.ts", "src//./a.ts", "src/lib/../a.ts", "src\\a.ts", "/code/app/src/a.ts", "/code/app/./src/a.ts"]) {
      expect(workspaceRelative(logged, ws)).toBe("src/a.ts");
    }
    expect(workspaceRelative("/code/app/src/a.ts", "/code/app/")).toBe("src/a.ts");
    expect(workspaceRelative("C:\\code\\app\\src\\a.ts", "c:/code/app")).toBe("src/a.ts");
  });

  it("names a worktree's absolute paths as the main checkout does", () => {
    expect(workspaceRelative("/code/app/.claude/worktrees/fix/src/a.ts", "/code/app/.claude/worktrees/fix")).toBe("src/a.ts");
    expect(workspaceRelative("/code/app-fix/src/a.ts", "/code/app-fix")).toBe("src/a.ts");
  });

  it("leaves out paths outside the workspace, directories and paths it can't place", () => {
    for (const logged of ["/code/other/a.ts", "/code/application/a.ts", "/code/app", "../other/a.ts", "src/../../a.ts", "/code/app/../other/a.ts", "~/notes.md", "src/new/", "."]) {
      expect(workspaceRelative(logged, ws)).toBeUndefined();
    }
    expect(workspaceRelative("src/a.ts", undefined)).toBeUndefined();
    expect(workspaceRelative("/code/app/src/a.ts", "")).toBeUndefined();
  });
});

describe("checkoutOf", () => {
  it("finds the working tree a workspace is in, and where in it", () => {
    expect(checkoutOf("/code/app", "/code/app")).toEqual({ root: "/code/app", prefix: "" });
    expect(checkoutOf("/code/app/packages/web/", "/code/app")).toEqual({ root: "/code/app", prefix: "packages/web/" });
    expect(checkoutOf("/code/app/.claude/worktrees/fix", "/code/app")).toEqual({ root: "/code/app/.claude/worktrees/fix", prefix: "" });
    expect(checkoutOf("/code/app/.worktrees/fix/packages/web", "/code/app")).toEqual({ root: "/code/app/.worktrees/fix", prefix: "packages/web/" });
    expect(checkoutOf("/code/app-fix", "/code/app")).toEqual({ root: "/code/app-fix", prefix: "" });
    expect(checkoutOf("/code/app", undefined)).toEqual({ root: "/code/app", prefix: "" });
  });
});

describe("placeOf", () => {
  it("puts a file in the worktree it's in, even for a session in the main checkout", () => {
    const main = checkoutOf("/code/app", "/code/app");
    const nested = { root: "/code/app/.claude/worktrees/fix", path: "src/a.ts" };
    expect(placeOf(".claude/worktrees/fix/src/a.ts", main)).toEqual(nested);
    expect(placeOf("src/a.ts", checkoutOf("/code/app/.claude/worktrees/fix", "/code/app"))).toEqual(nested);
    expect(placeOf("a.ts", checkoutOf("/code/app/src", "/code/app"))).toEqual({ root: "/code/app", path: "src/a.ts" });
    expect(placeOf(".worktrees/fix", main)).toBeUndefined();
  });
});

describe("placeOf", () => {
  const main = { root: "/code/app", prefix: "" };

  it("puts a file in the deepest known worktree that holds it", () => {
    const roots = ["/code/app", "/code/app/trees/fix", "/code/app-other"];
    expect(placeOf("trees/fix/src/a.ts", main, roots)).toEqual({ root: "/code/app/trees/fix", path: "src/a.ts" });
    expect(placeOf("trees/fixed/a.ts", main, roots)).toEqual({ root: "/code/app", path: "trees/fixed/a.ts" });
    expect(placeOf("trees/fix", main, roots)).toBeUndefined();
    expect(placeOf(".worktrees/x/a.ts", main)).toEqual({ root: "/code/app/.worktrees/x", path: "a.ts" });
  });

  it("believes what git said over the paths", () => {
    expect(checkoutOf("/link/app/pkg", "/code/app", { root: "/code/app", prefix: "pkg/" })).toEqual({ root: "/code/app", prefix: "pkg/" });
    expect(sessionRelative("/code/app/pkg/a.ts", "/link/app/pkg", { root: "/code/app", prefix: "pkg/" })).toBe("a.ts");
  });
});

describe("changedPaths", () => {
  const at = (minute: number) => Timestamp.parse(`2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`);
  const edit = (path: string, minute = 0, source?: "watcher" | "git"): FileTouch => ({ path, action: "modify", changes: [], timestamp: at(minute), source });

  function listed(...files: FileTouch[][]) {
    const doc = emptyDoc();
    files.forEach((touches, i) => (addChild(doc, { type: "task", label: `Task ${i}` }).files = touches));
    return changedPaths(Object.values(doc.nodes), "/code/app");
  }

  it("lists edits, not reads, under both names of a rename", () => {
    expect(listed([{ path: "read.ts", action: "read", timestamp: at(0) }, { path: "new.ts", previousPath: "/code/app/old.ts", action: "rename", changes: [], timestamp: at(1) }])).toEqual({
      changedPaths: ["new.ts", "old.ts"],
    });
    expect(listed([])).toEqual({});
  });

  it("counts a file as logged when any node's agent logged it, however the paths are written", () => {
    expect(listed([edit("/code/app/a.ts", 0, "watcher"), edit("b.ts", 1, "git")], [edit("./a.ts", 2)])).toEqual({ changedPaths: ["a.ts"], detectedPaths: ["b.ts"] });
  });

  it("keeps logged and then newer files when there are too many", () => {
    const generated = Array.from({ length: 3000 }, (_, i) => edit(`generated/file-${i}.ts`, 30, "watcher"));
    const result = listed([...generated, edit("older.ts", 1), edit("newer.ts", 2)]);
    expect(result.changedPaths).toEqual(["newer.ts", "older.ts"]);
    expect(result.detectedPaths?.length).toBeGreaterThan(100);
    const text = [...(result.changedPaths ?? []), ...(result.detectedPaths ?? [])].join("");
    expect(text.length).toBeLessThanOrEqual(MAX_CHANGED_PATHS_TEXT);
  });
});
