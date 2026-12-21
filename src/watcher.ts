import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { watch, existsSync, realpathSync, statSync, type FSWatcher } from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import { collectsWorkspaceChanges, fileTouchTarget, recordedPaths, upsertFileTouches } from "./model/file-touch.js";
import { printablePath } from "./model/printable-path.js";
import { now, type Checkout, type EditTouch, type MindmapDocument, type MindmapId } from "./model/schema.js";

const execFileAsync = promisify(execFile);

/** Tool, dependency, cache and build directories, which not every repo ignores. Only files git tracks count in these. */
const FALLBACK_IGNORED_SEGMENTS = new Set([
  "node_modules",
  "dist",
  "build",
  ".next",
  "coverage",
  ".cache",
  ".DS_Store",
  ".gradle",
  ".idea",
  ".kotlin",
  ".venv",
  "__pycache__",
  "target",
  ".turbo",
  ".svelte-kit",
  ".nuxt",
  ".astro",
  ".output",
  ".parcel-cache",
  "out",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
  "DerivedData",
  "Pods",
]);

/** Every path at or under a fallback segment, at any depth. `**` needs glob magic, and a segment can be a file (`.DS_Store`, a `scripts/build`). */
const FALLBACK_PATHSPECS = [...FALLBACK_IGNORED_SEGMENTS].flatMap((segment) => [`:(glob)**/${segment}`, `:(glob)**/${segment}/**`]);

/** Editor and atomic-write temp files: `x~`, `.x.swp`, `x.tmp`, Claude Code's `x.tmp.<pid>.<hex>`, BSD `sed -i`'s `.!<pid>!x`. */
const TEMP_FILE = /(~|\.swp|\.tmp|\.tmp\.\d+\.[0-9a-f]+)$|(^|\/)\.!\d+!/;

/**
 * Paths never worth recording: git's own files, temp files and synapse's data, plus common tool, cache
 * and build directories unless `tracked` says git tracks the path (a repo's own rules are `gitIgnored`'s job).
 */
export function shouldIgnorePath(relPath: string, tracked: boolean): boolean {
  const parts = relPath.split(/[\\/]/);
  if (parts.includes(".git")) return true;
  if (!tracked && parts.some((part) => FALLBACK_IGNORED_SEGMENTS.has(part))) return true;
  // Ignore synapse's own data JSON files if watching the synapse repo itself
  if (parts[0] === "data" && relPath.endsWith(".json")) return true;
  return TEMP_FILE.test(relPath);
}

/** A name of only white space. The data model trims paths and refuses an empty one, so it can't be recorded. */
const isBlank = (filePath: string): boolean => !filePath.trim();

/** Run git in `cwd`, writing `input` to its stdin; "" when it fails (not a repo, no commits yet, nothing matched…). */
async function git(cwd: string, args: string[], input?: string): Promise<string> {
  try {
    const run = execFileAsync("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
    run.child.stdin?.end(input);
    return (await run).stdout;
  } catch {
    return "";
  }
}

/** Those of `paths` that git ignores (honouring .gitignore files, .git/info/exclude and global excludes). */
async function gitIgnored(cwd: string, paths: string[]): Promise<Set<string>> {
  const out = await git(cwd, ["check-ignore", "--stdin", "-z"], paths.join("\0"));
  return new Set(out.split("\0").filter(Boolean));
}

/** The paths git tracks inside the fallback segments, usually none. Empty outside a repo. */
async function gitTrackedInFallback(cwd: string): Promise<string[]> {
  const out = await git(cwd, ["ls-files", "-z", "--", ...FALLBACK_PATHSPECS]);
  return out.split("\0").filter(Boolean);
}

/** Those of `paths` that git lists with `args` (`ls-files` for tracked, `diff --name-only HEAD` for changed). */
async function gitListed(cwd: string, args: string[], paths: string[]): Promise<Set<string>> {
  const listed = new Set<string>();
  // Paths go on the command line, so pass them in chunks to stay under the OS argument limit
  for (let i = 0; i < paths.length; i += 1000) {
    const out = await git(cwd, ["--literal-pathspecs", ...args, "-z", "--", ...paths.slice(i, i + 1000)]);
    for (const p of out.split("\0")) if (p) listed.add(p);
  }
  return listed;
}

/**
 * Git worktrees inside `dir`, relative to it (e.g. `.claude/worktrees/fix`). The repo's ignore rules may
 * not cover them, but their files belong to the sessions working there, not to the checkout around them.
 */
async function nestedWorktrees(dir: string): Promise<string[]> {
  const out = await git(dir, ["worktree", "list", "--porcelain"]);
  return out
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => path.relative(realpathSync(dir), line.slice("worktree ".length)).replace(/\\/g, "/"))
    .filter((rel) => rel && !/^\.\.(\/|$)/.test(rel));
}

