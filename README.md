<p align="center"><img src="docs/public/logo.png" alt="Synapse" width="120"></p>
<p align="center"><a href="https://www.npmjs.com/package/synapse-mindmap"><img src="https://img.shields.io/npm/v/synapse-mindmap" alt="npm version"></a></p>

# Synapse – Live Plan, Code & Mental Model Mindmap for Any Agent

**Synapse** is an MCP server + live web viewer that lets **any coding agent** (Claude Code, Claude Desktop, Cursor, OpenCode, Codex, Windsurf, etc.) maintain a real-time visual mindmap of:
1. **What the plan is** (hierarchical tasks with `planned`, `in_progress`, `completed`, and `blocked` statuses)
2. **How the agent is thinking about the code (HLD / Mental Model)** (semantic `component`, `data_flow`, `decision`, `hypothesis`, and `risk` nodes connected by directed flow links)
3. **Which files and symbols are being touched** (line ranges, symbols, diff summaries, and cross-highlighting between plan tasks and architectural components)

📖 **Docs:** https://vss96.github.io/synapse/

## Quick Start

Requires Node ≥ 20.

```bash
# Register Synapse with the coding agents installed on this machine
npx synapse-mindmap init

# Watch your agent work (port 4040, or the next free port)
npx synapse-mindmap viewer --open
```

