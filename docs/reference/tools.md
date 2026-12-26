# MCP Tools

The Synapse server provides 17 tools. Agents normally only need the first six. The rest are for inspecting and editing mindmaps.

| Tool | Purpose |
|---|---|
| [`create_mindmap`](#create-mindmap) | Start a mindmap with a plan |
| [`map_architecture`](#map-architecture) | Record the mental model / HLD in one call |
| [`log_file_touch`](#log-file-touch) | Attach a file and its symbol-level changes |
| [`update_plan_status`](#update-plan-status) | Move a task forward and start the next one |
| [`wait_for_answer`](#wait-for-answer) | Ask the user a question and wait for the answer |
| [`write_handoff`](#write-handoff) | Leave the user what to settle, what was chosen, and what to read first |
| [`sync_git_status`](#sync-git-status) | Attach all uncommitted git changes |
| [`link_nodes`](#link-nodes) | Draw a labeled arrow between two nodes |
| [`unlink_nodes`](#unlink-nodes) | Remove links between two nodes |
| [`add_node`](#add-node) | Add a task, concept, or note |
| [`update_node`](#update-node) | Edit a node, move it, or remove its file touches |
| [`remove_node`](#remove-node) | Delete a node and its subtree |
| [`get_plan_summary`](#get-plan-summary) | Progress report in Markdown |
| [`list_mindmaps`](#list-mindmaps) | List stored mindmaps |
| [`get_mindmap`](#get-mindmap) | Full mindmap JSON |
| [`render_mindmap`](#render-mindmap) | Render as a Mermaid mindmap or flowchart, text, or JSON |
| [`delete_mindmap`](#delete-mindmap) | Delete a mindmap |

**Return values.** Tools that modify a mindmap return a short JSON acknowledgement, not the whole document (which soon outgrows MCP clients' output limits): `mindmapId`, a one-line `summary`, and the nodes the call created or changed as `{ id, label, type, parent, status? }`, so the agent can read back generated node IDs. `create_mindmap` lists every plan node under `nodes`, `map_architecture` lists each `key` with its node, and `update_plan_status` adds `next`, and `log_file_touch` adds `fileNode` when `createChildNode` is set. `link_nodes`, `unlink_nodes`, `remove_node` and `delete_mindmap` return just `mindmapId` and `summary`. Use [`get_mindmap`](#get-mindmap) for the full document. Every input is validated before anything changes. Invalid input (an unknown enum value, a rename without `previousPath`, an ID with characters outside `[A-Za-z0-9_-]`) and impossible requests (an unknown or unreadable mindmap, an unknown node, a status on a node that isn't a task, a link that doesn't exist, a move under the node's own subtree) come back as MCP tool errors (`isError: true`) with a message saying what to fix, and nothing is saved.

**Enums used below**

- *NodeType*: `plan`, `task`, `file`, `code`, `note`, `component`, `data_flow`, `hypothesis`, `decision`, `risk`
- *TaskStatus*: `planned`, `in_progress`, `completed`, `blocked`. Only task nodes (`plan`, `task`, `code`) have a status; setting one on any other node is an error.
- *FileAction*: `read`, `create`, `modify`, `delete`, `rename`
- *ChangeKind*: `add`, `modify`, `fix`, `refactor`, `rename`, `remove`, `test`
- *LinkStyle*: `solid`, `dashed`, `animated`

See [How It Works → Data model](../guide/how-it-works#data-model) for what these mean.

## `create_mindmap`

Create a new mindmap to track a coding plan, touched files, and the agent's mental model / HLD of the code.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `title` | string | ✓ | Title of the mindmap / task |
| `rootLabel` | string | | Label for the root node (defaults to `title`) |
| `workspacePath` | string | | Absolute path to the project workspace/repo. Its repository is saved as `repoPath`, which is how the viewer groups worktrees, and its working tree as [`checkout`](../guide/how-it-works#data-model). It's used by git sync, and it starts the [workspace watcher](../guide/how-it-works#workspace-watcher), unless the plan has at least one task and all its tasks are completed. |
| `initialPlan` | PlanItem[] | | Plan steps to create under the root |

*PlanItem*: `{ label: string (required), type?: NodeType, status?: TaskStatus, notes?: string, children?: PlanItem[] }`. Children are one level deep, so they don't have their own `children`. `type` defaults to `task` and `status` defaults to `planned`.

```json
{
  "title": "Add rate limiting",
  "workspacePath": "/Users/me/code/api",
  "initialPlan": [
    { "label": "Read the auth flow", "status": "in_progress" },
    { "label": "Add limiter middleware" },
    { "label": "Write tests", "children": [{ "label": "Burst test" }] }
  ]
}
```

## `map_architecture`

Batch-record the agent's mental model & High-Level Design (HLD) of the codebase: components, data flows, hypotheses, design decisions, risks, and directed flow links between them.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `parentId` | string | | Parent node for the new nodes. If omitted, uses the top-level "Code Mental Model (HLD)" branch, creating it if needed. |
| `nodes` | HldNode[] | ✓ | Nodes to create or update |
| `links` | HldLink[] | | Directed links between node keys or existing node IDs |

*HldNode*:

| Field | Type | Required | Description |
|---|---|---|---|
| `key` | string | ✓ | A short key (such as `mcp_server`) used to refer to this node in `links` and `parentKey`. If it matches an existing node ID, that node is **updated** instead of created. |
| `label` | string | ✓ | Name of the component, flow, hypothesis, or decision |
| `type` | string | | One of `component` (default), `data_flow`, `hypothesis`, `decision`, `risk`, `code`, `note` |
| `status` | TaskStatus | | Task types only |
| `notes` | string | | How the agent thinks about this piece, why it matters, trade-offs. On an existing node, this replaces its notes (an empty string clears them), and leaving it out keeps them. |
| `parentKey` | string | | Key from this call, or an existing node ID, to nest this node under |
| `files` | FileTouch[] | | Files that implement this concept (same fields as [`log_file_touch`](#log-file-touch); `path` required) |

*HldLink*: `{ from: string, to: string, label: string, style?: LinkStyle, notes?: string }` (`from`, `to`, and `label` are required). Links that refer to unknown keys are skipped.

```json
{
  "mindmapId": "mm_Ab12Cd34",
  "nodes": [
    { "key": "api", "label": "HTTP API", "type": "component", "files": [{ "path": "src/server.ts", "action": "read" }] },
    { "key": "store", "label": "Session store", "type": "component" },
    { "key": "why_redis", "label": "Use Redis for counters", "type": "decision", "notes": "Shared across instances" },
    { "key": "clock_skew", "label": "Clock skew between nodes", "type": "risk" }
  ],
  "links": [
    { "from": "api", "to": "store", "label": "reads/writes" },
    { "from": "why_redis", "to": "store", "label": "shapes", "style": "dashed" }
  ]
}
```

## `log_file_touch`

Record that a file was read, created, modified, renamed, or deleted, along with symbol-level `changes`.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `nodeId` | string | | Task or component to attach to. Defaults to the active `in_progress` node ([how the target is chosen](../guide/how-it-works#where-files-are-attached)). A `planned` task passed here is started (`in_progress`), so auto-detected changes follow it. |
| `path` | string | ✓ | File path, such as `src/tools.ts` |
| `action` | FileAction | | Defaults to `modify` |
| `previousPath` | string | | The old path, when `action` is `rename` |
| `lines` | string | | Line range touched, such as `45-120` |
| `symbols` | string[] | | Functions, classes, or types touched |
| `changes` | CodeChange[] | | Symbol-level changes (see below) |
| `summary` | string | | What changed in this file |
| `createChildNode` | boolean | | If `true`, also creates (or updates) a visible `file` child node under the target |

*CodeChange*: `{ kind: ChangeKind (required), symbol: string (required), previousSymbol?: string, detail?: string }`. For renames, `symbol` is the new name.

If other tasks are still `in_progress`, the reply includes a `hint` naming them, as a reminder to call `update_plan_status` when they're done.

```json
{
  "mindmapId": "mm_Ab12Cd34",
  "path": "src/auth/token.ts",
  "lines": "12-58",
  "summary": "Fix expiry check and rename guard",
  "changes": [
    { "kind": "fix", "symbol": "validateToken", "detail": "compare in UTC" },
    { "kind": "add", "symbol": "isExpired" },
    { "kind": "rename", "previousSymbol": "checkAuth", "symbol": "requireAuth" }
  ]
}
```

Logging the same path on the same node again updates the existing entry. Changes are merged on `kind` + `symbol`. The activity log records a tally such as `(1 add, 1 fix, 1 rename)`.

## `update_plan_status`

Update the status of a plan/task node and, optionally, start the next task in the same call.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `nodeId` | string | ✓ | Task node to update |
| `status` | string | ✓ | `planned`, `in_progress`, `completed`, or `blocked` |
| `notes` | string | | Status note or completion summary (replaces the node's notes) |
| `nextNodeId` | string | | Node to mark `in_progress` |

## `wait_for_answer`

Ask the user a question the agent can't continue without, and wait for them to answer it in the [viewer](../guide/viewer#answering-a-waiting-agent). Setting a task to `blocked` with `update_plan_status` replies with a hint to use it.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `nodeId` | string | ✓ | The task node that needs the answer |
| `question` | string | ✓ | The question for the user, up to 4000 characters |

The call marks the task `blocked` with the question as its notes, then waits. When the user sends an answer, the call returns it as `answer`, sets the task to `in_progress` and records it in the activity log.

A call doesn't wait for ever, because clients cut long calls off. It waits 50 seconds, or 25 minutes for a client that names itself `claude-code`, and sends a progress notification every 20 seconds if the client asked for progress. When it ends without an answer it returns a normal result with `answered: false`, telling the agent to call again with the same arguments, and after about 30 minutes in all to end its turn and ask in chat.

- Calling again with the same `question` carries on waiting for it. The question stays open for 20 seconds after a call, so an answer sent in between isn't lost.
- An answer that reaches Synapse but not the agent, because the call was cancelled or ran out first, is kept. A later call with the same question returns it, as long as the task is still blocked on that question.
- The wait ends if the task is unblocked or removed, or the mindmap deleted. If the MCP server is killed, the viewer notices within a second.

Returns: `mindmapId`, `nodeId`, `answered`, `summary`, and `answer` when there is one.

## `write_handoff`

Leave the user a handoff when the work is finished. A finished session [opens on it](../guide/viewer#handoff) in the viewer, as the agent's own unchecked claims. Completing the last step with `update_plan_status` replies with a hint to write one, unless there's one already and no step was started since.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `outcome` | string | ✓ | What is different now, in a sentence or two, up to 300 characters |
| `toSettle` | object[] | ✓ | Up to 20 of `{ text, detail?, nodeId? }`: what the user must decide, do or check before merging, most important first. Failing, skipped or unrun tests, unfinished work, and problems left alone |
| `choices` | object[] | ✓ | Up to 20 of `{ text, insteadOf?, detail?, nodeId? }`: what the agent decided without asking that the user might have decided differently |
| `readFirst` | object[] | | Up to 10 of `{ path, why? }`: the files that matter most for a review, in reading order |

`toSettle` and `choices` can be empty, but can't be left out, so an agent has to say that there's nothing. `text`, `insteadOf` and `why` take up to 300 characters, and `detail` up to 1000. Each `nodeId` must be a node in the mindmap, and the viewer links to it.

```json
{
  "mindmapId": "mm_abc123",
  "outcome": "Checkout sends the same key when it retries, so a customer is charged once.",
  "toSettle": [
    { "text": "3 tests in tests/webhooks fail", "detail": "They look unrelated, but I did not run them on main.", "nodeId": "task_tests" }
  ],
  "choices": [
    { "text": "The key is the order id", "insteadOf": "the cart id", "detail": "Carts are reused after an abandoned checkout." }
  ],
  "readFirst": [{ "path": "src/checkout/charge.ts", "why": "The fix itself" }]
}
```

It can be called before the last step is done, and then lists the steps still open. Calling it again replaces the earlier handoff. [`get_plan_summary`](#get-plan-summary) includes it.

## `sync_git_status`

Inspect `git status` and `git diff` in the workspace and attach every modified, created, deleted, or renamed file to the mindmap. See [Git sync](../guide/how-it-works#git-sync).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `workspacePath` | string | | Repository path. Defaults to the mindmap's `workspacePath`, then the server's working directory. It's saved to the mindmap, along with its repository as `repoPath` and its working tree as `checkout`. |
| `targetNodeId` | string | | Node to attach changes to. Defaults to the active `in_progress` node. |

File names are stored as they are on disk, not in git's quoted form, except that spaces, line breaks and other white space at either end of a path are trimmed. A name that is nothing but white space can't be stored, so it is skipped. Where a tool writes a path into text (`get_plan_summary`, the `text` and Mermaid renders, activity messages), control characters, line separators and bidirectional-text marks are escaped, such as `\n` for a line break, so a file name can't add lines of its own.

Returns `No uncommitted git changes detected in <path>.` when the tree is clean. Like any tool that changes a mindmap, it also points the workspace watcher at this mindmap, unless it has at least one task and all its tasks are completed.

## `link_nodes`

Create a directed conceptual or data/control-flow link between two nodes, such as "calls", "streams SSE to", "mutates", "depends on", or "triggers".

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `from` | string | ✓ | Source node ID |
| `to` | string | ✓ | Target node ID |
| `label` | string | ✓ | Relationship label |
| `style` | LinkStyle | | `animated` suits live streams and events. `dashed` suits hypotheses and dependencies. Defaults to `solid`. |
| `notes` | string | | Details about the relationship |

A link with the same `from`, `to`, and `label` as an existing one updates that link. A link with a different `label` is a second link between the same nodes, so to relabel one, remove it with [`unlink_nodes`](#unlink-nodes) first.

## `unlink_nodes`

Remove directed links, without touching the nodes they connect. Say which links either with `linkId`, or with `from` and `to` and an optional `label`.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `linkId` | string | | ID of one link to remove, from `links` in [`get_mindmap`](#get-mindmap). Can't be combined with the parameters below. |
| `from` | string | | Source node ID. Needs `to`. |
| `to` | string | | Target node ID. Needs `from`. |
| `label` | string | | Only remove the link with exactly this label. Without it, every link from `from` to `to` is removed. Links going the other way are never removed. |

It's an error if no link matches, and the activity log records the links that were removed.

```json
{ "mindmapId": "mm_Ab12Cd34", "from": "n_a1b2c3", "to": "n_d4e5f6", "label": "calls?" }
```

## `add_node`

Add a child node under a parent. This works for plan nodes (`plan`, `task`, `file`, `note`) and for mental-model nodes (`component`, `data_flow`, `hypothesis`, `decision`, `risk`).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `parentId` | string | ✓ | Parent node ID. Use `root` for top-level steps. |
| `label` | string | ✓ | Node label |
| `type` | NodeType | | Defaults to `task` |
| `status` | TaskStatus | | Task types only; defaults to `planned` |
| `notes` | string | | Notes, rationale, hypothesis details, or trade-offs |
| `files` | FileTouch[] | | Files to attach to the node (same fields as [`log_file_touch`](#log-file-touch); `path` required) |

## `update_node`

Update a node's label, status, type, notes, or attached files, or move it under a different parent. The root can't be changed this way.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `nodeId` | string | ✓ | Node to update |
| `label` | string | | New label |
| `type` | NodeType | | New type |
| `status` | TaskStatus | | New status |
| `notes` | string | | New notes |
| `files` | FileTouch[] | | File touches to record on the node (same fields as [`log_file_touch`](#log-file-touch); `path` required). A path the node already has is merged into its entry. |
| `removeFiles` | string[] | | Paths to remove from the node's file touches. They go before `files` is applied, so a path in both starts a new entry. A path the node doesn't have is an error. Child `file` nodes aren't affected. |
| `parentId` | string | | Move the node and its subtree under this parent. Its current parent changes nothing, and the node keeps its place among its siblings. The node itself or one of its descendants is an error. |

Removing a file touch doesn't stop the [workspace watcher](../guide/how-it-works#workspace-watcher): if the file changes again, it's attached to the active task.

## `remove_node`

Remove a node and all its descendants, along with any links that touch them. The root can't be removed. Use `delete_mindmap` instead.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `nodeId` | string | ✓ | Node to remove |

## `get_plan_summary`

Get a Markdown status report: completion percentage, a status breakdown, the number of HLD concepts and links, a tally of code changes, in-progress and blocked tasks, and every touched file with its changes.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |

## `list_mindmaps`

List stored mindmaps with their IDs, titles, node counts, and last-updated timestamps, most recent first. Sessions archived in the viewer are marked `archived`, and mindmap files that can't be read are listed with the reason.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `workspacePath` | string | | Only list mindmaps whose `workspacePath` or `repoPath` is this path. A repository's main checkout therefore also lists the mindmaps of its worktrees. |
| `includeArchived` | boolean | | Set to `false` to leave out archived mindmaps. Defaults to `true`. |

Files that can't be read are listed whatever the filters, because nothing shows which workspace they belong to.

## `get_mindmap`

Get a mindmap's full data as JSON.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |

## `render_mindmap`

Render a mindmap as text.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |
| `format` | string | ✓ | `mermaid`, `mermaid-flowchart`, `text`, or `json` (see below) |

| Format | Output |
|---|---|
| `mermaid` | Mermaid `mindmap` syntax: the tree with status glyphs (`○ ◐ ✔ ✖`, as in the viewer) and file nodes. `mindmap` diagrams can't draw links, so they're left out. |
| `mermaid-flowchart` | Mermaid `flowchart LR` syntax: the same nodes, joined by plain lines, plus links as labeled arrows. `solid` links are `-->`, `dashed` are `-.->`, and `animated` are the thick `==>`. |
| `text` | An indented outline with status badges, notes, files, change glyphs, and links. |
| `json` | The full document, as in [`get_mindmap`](#get-mindmap). |

Neither Mermaid format includes notes or symbol-level changes. Labels are quoted, and the characters a quoted Mermaid label can't hold are written as entities, such as `#34;` for a double quote. Mermaid turns them back when it draws the diagram.

## `delete_mindmap`

Delete a mindmap and all its nodes. This removes its JSON file from the data directory.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mindmapId` | string | ✓ | Mindmap ID |

## Prompt: `track-coding-plan`

Besides tools, the server provides one MCP prompt. See [Agent Instructions](../guide/agent-instructions#the-track-coding-plan-prompt).