/** Worktree folders whose path says which repository they belong to, for when they're gone and git can't. */
const WORKTREE_FOLDER = /^(.+)[\\/]\.(?:claude[\\/])?worktrees[\\/][^\\/]+/;

/** The main checkout of the repository that `dir` is in, the same for all of its worktrees; undefined outside a repository. */
export async function repoRoot(dir: string): Promise<string | undefined> {
  // Relative in the main checkout, absolute in a worktree; --path-format=absolute needs Git 2.31
  const commonDir = (await git(dir, ["rev-parse", "--git-common-dir"])).trim();
  if (commonDir) {
    const resolved = realpathSync(path.resolve(dir, commonDir));
    return path.basename(resolved) === ".git" ? path.dirname(resolved) : resolved;
  }
  const parent = WORKTREE_FOLDER.exec(dir)?.[1];
  return parent && ((await repoRoot(parent)) ?? parent);
}

/** The working tree `dir` is in, and the worktrees nested in it; undefined outside one, or if `dir` is gone. */
export async function checkoutAt(dir: string): Promise<Checkout | undefined> {
  // Two lines; the second, `dir`'s folder in the tree, is empty at its top.
  const [root, prefix = ""] = (await git(dir, ["rev-parse", "--show-toplevel", "--show-prefix"])).split("\n");
  if (!root) return undefined;
  const nested = await nestedWorktrees(root);
  return { root, prefix, ...(nested.length ? { nested } : {}) };
}

/** What `read` found, or null if the mindmap can't be read: to the watcher, that's the same as one that's gone. */
function ifReadable<T>(read: Promise<T | null>): Promise<T | null> {
  return read.catch((err: unknown) => {
    if (err instanceof store.UnreadableMindmapError) return null;
    throw err;
  });
}

/** How long after a checkout, rebase, reset, merge or pull its file events may still arrive. */
const VCS_SETTLE_MS = 30_000;

/** A batch is recorded once its events pause for this long... */
const DEBOUNCE_MS = 600;
/** ...or this long after its first event, so events that never pause can't put it off forever. */
const MAX_WAIT_MS = 3000;
/** How far behind git the fast path's list of paths to keep can fall while files are changing. */
const KEPT_REFRESH_MS = 1000;

/**
 * More touches than this from one batch are recorded as one activity entry, not attached. A mindmap
 * has reached 98,882 entries this way (#22), and it's as many as the activity log holds, so one
 * entry per file would push out everything else in it.
 */
const MAX_BATCH_TOUCHES = 100;

/**
 * Inspect git status and diff --numstat in a workspace directory. Staged renames
 * (`R old -> new`) are reported as renames; everything else as create, modify or delete. Paths are
 * relative to `workspacePath`, as the watcher's are, though git names them from the repository's root.
 */
