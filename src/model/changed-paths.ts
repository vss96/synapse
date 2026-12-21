/**
 * Which files a session changed, as paths two sessions can be compared by. The store lists them for each
 * session and the viewer compares them, so like kinds.ts this has no runtime dependencies beyond file-stats.ts.
 */

import { isAutoDetected } from "./file-stats.js";
import type { MindmapNode } from "./schema.js";

const isAbsolute = (p: string): boolean => p.startsWith("/") || /^[A-Za-z]:(\/|$)/.test(p);

/**
 * `p` with forward slashes and no `.`, `..` or repeated slashes; a drive letter is lower-cased, as Windows
 * ignores its case. Undefined for a relative path that climbs out of where it starts.
 */
function normalize(p: string): string | undefined {
  const slashed = p.replace(/\\/g, "/");
  const absolute = isAbsolute(slashed);
  const parts: string[] = [];
  for (const part of slashed.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.length > 0) parts.pop();
    else if (!absolute) return undefined;
  }
  const joined = parts.join("/").replace(/^[A-Za-z]:/, (drive) => drive.toLowerCase());
  return slashed.startsWith("/") ? `/${joined}` : joined;
}

/** A worktree kept inside its repository, at the start of a path relative to the repository. */
const NESTED_WORKTREE = /^\.(?:claude\/)?worktrees\/[^/]+(\/|$)/;

/**
 * A logged file path relative to the session's workspace. Undefined for a directory, a path outside the
 * workspace, or without a workspace to place it in.
 */
export function workspaceRelative(filePath: string, workspacePath: string | undefined): string | undefined {
  // `git status` lists a new directory as "dir/": two sessions adding one haven't changed the same file.
  if (!workspacePath || /[\\/]$/.test(filePath) || filePath.startsWith("~")) return undefined;
  const workspace = normalize(workspacePath);
  let file = normalize(filePath);
  if (workspace === undefined || file === undefined) return undefined;
  if (isAbsolute(file)) {
    const base = workspace.endsWith("/") ? workspace : `${workspace}/`;
    if (!file.startsWith(base)) return undefined;
    file = file.slice(base.length);
  }
  return file || undefined;
}

export interface Checkout {
  /** The working tree the session's files are in: sessions with the same one edit the same files on disk. */
  root: string;
  /** What to put before a workspace-relative path to make it relative to `root`: "" or ending in "/". */
  prefix: string;
}

/**
 * The working tree a session's workspace is in. A workspace in a subfolder of its repository names files
 * from there, so without the prefix two packages' `package.json` would look like one file. A worktree
 * outside the repository says nothing about where its root is, so its workspace is taken to be the root.
 */
export function checkoutOf(workspacePath: string, repoPath: string | undefined): Checkout {
  const workspace = normalize(workspacePath) ?? workspacePath;
  const repo = repoPath === undefined ? undefined : normalize(repoPath);
  if (repo === undefined || !workspace.startsWith(`${repo}/`)) return { root: workspace, prefix: "" };
  const below = workspace.slice(repo.length + 1);
  const worktree = NESTED_WORKTREE.exec(below)?.[0] ?? "";
  const inside = below.slice(worktree.length);
  return { root: worktree ? `${repo}/${worktree.replace(/\/$/, "")}` : repo, prefix: inside ? `${inside}/` : "" };
}

/**
 * Where a workspace-relative file is: its working tree, and its path in there. A session in the main
 * checkout may edit files in a worktree nested in it: those are in that worktree, where a session working
 * there names them without the worktree's folder. Undefined for a worktree's own folder.
 */
export function placeOf(file: string, { root, prefix }: Checkout): { root: string; path: string } | undefined {
  const inRoot = `${prefix}${file}`;
  const worktree = NESTED_WORKTREE.exec(inRoot)?.[0];
  if (worktree === undefined) return { root, path: inRoot };
  const path = inRoot.slice(worktree.length);
  return path ? { root: `${root}/${worktree.replace(/\/$/, "")}`, path } : undefined;
}

/** Every session's paths go to every page, so each list is bounded. About 200 files of ordinary length. */
export const MAX_CHANGED_PATHS_TEXT = 8000;

export interface ChangedPaths {
  /** Files an agent logged as changed. */
  changedPaths?: string[];
  /** Files changed according only to the workspace watcher or a git sync. */
  detectedPaths?: string[];
}

/**
 * The files the nodes changed (reads don't count, and a rename counts under both names), relative to the
 * workspace. Past the bound, logged files are kept before auto-detected ones, and newer before older.
 */
export function changedPaths(nodes: readonly MindmapNode[], workspacePath: string | undefined): ChangedPaths {
  const files = new Map<string, { logged: boolean; timestamp: string }>();
  for (const node of nodes) {
    for (const touch of node.files) {
      if (touch.action === "read") continue;
      for (const logged of touch.action === "rename" ? [touch.path, touch.previousPath] : [touch.path]) {
        const file = workspaceRelative(logged, workspacePath);
        if (file === undefined) continue;
        const earlier = files.get(file);
        files.set(file, {
          logged: !isAutoDetected(touch) || earlier?.logged === true,
          timestamp: earlier && earlier.timestamp > touch.timestamp ? earlier.timestamp : touch.timestamp,
        });
      }
    }
  }
  const ranked = [...files].sort(([, a], [, b]) => Number(b.logged) - Number(a.logged) || b.timestamp.localeCompare(a.timestamp));
  const changed: string[] = [];
  const detected: string[] = [];
  let length = 0;
  for (const [file, { logged }] of ranked) {
    length += file.length;
    if (length > MAX_CHANGED_PATHS_TEXT) break;
    (logged ? changed : detected).push(file);
  }
  return { ...(changed.length ? { changedPaths: changed } : {}), ...(detected.length ? { detectedPaths: detected } : {}) };
}
