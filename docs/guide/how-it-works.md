# How It Works

## Architecture

```text
 ┌──────────────┐  stdio (MCP)  ┌───────────────────┐   writes   ┌──────────────────────────┐
 │ Coding agent │ ────────────▶ │ Synapse MCP server│ ─────────▶ │ SYNAPSE_DATA_DIR         │
 │ (any client) │               │ synapse-mindmap   │            │  mm_xxxxxxxx.json  …     │
 └──────────────┘               │ mcp               │            └────────────┬─────────────┘
                                └─────────┬─────────┘                         │ fs watch
                                          │ fs watch + git                    ▼
                                ┌─────────▼─────────┐            ┌──────────────────────────┐
                                │ Your workspace    │            │ Viewer server            │
                                │ (git repository)  │            │ synapse-mindmap viewer   │
                                └───────────────────┘            └────────────┬─────────────┘
                                                                              │ SSE
                                                                              ▼
                                                                         Browser UI
```

- **The MCP server** (`synapse-mindmap mcp`) is a stdio process that the client starts. Each tool call loads a mindmap document, changes it, and writes it back as `<mindmapId>.json` in the data directory.
- **The data directory** (`SYNAPSE_DATA_DIR`, default `~/.synapse/data`) is the only shared state. There is no database. Besides the mindmaps, it holds their short-lived lock files and one small `.claim` file per watched workspace. The server and the viewer only share these files, so they can start and stop independently, and several agents or sessions can write to the same directory at once.
- **Writes take a lock.** A process writing a mindmap holds `<mindmapId>.json.lock`, which records its process ID, so a write can't overwrite another process's change. A lock left by a process that has died is taken over. If a live process keeps the lock for more than 15 seconds, the tool call or viewer action waiting for it fails with an error that names the process.
- **The viewer** (`synapse-mindmap viewer`) is a small HTTP server on `127.0.0.1` that reads the same store and watches the data directory. When a file changes, it pushes a `mindmap_updated` event to the browser over Server-Sent Events. Updates are debounced per file, so concurrent writes from different sessions don't hide each other. The browser then fetches that mindmap again.
- **Mindmap IDs** must match `[A-Za-z0-9_-]+`. Every lookup by the MCP tools and the viewer checks this, so an ID can't point outside the data directory.

### Viewer HTTP API

