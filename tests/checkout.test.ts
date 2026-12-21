/** Overlaps between sessions in real repositories: where git says each working tree is, not what its path looks like. */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import * as store from "../src/store.js";
import { tools } from "../src/tools.js";
import { MindmapId, type MindmapListItem } from "../src/model/schema.js";
import { stopWorkspaceWatcher } from "../src/watcher.js";
import { findOverlaps } from "../viewer/overlaps.js";

const git = (cwd: string, ...args: string[]) =>
  promisify(execFile)("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd });

async function callTool(name: string, args: Record<string, unknown>): Promise<string> {
  const result = await tools.find((t) => t.name === name)?.handler(args);
  if (!result || result.isError) throw new Error(`${name} failed: ${result?.content[0]?.text}`);
  return result.content[0]?.text ?? "";
}

describe("overlaps between sessions in real repositories", () => {
  let tmp: string;
  let repos = 0;
  const savedDataDir = process.env.SYNAPSE_DATA_DIR;
  const created: MindmapId[] = [];

  beforeAll(async () => {
    tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "synapse-checkout-test-")));
    process.env.SYNAPSE_DATA_DIR = path.join(tmp, "data");
  });

  afterAll(async () => {
    if (savedDataDir === undefined) delete process.env.SYNAPSE_DATA_DIR;
    else process.env.SYNAPSE_DATA_DIR = savedDataDir;
    await rm(tmp, { recursive: true, force: true });
  });

  /** A repository with `src/a.ts` and two packages committed. */
  async function repository(): Promise<string> {
    const dir = path.join(tmp, `repo${repos++}`);
    for (const file of ["src/a.ts", "packages/web/package.json", "packages/api/package.json"]) {
      await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
      await writeFile(path.join(dir, file), "1\n");
    }
    await git(dir, "init", "-q", "-b", "main");
    await git(dir, "add", "-A");
    await git(dir, "commit", "-qm", "init");
    return dir;
  }

  async function worktree(repo: string, where: string): Promise<string> {
    const dir = path.resolve(repo, where);
    await git(repo, "worktree", "add", "-q", "-b", `b${repos++}`, dir);
    return dir;
  }

  /** A session in `workspacePath` that logged these files as modified. */
  async function session(workspacePath: string, ...files: string[]): Promise<MindmapId> {
    const { mindmapId } = z.object({ mindmapId: MindmapId }).parse(JSON.parse(await callTool("create_mindmap", { title: "S", workspacePath })));
    created.push(mindmapId);
    // Only what's logged here counts, whatever the watcher makes of the test's own writes.
    stopWorkspaceWatcher(mindmapId);
    for (const file of files) await callTool("log_file_touch", { mindmapId, path: file, action: "modify" });
    stopWorkspaceWatcher(mindmapId);
    return mindmapId;
  }

  /** The files each of these sessions shares with any other of them. */
  async function shared(...ids: MindmapId[]): Promise<string[][]> {
    const items = (await store.list()).mindmaps.filter((m: MindmapListItem) => ids.includes(m.id));
    const overlaps = findOverlaps(items, Date.now());
    return ids.map((id) => (overlaps.get(id) ?? []).flatMap((o) => o.files));
  }

  /** A watcher's find, which counts between working trees and not within one. */
  async function detected(id: MindmapId, file: string): Promise<void> {
    await store.update(id, (doc) => {
      const root = Object.values(doc.nodes)[0];
      root?.files.push({ path: file, action: "modify", changes: [], timestamp: doc.updatedAt, source: "watcher" });
    });
  }

  it("records where git says the workspace is, on creation and on a git sync", async () => {
    const repo = await repository();
    await worktree(repo, "trees/fix");
    const a = await session(path.join(repo, "packages/web"));
    expect((await store.load(a))?.checkout).toEqual({ root: repo, prefix: "packages/web/", nested: ["trees/fix"] });

    await worktree(repo, "trees/later");
    await writeFile(path.join(repo, "packages/api/package.json"), "2\n");
    await callTool("sync_git_status", { mindmapId: a, workspacePath: repo });
    stopWorkspaceWatcher(a);
    expect((await store.load(a))?.checkout).toEqual({ root: repo, prefix: "", nested: ["trees/fix", "trees/later"] });

    const outside = await session(path.join(tmp, "data"));
    expect(await store.load(outside)).not.toHaveProperty("checkout");
  });

  it("finds overlaps between worktrees in any folder", async () => {
    const repo = await repository();
    const [one, two] = [await worktree(repo, "trees/one"), await worktree(repo, "trees/two")];
    const a = await session(one, "src/a.ts");
    const b = await session(two);
    await detected(b, "src/a.ts");
    expect(await shared(a, b)).toEqual([["src/a.ts"], ["src/a.ts"]]);
  });

  it("finds overlaps between worktrees inside a bare repository's folder", async () => {
    const source = await repository();
    const bare = path.join(tmp, "bare.git");
    await git(tmp, "clone", "-q", "--bare", source, bare);
    const a = await session(await worktree(bare, "one"), "src/a.ts");
    const b = await session(await worktree(bare, "two"));
    await detected(b, "src/a.ts");
    expect(await shared(a, b)).toEqual([["src/a.ts"], ["src/a.ts"]]);
  });

  it("takes a workspace reached through a symlink for the checkout it is", async () => {
    const repo = await repository();
    const link = path.join(tmp, "link");
    await symlink(repo, link);
    const a = await session(repo, "src/a.ts");
    const b = await session(link);
    await detected(b, "src/a.ts");
    expect(await shared(a, b)).toEqual([[], []]);
    // Logged under the real path, from the linked workspace.
    const c = await session(link, path.join(repo, "src/a.ts"));
    expect(await shared(a, c)).toEqual([["src/a.ts"], ["src/a.ts"]]);
  });

  it("places a subfolder of a worktree outside the repository", async () => {
    const repo = await repository();
    const outside = await worktree(repo, path.join(tmp, "outside"));
    const a = await session(path.join(outside, "packages/web"), "package.json");
    const b = await session(repo, "packages/web/package.json");
    const c = await session(path.join(repo, "packages/api"), "package.json");
    expect(await shared(a, b, c)).toEqual([["packages/web/package.json"], ["packages/web/package.json"], []]);
  });

  it("counts a main-checkout session's edit in a nested worktree as made there, wherever the worktree is", async () => {
    const repo = await repository();
    // Made before the main session, which is told of it; then after, which only a session inside it tells.
    const before = await worktree(repo, "trees/before");
    const main = await session(repo, path.join(before, "src/a.ts"), "trees/after/packages/web/package.json");
    const other = await session(await worktree(repo, path.join(tmp, "elsewhere")), "src/a.ts", "packages/web/package.json");
    expect(await shared(main, other)).toEqual([["src/a.ts"], ["src/a.ts"]]);

    const after = await session(await worktree(repo, "trees/after"));
    await detected(after, "packages/web/package.json");
    // Now that a session is in that worktree, the main session's edit there is placed in it.
    const [mine] = await shared(main, other, after);
    expect(mine?.sort()).toEqual(["packages/web/package.json", "src/a.ts"]);
    // The watcher in that worktree seeing the main session's own edit is a change in one tree.
    const within = await session(before);
    await detected(within, "src/a.ts");
    expect(await shared(main, within)).toEqual([[], []]);
  });
});
