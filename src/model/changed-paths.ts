/**
 * Which files a session changed, as paths two sessions can be compared by. The store lists them for each
 * session and the viewer compares them, so like kinds.ts this has no runtime dependencies beyond file-stats.ts.
 */

import { isAutoDetected } from "./file-stats.js";
import type { Checkout, MindmapNode } from "./schema.js";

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

/**
 * `workspaceRelative`, also taking an absolute path under the workspace's real path, which differs from
 * `workspacePath` when a symlink leads there.
 */
export function sessionRelative(filePath: string, workspacePath: string | undefined, checkout: Checkout | undefined): string | undefined {
  return workspaceRelative(filePath, workspacePath) ?? (workspacePath && checkout ? workspaceRelative(filePath, `${checkout.root}/${checkout.prefix}`) : undefined);
}

/**
 * The working tree a session's workspace is in: what git said, or for a session without that, a guess from
 * its paths. The guess takes a subfolder of the repository to be in the main checkout or in a worktree in
 * one of the usual folders, and any other workspace to be the top of a tree.
 */
export function checkoutOf(workspacePath: string, repoPath: string | undefined, known?: Checkout): Checkout {
  if (known) return { ...known, root: normalize(known.root) ?? known.root };
  const workspace = normalize(workspacePath) ?? workspacePath;
  const repo = repoPath === undefined ? undefined : normalize(repoPath);
  if (repo === undefined || !workspace.startsWith(`${repo}/`)) return { root: workspace, prefix: "" };
  const below = workspace.slice(repo.length + 1);
  const worktree = NESTED_WORKTREE.exec(below)?.[0] ?? "";
  const inside = below.slice(worktree.length);
  return { root: worktree ? `${repo}/${worktree.replace(/\/$/, "")}` : repo, prefix: inside ? `${inside}/` : "" };
}

/** The top folders of the working trees that these sessions are in or know of. */
export function worktreeRoots(checkouts: readonly Checkout[]): string[] {
  return checkouts.flatMap(({ root, nested = [] }) => [root, ...nested.map((folder) => `${root}/${folder}`)]);
}

/**
 * Where a workspace-relative file is: its working tree, and its path in there. A session may edit files in
 * a worktree nested in its own tree: those are in that worktree, where a session working there names them
 * without the worktree's folder. `roots` are the known worktrees; one in a usual folder needn't be among
 * them. Undefined for a worktree's own folder.
 */
export function placeOf(file: string, { root, prefix }: Checkout, roots: readonly string[] = []): { root: string; path: string } | undefined {
  const inRoot = `${prefix}${file}`;
  const full = `${root}/${inRoot}`;
  let worktree = NESTED_WORKTREE.exec(inRoot)?.[0].replace(/\/$/, "");
  // The deepest of the known trees inside this one that holds the file.
  for (const other of roots) {
    if (!other.startsWith(`${root}/`) || (full !== other && !full.startsWith(`${other}/`))) continue;
    const folder = other.slice(root.length + 1);
    if (folder.length > (worktree?.length ?? 0)) worktree = folder;
  }
  if (worktree === undefined) return { root, path: inRoot };
  const path = inRoot.slice(worktree.length + 1);
  return path ? { root: `${root}/${worktree}`, path } : undefined;
}

/** Sessions that haven't changed for this long aren't compared: their changes are likely settled. */
export const COMPARED_WITHIN_MS = 24 * 60 * 60 * 1000;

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
export function changedPaths(nodes: readonly MindmapNode[], workspacePath: string | undefined, checkout?: Checkout): ChangedPaths {
  const files = new Map<string, { logged: boolean; timestamp: string }>();
  for (const node of nodes) {
    for (const touch of node.files) {
      if (touch.action === "read") continue;
      for (const logged of touch.action === "rename" ? [touch.path, touch.previousPath] : [touch.path]) {
        const file = sessionRelative(logged, workspacePath, checkout);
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