| Route | Description |
|---|---|
| `GET /` | The viewer page (`viewer/index.html`) |
| `GET /app.js` | The bundled viewer script |
| `GET /logo.png`, `GET /favicon.png` | Images |
| `GET /api/mindmaps` | `{ mindmaps, unreadable }`. `mindmaps` is the session list, newest first: `id`, `title`, `workspacePath`, `repoPath`, `updatedAt`, `createdAt`, `nodeCount`, `completedTasks`, `totalTasks`, `blockedTasks`, `activeTask`, `fileCount`, `loggedFileCount` (the files an agent logged), `searchText` (node labels and notes, cut to about 8,000 characters), `changedPaths`, `detectedPaths` and `checkout` (the [files it changed](#comparing-sessions-files)), and `archivedAt` when the session is archived. `unreadable` lists files that can't be read, as `{ id, error }` |
| `GET /api/mindmaps/:id` | One full mindmap document, or `500` if it can't be read |
| `DELETE /api/mindmaps/:id` | Deletes a mindmap and returns `{ id, deleted: true }`, or `404` if the ID is invalid or there's no such mindmap |
| `POST /api/sync-git` | Body `{ "mindmapId": "…", "workspacePath"?: "…" }`. Runs [git sync](#git-sync) and returns `{ synced, mindmap }` |
| `POST /api/archive` | Body `{ "mindmapId": "…", "archived": true \| false }`. Archives or restores a session without changing its `updatedAt`, and returns `{ id, archivedAt }` (`null` once restored) |
| `GET /events` | SSE stream of events with a `type` and a `timestamp`: `connected`, `mindmap_updated` with `id` and `item` (the session's entry in the list), `mindmap_unreadable` with `id` and `error`, and `mindmap_deleted` with `id` |

All routes return `403` unless the `Host` header is `localhost`, `127.0.0.1`, or `[::1]` on the viewer's port. This protects against DNS rebinding. The `POST` and `DELETE` routes reject a cross-origin `Origin` with `403`. Both `POST` routes also require `Content-Type: application/json` and validate `mindmapId`. `POST /api/sync-git` also needs a `workspacePath`, either from the mindmap or from the request body.

### Comparing sessions' files

The viewer warns when [two sessions changed the same file](./viewer#when-two-sessions-change-the-same-file). Each session's list entry carries the files it changed, relative to its `workspacePath`: `changedPaths` for those an agent logged and `detectedPaths` for those only the watcher or a git sync found. Both are left out of archived and finished sessions and of ones that haven't changed for a day, and together hold up to 8,000 characters. The entry's [`checkout`](#data-model), sent with them, says where those paths are. The browser does the comparing, over the whole list, each time an entry changes. So one session's update also corrects the warnings on every other session, without the server sending them again.

## Git sync and the workspace watcher

The agent doesn't have to log every file by hand. Two mechanisms attach changed files automatically.

### Git sync

Git sync runs when the agent calls `sync_git_status` or when you click **⎇ Sync Git** in the viewer. It runs `git status --porcelain -z` and `git diff --numstat -z HEAD` in the workspace and attaches each changed file to the active task:

| Git status | Action recorded |
|---|---|
| Untracked (`??`) or added (`A`) | `create` |
| Deleted (`D`) | `delete` |
| Staged rename (`R old -> new`) | `rename`, with `previousPath` |
| Anything else | `modify` |

Each file gets a summary such as `Git modify (+12/-3 lines)`. Paths that the workspace watcher ignores (see below) are skipped here too.

::: tip Renames
Git only reports a rename when it's **staged** (`git mv`, or `git add` on both paths). An unstaged rename shows up as a delete plus a create. When a rename is recorded with `previousPath`, it takes over the entry previously logged under the old path.
:::

### Workspace watcher

When a mindmap has a `workspacePath`, the MCP server watches that directory recursively. It starts watching when `create_mindmap` is called with `workspacePath`, and whenever a tool changes a mindmap that has one, unless every task in that mindmap is completed. Each directory has one watcher, which records into the mindmap that a tool changed most recently for that directory. So when an agent starts a new mindmap in the same repo, the earlier one stops collecting its edits. This holds across MCP server processes too, such as two terminals in one repo: a small `<hash>.claim` file in the data directory names the mindmap a tool changed last, and a process with another mindmap stops watching at its next file change. It starts again the next time a tool changes its mindmap. A file event doesn't say who made the change, so while two sessions edit the same directory, each edit goes to whichever one a tool changed last. To keep them apart, give each session its own [git worktree](https://git-scm.com/docs/git-worktree). File events are batched until they pause for 600 ms, or for at most about 3 seconds when they don't pause, and attached to the active task as `create`, `modify`, or `delete`, with the summary `Auto-detected file <action>` and `source: "watcher"`, which tells them from what an agent logged. A git sync marks its touches `source: "git"` in the same way. If an agent logs or reads the same file, the agent's touch wins. The watcher:

- Classifies a file by its state before the batch, not by the kind of file event: a file git tracks or that the mindmap already lists is a `modify`, even when an editor or git saved it by renaming a temp file over it. A file that appears and disappears within one batch is skipped.
- In a git repo, skips whatever the repo ignores: its `.gitignore` files, `.git/info/exclude` and global excludes.
- Skips git worktrees inside the watched directory, such as `.claude/worktrees/*`, even when the repo doesn't ignore them. Their files belong to the sessions working there.
- Leaves out changes made by git itself. After a checkout, reset, merge or pull, files that now match `HEAD` exactly are recorded as one activity entry, such as `Git checkout: moving from main to fix: 277 file change(s) not attributed to a task`; files that differ from `HEAD` are still recorded. While a rebase is in progress, no changes are recorded. A batch waits while git holds the index lock, for up to 30 seconds, so a slow checkout isn't recorded before it finishes.
- Summarizes a batch of more than 100 files. Instead of attaching them to the task, it records one activity entry, such as `Bulk workspace change: 842 files changed (not attached individually)`, so that codegen or a bulk delete doesn't bloat the mindmap. Changes left out as git's own don't count towards the 100.

- Runs inside the MCP server process, so it stops when the client stops the server. After a restart it starts again the next time a tool changes the mindmap.
- Stops when its mindmap is deleted or moves to another `workspacePath`, or once it has changes to record into a mindmap that was archived in the viewer, can't be read, or has all its tasks completed, or that another process's mindmap has taken over. A mindmap that has since finished, been archived or been deleted doesn't count. Changes it hadn't recorded yet are dropped, including an edit still waiting in the 600 ms batch when the last task is completed.
- Starts again for a finished mindmap when a tool gives it an open task. Until then, `log_file_touch` and git sync still record into it. A mindmap with no tasks at all isn't finished, so it keeps collecting.
- Skips `node_modules`, `dist`, `build`, `.next`, `coverage`, `.cache`, `.DS_Store`, `.gradle`, `.idea`, `.kotlin`, `.venv`, `__pycache__`, `target`, `.turbo`, `.svelte-kit`, `.nuxt`, `.astro`, `.output`, `.parcel-cache`, `out`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache`, `.tox`, `DerivedData` and `Pods`, inside a repo or not, unless git tracks the file. So an `npm install` is left out even in a repo with no `node_modules` rule, while a committed `dist/bundle.js` is still recorded. These events are dropped as they arrive, so an install or a watch build can't hold back a real edit. The same goes for a new source file in a folder with one of these names, such as `src/target/`, until git tracks it. The watcher checks what git tracks in these folders when it starts and about a second after any file event, so a file committed later counts from then on. In a repo, deleting a file the mindmap already lists is recorded too, even once `git rm` has untracked it.
- Always skips `.git`, `data/*.json`, directories, and editor and atomic-write temp files (`*~`, `*.swp`, `*.tmp`, `*.tmp.<pid>.<hex>`, `.!<pid>!*`).
- Doesn't detect renames.
- Fails silently where recursive file watching isn't supported.

### Where files are attached

`log_file_touch`, git sync, and the watcher all pick the target node the same way:

1. The node ID passed explicitly (`nodeId` / `targetNodeId`), if it exists. `log_file_touch` also starts a `planned` task it is given, so the watcher's changes follow it from then on.
2. Otherwise, the most recently updated node with status `in_progress`.
3. Otherwise, a top-level **Touched Files** node, which is created if it doesn't exist. The watcher never gets this far in a mindmap whose tasks are all completed: it stops instead, so unrelated later work doesn't pile up there.

## Questions for the user

The MCP server and the viewer are separate processes that share only the data directory. When an agent calls [`wait_for_answer`](../reference/tools#wait-for-answer), the server writes the question to `<mindmap id>.questions`, the viewer stores your answer there, and the waiting call picks it up. It is a file of its own so that waiting doesn't change the mindmap's "last updated" time. It records the waiting server's process ID, so the viewer can tell a killed server from a waiting one. This needs both on the same machine: an MCP server inside a container that shares the data directory with a viewer outside it shows no answer box.

## Data model

A mindmap is one JSON document:

```json
{
  "id": "mm_Ab12Cd34",
  "title": "Add rate limiting",
  "workspacePath": "/Users/me/code/api",
  "createdAt": "2026-10-17T09:00:00.000Z",
  "updatedAt": "2026-10-17T09:12:41.000Z",
  "nodes": {
    "root": { "id": "root", "label": "Add rate limiting", "type": "root", "status": "in_progress", "parent": null, "children": ["n_x1y2z3"] },
    "n_x1y2z3": {
      "id": "n_x1y2z3",
      "label": "Add limiter middleware",
      "type": "task",
      "status": "in_progress",
      "parent": "root",
      "children": [],
      "files": [
        {
          "path": "src/middleware/rateLimit.ts",
          "action": "create",
          "lines": "1-48",
          "summary": "Token bucket per IP",
          "changes": [{ "kind": "add", "symbol": "rateLimit", "detail": "Express middleware" }],
          "timestamp": "2026-10-17T09:12:41.000Z"
        }
      ]
    }
  },
  "links": [],
  "activityLog": [{ "timestamp": "2026-10-17T09:12:41.000Z", "message": "[CREATE] src/middleware/rateLimit.ts (1 add) …" }]
}
```

A mindmap with a `workspacePath` in a git repository also has `repoPath`, the repository's main checkout, which is the same for all of its worktrees. It's saved by `create_mindmap` and `sync_git_status`, so it outlasts a deleted worktree. For a mindmap saved without one, the viewer asks git, and if the folder is gone it recognizes `<repo>/.claude/worktrees/<name>` and `<repo>/.worktrees/<name>` from the path. Any other deleted worktree keeps a group of its own.

`create_mindmap` and `sync_git_status` also save `checkout`, the git working tree the workspace is in:

```json
"checkout": { "root": "/Users/me/code/api", "prefix": "packages/web/", "nested": ["trees/fix"] }
```

| Field | Description |
|---|---|
| `root` | The tree's top folder, as a real path, so symlinks are resolved |
| `prefix` | The workspace's folder within it: `""`, or ending in `/` |
| `nested` | The repository's other worktrees inside this tree, relative to `root`, at the time it was saved. Left out when there are none |

It's optional. It's absent outside a repository and on mindmaps saved before it existed. For those, the viewer asks git when it lists a session it has to compare, once per workspace, without writing to the file. If git can't say, as for a deleted folder, the browser guesses from `workspacePath` and `repoPath`.

An archived session also has `archivedAt`, the time it was archived in the viewer.

IDs are generated: `mm_…` for mindmaps, `n_…` for nodes, and `l_…` for links. The root node is always `root`.

### Node types

| Group | Type | Use for |
|---|---|---|
| Plan | `root` | The mindmap's root (created automatically) |
| | `plan`, `task` | Plan steps and sub-tasks (`task` is the default) |
| | `file`, `code` | Nodes for a specific file or code region |
| | `note` | Free-form notes |
| Mental model (HLD) | `component` | Modules, services, layers, classes |
| | `data_flow` | Pipelines, protocols, state transitions |
| | `decision` | Design choices and their trade-offs |
| | `hypothesis` | What the agent suspects, such as the cause of a bug |
| | `risk` | Edge cases, bottlenecks, invariants to watch |

Progress counts only plan nodes. Mental-model concepts, `file` nodes, and `note` nodes don't count as tasks.

### Statuses

Only task nodes (`plan`, `task`, `code`) have a status: `planned` (the default), `in_progress`, `completed`, or `blocked`. The root, notes, file nodes and mental-model concepts have no status, so they never affect progress.

### Links

A link is a labeled, directed arrow between any two nodes: `{ id, from, to, label, style?, notes? }`. `style` is `solid` (the default), `dashed` (common for hypotheses and soft dependencies), or `animated` (common for live streams and events). A link is identified by its `from` + `to` + `label`. Writing the same link again updates its style and notes instead of adding a duplicate. Removing a node also removes its links.

### FileTouch

A file attached to a node:

| Field | Description |
|---|---|
| `path` | File path, relative to the workspace or absolute |
| `action` | `read`, `create`, `modify` (default), `delete`, or `rename` |
| `previousPath` | The old path, when `action` is `rename` |
| `lines` | Line range, such as `"45-120"` |
| `symbols` | Names of the functions, classes, or types touched |
| `changes` | Symbol-level `CodeChange` entries |
| `summary` | A short description |
| `source` | `watcher` or `git` when the workspace watcher or a git sync found the touch. Absent when an agent logged it |
| `timestamp` | When the touch was recorded (set automatically) |

Logging the same path on the same node again updates the existing entry instead of adding another. New fields replace old ones, and `changes` are merged.

### CodeChange and change kinds

A `CodeChange` is `{ kind, symbol, previousSymbol?, detail? }`. For renames, `symbol` is the new name and `previousSymbol` is the old one. Changes are merged on `kind` + `symbol`, so logging `fix validateToken` twice keeps a single entry, with the later details.

| Glyph | Kind | Viewer label | Example |
|---|---|---|---|
| `+` | `add` | Added | `add isExpired`: new helper |
| `~` | `modify` | Modified | `modify loadConfig`: reads a new env var |
| `✱` | `fix` | Fixed | `fix validateToken`: compare in UTC |
| `⟲` | `refactor` | Refactored | `refactor SessionStore`: extract interface |
| `↦` | `rename` | Renamed | `rename checkAuth → requireAuth` |
| `−` | `remove` | Removed | `remove legacyLogin` |
| `✓` | `test` | Tested | `test "rejects expired tokens"` |

### Activity log

Every change appends an entry to `activityLog`, newest first, with a timestamp, a message, and optionally `nodeId` and `file`. An entry that changes a task's status also has `status`, the task's new status, which the viewer's timeline reads. A task that `create_mindmap` or `map_architecture` sets to anything but planned gets an entry of its own for this. A `remove_node` entry lists the nodes it removed in `removedIds`. Entries written before `status` existed are recognized by their message. Each mindmap keeps 100 entries. When the log is full, the oldest `File <action>: <path>` entry from the workspace watcher goes first, so a busy workspace can't push out the rest of the session's history. Only a log with none of those loses its oldest entry, and a log with nothing else has no room for more of them.