`init` detects Claude Code, Claude Desktop, Cursor, OpenCode and Codex (which also covers the ChatGPT desktop app), asks before configuring each one, and backs up any config file it edits. Restart your agent afterwards. Mindmaps are stored in `~/.synapse/data` (override with `SYNAPSE_DATA_DIR`). See the [client guide](https://vss96.github.io/synapse/guide/clients) for manual setup, and [Updating](https://vss96.github.io/synapse/guide/clients#updating) for getting new releases.

---

## Screenshots

### 1. Code View (Mental Model & High-Level Design)
The map is drawn as a network of neurons: each part of the code is a cell, and the flows between parts are axons. See how the agent understands the architecture, data flows, design decisions, hypotheses, and risks, without reading walls of text:

![Code view: components, a data flow, a decision and a risk as cells joined by labeled axons](docs/screenshots/hld-mental-model.png)

### 2. Split View (Plan + Code Mental Model)
See the plan and the code it touches on one live canvas. Finished steps have a round nucleus, the step in progress is the large, bright cell, and planned ones are dashed outlines. Coral is kept for what needs your attention: blocked steps, risks, and files two agents are both changing. The **Sessions** panel on the left lists every mindmap with its active task, progress, and a live dot; filter it or switch with **⌥↑/⌥↓**. Press **/** to find a card, file or symbol on the map, or click **▤ Cards** to draw it as a tree of cards instead:

![Split view: the plan's steps in a row, joined to the parts of the code they touch](docs/screenshots/split-view.png)

Running several agents at once? Click **Overview** (or press **o**) for a board of every session, in lanes for what needs you, what's working, what's waiting and what's done. When an agent gets blocked in a session you aren't looking at, the viewer tells you. Come back to a session and **Catch up** steps through every card the agent changed since you last looked.

### 3. Plan & Tasks View + Changes Tab
The **Changes** tab shows what kind of change the agent made in each file (added, modified, fixed, refactored, renamed, removed, tested). Pick a kind to ring every plan step and part of the code with that kind of change:

![Plan & Tasks View with the Changes tab filtered to fixes](docs/screenshots/plan-and-files.png)

### 4. Live Activity Stream
Track a real-time chronological log of every plan update, HLD mapping, and file edit:

![Live Activity Stream](docs/screenshots/activity-feed.png)

### 5. Archiving Sessions
Sessions are grouped by repository (with pinned sessions at the top). Hover over a finished session and click **Archive** to tuck it away without deleting anything. Click **Archived** beside the filter to list archived sessions, then hover over one to **Restore** or **Delete** it:

<img src="docs/screenshots/archive-sessions.png" alt="Sessions panel with the Archived toggle active and Restore and Delete buttons shown on a hovered session" width="260">

### 6. Overview Board & Peek
See every agent at once across **Needs you**, **Working**, **Waiting**, and **Done** lanes, each session a row of its steps. When two sessions changed the same file, a coral synapse joins them and names it. When an agent is waiting for an answer, you can give it right there:

![Overview board with a question to answer, and two sessions joined by the files they share](docs/screenshots/overview-board.png)

Press **Space** on a session to peek at its next steps and recent activity without leaving the board:

![Overview board with the Peek panel open on a session](docs/screenshots/overview-peek.png)

### 7. Answering a Waiting Agent
When an agent calls `wait_for_answer`, the task turns coral with its question. Answer on the Overview board, or under **Your answer** in the Inspector. **Send** passes your reply straight back to the waiting agent:

![Session map with a waiting agent's question on a coral cell, and the answer box in the Inspector](docs/screenshots/answer-agent.png)

### 8. Handoff of a Finished Session
A finished session opens on what is left for you: what to settle before you merge, what the agent chose without asking, and which files to read first. It is the agent's own account, which Synapse doesn't check:

![Handoff of a finished session: two things to settle, two choices, and the files to read first](docs/screenshots/handoff.png)

---

## MCP Tools

| Tool | Description |
|---|---|
| `create_mindmap` | Create a new mindmap with `title`, `workspacePath`, and optional `initialPlan` steps |
| `map_architecture` | Batch-record the agent's mental model / HLD (`component`, `data_flow`, `decision`, `hypothesis`, `risk` nodes + directed `links`) |
| `link_nodes` | Create a directed conceptual or data/control-flow arrow between two nodes (`solid`, `dashed`, or `animated`) |
| `unlink_nodes` | Remove links by `linkId`, or by `from` + `to` + optional `label` |
| `update_plan_status` | Mark a task node `planned`, `in_progress`, `completed`, or `blocked`, and optionally start `nextNodeId` |
| `wait_for_answer` | Ask the user a question and wait for them to answer it in the viewer |
| `write_handoff` | Leave the user what to settle before merging, what was chosen without asking, and which files to read first |
| `log_file_touch` | Attach a touched file (`path`, `action` incl. `rename` + `previousPath`, `lines`, `summary`) and symbol-level `changes` (`add`, `modify`, `fix`, `refactor`, `rename`, `remove`, `test`) to the active task or component node |
| `sync_git_status` | Inspect `git status` & `git diff` in the workspace and auto-attach changed files (including staged renames) to the mindmap |
| `get_plan_summary` | Render a Markdown dashboard of task progress (%), HLD concept count, and all touched files |
| `add_node` | Add a child task, plan step, HLD concept, file, or note node |
| `update_node` | Update a node's label, status, semantic type, notes, or files (`files`, `removeFiles`), or move it under another parent (`parentId`) |
| `remove_node` | Remove a node and all its descendants |
| `list_mindmaps` | List stored mindmaps sorted by most recently updated, optionally by `workspacePath` or without archived ones (`includeArchived: false`) |
| `get_mindmap` | Get full mindmap data as JSON |
| `render_mindmap` | Render as `mermaid` (a mindmap, without links), `mermaid-flowchart` (with links), indented `text`, or `json` |
| `delete_mindmap` | Delete an entire mindmap |

## Connect to Any Agent

### 1. MCP Server Config
`npx synapse-mindmap init` writes this for you. To add it by hand, most clients use:
```json
{
  "mcpServers": {
    "synapse": {
      "command": "npx",
      "args": ["-y", "synapse-mindmap", "mcp"]
    }
  }
}
```

### 2. Automatic Agent Behavior
- **Built-in MCP Instructions & Prompt**: Synapse automatically advertises server instructions and the `track-coding-plan` MCP prompt to connected clients.
- **Skill / Rules**:
  - For skill-supporting agents (like Antigravity / Claude): see [`.agent/skills/synapse-tracker/SKILL.md`](.agent/skills/synapse-tracker/SKILL.md).
  - For `CLAUDE.md` / `.cursorrules`: copy the snippet from [`AGENT_INSTRUCTIONS.md`](AGENT_INSTRUCTIONS.md).

## Development

Development uses [Bun](https://bun.sh); the published package is plain Node.js.

```bash
./setup.sh            # bun install, build, write claude.json for this checkout
bun test              # tests
bun run build         # tsc → dist/ (MCP server, CLI, viewer server) + bundled viewer app
bun run dev           # MCP server from source, restarting on changes
bun run viewer        # build, then serve the viewer against ./data
bun run docs:dev      # docs site
```

## License

[MIT](LICENSE). The logo is a public-domain NIAID illustration; see [docs/public/LOGO-CREDITS.md](docs/public/LOGO-CREDITS.md). The viewer's font is [Sora](https://github.com/sora-xor/sora-font), under the [SIL Open Font License](viewer/fonts/OFL.txt).