export async function inspectGitChanges(workspacePath: string): Promise<EditTouch[]> {
  if (!existsSync(workspacePath)) {
    throw new Error(`Workspace path does not exist: ${printablePath(workspacePath)}`);
  }

  // -z: names as they are, NUL-separated. Otherwise git puts those with spaces, quotes or non-ASCII characters in quotes.
  const [prefix, statusOut, numstatOut] = await Promise.all([
    git(workspacePath, ["rev-parse", "--show-prefix"]).then((out) => out.replace(/\n$/, "")),
    git(workspacePath, ["status", "--porcelain", "-z"]),
    git(workspacePath, ["diff", "--numstat", "-z", "HEAD"]),
  ]);

  // `added TAB removed TAB path`; a rename has no path there, and its old and new names follow as two more fields.
  const statsMap = new Map<string, string>();
  const stats = numstatOut.split("\0").values();
  for (const record of stats) {
    const [added, removed, ...rest] = record.split("\t");
    if (removed === undefined) continue;
    let filePath = rest.join("\t");
    if (!filePath) {
      stats.next(); // the old name
      filePath = stats.next().value ?? "";
    }
    statsMap.set(filePath, `+${added}/-${removed} lines`);
  }

  const changes: EditTouch[] = [];
  const timestamp = now();
  // `XY path`; a rename or copy is followed by the name it came from (new then old, the reverse of numstat).
  const records = statusOut.split("\0").values();
  for (const record of records) {
    if (record.length < 4) continue;
    const code = record.slice(0, 2);
    const filePath = record.slice(3);
    const previousPath = /[RC]/.test(code) ? records.next().value : undefined;
    if (shouldIgnorePath(filePath, code !== "??")) continue;

    const diffStat = statsMap.get(filePath);
    const describe = (action: string) => (diffStat ? `Git ${action} (${diffStat})` : `Git ${action}`);
    const fromWorkspace = (p: string) => (prefix ? (path.posix.relative(prefix, p) || ".") + (p.endsWith("/") ? "/" : "") : p);
    const to = fromWorkspace(filePath);
    const from = code.includes("R") && previousPath ? fromWorkspace(previousPath) : undefined;
    const add = (action: "create" | "modify" | "delete", changed: string) => {
      if (!isBlank(changed)) changes.push({ path: changed, action, changes: [], summary: describe(action), timestamp, source: "git" });
    };
    if (from === undefined) {
      add(code.includes("?") || code.includes("A") ? "create" : code.includes("D") ? "delete" : "modify", to);
    } else if (isBlank(from)) {
      add("create", to); // a rename from or to a blank name keeps the half that can be recorded
    } else if (isBlank(to)) {
      add("delete", from);
    } else {
      changes.push({ path: to, action: "rename", previousPath: from, changes: [], summary: describe("rename"), timestamp, source: "git" });
    }
  }

  return changes;
}

/* ------------------------------------------------------------------ */
/*  Active workspace directory watchers                                */
/* ------------------------------------------------------------------ */

interface WorkspaceWatch {
  /** The mindmap this directory's changes are recorded into. */
  mindmapId: MindmapId;
  /** Close the watcher and drop the changes it hasn't recorded yet. */
  close(): void;
}

/** Watched workspace directories, by resolved path. */
const activeWatchers = new Map<string, WorkspaceWatch>();

function stopWatching(resolved: string): void {
  activeWatchers.get(resolved)?.close();
  activeWatchers.delete(resolved);
}

/** The mindmap that file changes in `workspacePath` are recorded into, if this process watches it. */
export function watchedMindmap(workspacePath: string): MindmapId | undefined {
  return activeWatchers.get(path.resolve(workspacePath))?.mindmapId;
}

/** Stop recording file changes into a mindmap (it was deleted or archived). */
export function stopWorkspaceWatcher(mindmapId: MindmapId): void {
  for (const [resolved, watched] of activeWatchers) {
    if (watched.mindmapId === mindmapId) stopWatching(resolved);
  }
}

/**
 * Record file changes in `workspacePath` into `mindmapId`. A directory has one watcher, so when it is
 * already watched its changes go to `mindmapId` from now on: the mindmap last used for that workspace.
 * Another process's watcher gives way at its next change, since the claim says so.
 * It stops at the next change after every task in the mindmap is completed, until a tool reopens it.
 */
export function ensureWorkspaceWatcher(mindmapId: MindmapId, workspacePath?: string): void {
  if (!workspacePath || !existsSync(workspacePath)) return;
  const resolved = path.resolve(workspacePath);
  store.claimWorkspace(resolved, mindmapId);
  // A mindmap gets one directory's changes: if its workspacePath moved, stop watching the old one.
  for (const [dir, watched] of activeWatchers) {
    if (dir !== resolved && watched.mindmapId === mindmapId) stopWatching(dir);
  }
  const watched = activeWatchers.get(resolved);
  if (watched) {
    watched.mindmapId = mindmapId;
    return;
  }

  // Path → whether fs.watch reported a `rename` for it (a file appearing or disappearing) in this batch.
  const pendingFiles = new Map<string, boolean>();
  let batchStart = 0;
  let debounceTimer: NodeJS.Timeout | null = null;
  let flushDeadline = 0;
  let flushing = Promise.resolve();

  // Paths in the fallback segments that go on to flushBatch, which has the final say: what git tracks and what the
  // mindmap lists. Every other event in those segments stops at the fast path, so an install or a build can't fill a
  // batch or hold it back. Until git answers this is empty: the fallback list filters more, never less. It only grows,
  // so that a file `git rm` has just untracked still gets through for flushBatch to find in the mindmap.
  const kept = new Set<string>();
  const keep = (paths: Iterable<string>) => {
    for (const p of paths) kept.add(p);
  };
  const logError = (err: unknown) => console.error(`[synapse] watcher: ${err}`);
  void gitTrackedInFallback(resolved).then(keep);

  // Where git locks the index while a checkout, merge or reset rewrites the worktree. A linked worktree has its own.
  let indexLock: string | undefined;
  void git(resolved, ["rev-parse", "--git-path", "index.lock"]).then((out) => {
    const lock = out.trim();
    if (lock) indexLock = path.resolve(resolved, lock);
  });
  void ifReadable(store.load(mindmapId))
    .then((doc) => keep(doc ? recordedPaths(doc) : []))
    .catch(logError);

  // git can start tracking a path without any event here (`.git` is elsewhere in a linked worktree or from a
  // subdirectory), so any event prompts a look, at most one at a time. Only git: this runs throughout an install,
  // when loading the mindmap each time would be the bigger cost.
  let refreshTimer: NodeJS.Timeout | null = null;
  const refreshKept = () => {
    refreshTimer ??= setTimeout(async () => {
      keep(await gitTrackedInFallback(resolved));
      refreshTimer = null;
    }, KEPT_REFRESH_MS).unref();
  };

  // Whether this watcher still owns the directory: once stopped (and maybe replaced), its batches are dropped.
  const current = () => activeWatchers.get(resolved) === entry;

  // Whether a mindmap in another process claimed the directory since, and is still collecting: its watcher has this batch.
  const takenOver = async () => {
    const claim = await store.workspaceClaim(resolved);
    if (!claim || claim === entry.mindmapId) return false;
    const claimant = await ifReadable(store.load(claim));
    return claimant !== null && collectsWorkspaceChanges(claimant);
  };

  const flushBatch = async () => {
    const batch = new Map(pendingFiles);
    const startedAt = batchStart;
    pendingFiles.clear();
    if (batch.size === 0 || !current()) return;
    if (await takenOver()) {
      if (current()) stopWatching(resolved);
      return;
    }
    const { mindmapId } = entry;

    // Archived (in the viewer, another process), deleted, finished or unreadable mindmaps stop collecting this workspace's changes.
    const record = async (change: (doc: MindmapDocument) => void) => {
      if (!current()) return; // stopped while git ran
      const recorded = await ifReadable(
        store.update(mindmapId, (doc) => {
          if (!collectsWorkspaceChanges(doc)) return false;
          change(doc);
          return true;
        }),
      );
      if (!recorded) stopWorkspaceWatcher(mindmapId);
    };

    // Ask git everything first: store.update holds the mindmap's lock only for the quick change itself.
    const ignored = await gitIgnored(resolved, [...batch.keys()]);
    const worktrees = await nestedWorktrees(resolved);
    const unignored = [...batch].filter(([p]) => !ignored.has(p) && !worktrees.some((w) => p === w || p.startsWith(`${w}/`)));
    const tracked = await gitListed(resolved, ["ls-files"], unignored.map(([p]) => p));
    // `git rm` has already taken a file out of the index, so a deleted path the mindmap lists counts as tracked.
    // No other deleted path does: removing node_modules mustn't reach the rebase and churn counts below.
    const mindmap = await ifReadable(store.load(mindmapId));
    const listed = mindmap ? recordedPaths(mindmap) : new Set<string>();
    keep(listed);
    const entries = unignored.filter(([p]) => !shouldIgnorePath(p, tracked.has(p) || (listed.has(p) && !existsSync(path.join(resolved, p)))));
    const paths = entries.map(([p]) => p);
    if (paths.length === 0) return;
    const rebasing = (await git(resolved, ["rev-parse", "--git-path", "rebase-merge", "--git-path", "rebase-apply"]))
      .split("\n")
      .some((p) => p && existsSync(path.resolve(resolved, p)));
    if (rebasing) {
      await record((doc) => store.recordActivity(doc, `Git rebase in progress: ${paths.length} file change(s) not attributed to a task`));
      return;
    }

    // A checkout, reset, merge or pull rewrites the worktree to match the new HEAD; that churn isn't
    // the agent's edits. HEAD's reflog says what last moved it and when (a commit is the agent's own).
    // Files that now match HEAD came from git; files that differ from it were edited on top.
    // `%gd` with --date=unix is `HEAD@{<seconds>}`: when HEAD moved (not when its commit was made).
    const [selector = "", operation = ""] = (await git(resolved, ["reflog", "-1", "--date=unix", "--format=%gd%x00%gs", "HEAD"])).trim().split("\0");
    const movedAt = Number(/@\{(\d+)\}/.exec(selector)?.[1] ?? 0);
    const vcsMoved = operation !== "" && !operation.startsWith("commit") && movedAt * 1000 >= startedAt - VCS_SETTLE_MS;
    // --relative: paths relative to the workspace, like ls-files, even when it's a subdirectory of the repo
    const changed = vcsMoved ? await gitListed(resolved, ["diff", "--relative", "--name-only", "HEAD"], paths) : new Set<string>();
    // store.update only writes the mindmap if this changed it.
    await record((doc) => {
      let churn = 0;
      const recorded = recordedPaths(doc);

      // Classify by the file's state before the batch, not by event type: editors and git replace files
      // by renaming a temp over them, which fs.watch reports as `rename` just like a new file.
      const touches: [string, "create" | "modify" | "delete"][] = [];
      for (const [relPath, renamed] of entries) {
        const stat = statSync(path.join(resolved, relPath), { throwIfNoEntry: false });
        if (stat?.isDirectory()) continue; // a new directory; the files written into it have their own events
        const exists = stat !== undefined;
        if (vcsMoved && (tracked.has(relPath) ? !changed.has(relPath) : !exists)) {
          churn++;
          continue;
        }
        const known = tracked.has(relPath) || recorded.has(relPath);
        if (!exists) {
          if (known) touches.push([relPath, "delete"]); // else it came and went within the batch
        } else {
          touches.push([relPath, known || !renamed ? "modify" : "create"]);
        }
      }
      if (churn > 0) store.recordActivity(doc, `Git ${operation}: ${churn} file change(s) not attributed to a task`);
      if (touches.length === 0) return;
      if (touches.length > MAX_BATCH_TOUCHES) {
        store.recordActivity(doc, `Bulk workspace change: ${touches.length} files changed (not attached individually)`);
        return;
      }

      const targetNode = fileTouchTarget(doc);
      upsertFileTouches(
        targetNode,
        touches.map(([relPath, action]) => ({ path: relPath, action, changes: [], summary: `Auto-detected file ${action}`, timestamp: now(), source: "watcher" })),
      );
      for (const [relPath, action] of touches) store.recordActivity(doc, `File ${action}: ${printablePath(relPath)}`, { nodeId: targetNode.id, file: relPath });
    });
  };

  // One batch at a time, so two flushes never load and save the document over each other.
  const flush = () => {
    // A long checkout moves HEAD last, so a batch recorded now would look like edits. Wait for git, but not for
    // a lock a crashed git left behind.
    if (indexLock && existsSync(indexLock) && Date.now() - batchStart < VCS_SETTLE_MS) {
      debounceTimer = setTimeout(flush, DEBOUNCE_MS);
      return;
    }
    debounceTimer = null;
    flushing = flushing.then(flushBatch).catch(logError);
  };

  let watcher: FSWatcher;
  try {
    watcher = watch(resolved, { recursive: true }, (eventType, filename) => {
      if (!filename) return;
      const relPath = filename.replace(/\\/g, "/");
      refreshKept();
      if (isBlank(relPath) || shouldIgnorePath(relPath, kept.has(relPath))) return; // a kept path only gets as far as flushBatch, which asks git

      if (pendingFiles.size === 0) batchStart = Date.now();
      pendingFiles.set(relPath, pendingFiles.get(relPath) === true || eventType === "rename");

      const eventAt = Date.now();
      if (!debounceTimer) flushDeadline = eventAt + MAX_WAIT_MS;
      if (eventAt >= flushDeadline) return; // the timer is due: restarting it for every event could keep it from ever firing
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(flush, Math.min(DEBOUNCE_MS, flushDeadline - eventAt));
    });
  } catch {
    return; // Recursive watch may fail on unsupported mounts; fail gracefully
  }
  watcher.unref();

  const entry: WorkspaceWatch = {
    mindmapId,
    close() {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = null;
      if (refreshTimer) clearTimeout(refreshTimer);
      pendingFiles.clear();
      watcher.close();
    },
  };
  activeWatchers.set(resolved, entry);
}
