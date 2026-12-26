# The Viewer

```sh
npx synapse-mindmap viewer --open
```

The viewer is a local web page that draws every mindmap in your data directory. It updates live while agents work. It only reads the data directory, except for the **Sync Git** button, answering a waiting agent, and archiving, restoring or deleting a session. Agents don't need it to be running.

## Layout

![Split view: the session list on the left, the plan and the code it touches in the middle, and the Inspector on the right](../screenshots/split-view.png)

| Area | What it shows |
|---|---|
| Top | The Synapse logo, which opens the [overview](#overview). **Reconnecting…** appears beside it if the viewer loses its connection to the viewer server |
| Left: Sessions | The **Overview** button, and every mindmap, grouped by repository or as one list, most recently updated first. **Refresh**, **Open file** and **Notify me** are at the bottom |
| Center, top: timeline | The open session over time: see [Timeline](#timeline) |
| Center: canvas | The [handoff](#handoff) of a finished session, or the plan and/or the code mental model, with the find box and the view switcher over it |
| Right: sidebar | The open session's name and progress, **Sync Git**, and the **Inspector**, **Changes**, and **Activity** tabs |

## Overview

Click **Overview** above the session list, or the logo, or press <kbd>o</kbd>, to see every session's agent at once instead of one map. Each session is a row of cells: its steps from left to right, with the current one the largest and brightest. Steps that don't fit are counted, for example **9 Earlier steps** and **+4 Later steps**. Finished sessions are grey. Sessions that aren't archived are sorted into four lanes, one under the other, and a lane with no sessions isn't shown:

| Lane | Sessions |
|---|---|
| **Needs you** | With a blocked task. Its cell stretches to show the task and the start of its notes, which usually say why, and the answer box if an agent is waiting |
| **Working** | With a task in progress that changed in the last day |
| **Waiting** | With nothing in progress yet, or an active task that hasn't changed for a day |
| **Done** | With every task completed |

![Overview board: a waiting agent's question with an answer box, and two sessions joined by a file they both changed](../screenshots/overview-board.png)

Beside its steps, each row names the session and shows its progress, when it last changed, its repository and worktree, its file count, and its latest activity. With several blocked tasks, the row shows the latest and counts the rest, for example **+1 more**. A session in the **Working** lane that hasn't changed for 30 minutes says how long, for example **⏸ Quiet for 45m**: its agent may be on a long step, or may have stopped. File edits that the [workspace watcher](./how-it-works#git-sync-and-the-workspace-watcher) picks up count as changes too. A green dot marks a session updated in the last 2 minutes. Lanes keep their sessions newest first and update live. Click a row to open its session; <kbd>⌘</kbd>-click (<kbd>Ctrl</kbd>-click on Windows and Linux) opens it in a new tab. Press <kbd>o</kbd> or click **Overview** again to go back to the session you had open, or use the browser's Back button.

When an agent is [waiting for your answer](#answering-a-waiting-agent), you can answer it from the board: type in the coral cell and click **Send**, or press <kbd>Enter</kbd>. <kbd>Shift</kbd>+<kbd>Enter</kbd> starts a new line. The cell then says whether the agent collected your answer. If no agent is waiting any more, the cell says so and has no box.

Above the lanes, **Repository** shows one repository's sessions, and **Blocked or unseen** shows only the sessions waiting on you: those with a blocked task, and finished ones you haven't opened since they finished. The button counts them, for example **Blocked or unseen (2)**. The viewer remembers both filters. When nothing matches, **Show every session** clears them.

The overview has its own link, `http://localhost:4040/#overview`, so you can keep it open in a window of its own while your agents work.

### Peek

To see where a session stands without opening it, focus its row and press <kbd>Space</kbd>, or click the **◨** button that appears on the row (always shown on touch screens). A panel opens beside the board, or along the bottom of a narrow window, with the session's repository and worktree, when it last changed, its [Now and next](#inspector) tasks (with a blocked task's notes in full), its last five activity entries other than auto-detected file changes, and an **Open session** button. It updates live.

![Overview with the Peek panel open on a session](../screenshots/overview-peek.png)

While it's open, the arrow keys move to another session and the panel follows: <kbd>↑</kbd> and <kbd>↓</kbd> go through the whole board, <kbd>←</kbd> and <kbd>→</kbd> jump to the previous or next lane. The arrow keys move between focused rows with the panel closed too. <kbd>Enter</kbd> opens the session, and <kbd>Space</kbd>, <kbd>Esc</kbd> or **✕** closes the panel. <kbd>Tab</kbd> moves from the peeked row into the panel, <kbd>Shift</kbd>+<kbd>Tab</kbd> goes back, and tabbing past the panel's last button carries on along the board. Screen readers hear which session is being peeked at. Clicking another row opens its session. Peeking doesn't count as seeing: the session keeps its [blue dot](#what-changed-since-you-last-looked).

### When a session needs you

You don't have to watch the overview to notice a stuck agent:

- When a session you aren't looking at gets a blocked task, a message names the session and the task, with an **Open** button. A message also says when one finishes its last task.
- The browser tab counts the sessions that are blocked, for example **(2 blocked) Synapse**, so you can see it from another tab.
- A blocked session's row in the session list names its blocked task in coral. Hover over it to read why.
- For notifications on your desktop, click **Notify me** under the session list and allow them when the browser asks. While the viewer's tab is in the background, you then get a desktop notification when any session gets a blocked task or finishes, including the open one. Click it to go to that session. While the tab is in front, the message on the page is enough, so there's no notification. The button then says **Notifying you**: click it again to turn them off. The viewer remembers this setting. Browsers that can't show notifications don't show the button.

### When two sessions change the same file

Agents working on one repository at once, usually each in its own worktree, can be heading for a merge conflict. The viewer warns you when two sessions have changed the same file:

- On the overview, two sessions in the same lane that changed the same file are put one under the other, joined by a coral synapse that names the file. Each session is joined to one other at most, and sessions waiting on you aren't joined.
- For anything a synapse doesn't show, the session's row on the overview says, as its row in the session list always does, for example, **⚠ 2 files also changed in “Speed up search”**. Hover over it for the file names.
- In the [Changes tab](#changes-tab), each such file says **⚠ Also changed in** with a link to each other session.

It means only that both sessions changed the file, not that their changes conflict. It doesn't move a session into **Needs you**, and there's no notification.

- **Which sessions**: those of one repository (all its worktrees) that aren't archived and changed in the last day. A finished session still counts against sessions in other worktrees, because its work may not be merged yet. Archive it once it is, to clear the warning. A session without a `workspacePath` never takes part.
- **Which changes**: creating, modifying, deleting and renaming; a rename counts under both names. Reading a file doesn't count. A file is matched by its place in the repository, so it's the same file in every worktree. Paths outside the session's workspace are left out.
- **Auto-detected files** count between worktrees. Between sessions in one working tree they don't, and both agents must have logged the file: the [workspace watcher and git sync](./how-it-works#git-sync-and-the-workspace-watcher) can't tell which of those sessions made an edit.
- **Worktrees** can be in any folder: the viewer asks git [which working tree a workspace is in](./how-it-works#data-model). A session in one checkout that logs a file in a worktree nested inside it, such as `trees/fix`, counts as editing that worktree. For a worktree outside `.worktrees/` and `.claude/worktrees/`, that works only if it existed when the session's mindmap was created or last synced with git, or another session being compared is in it.
- **Deleted worktrees**: a mindmap saved before the working tree was recorded, whose folder is gone, is placed by its path alone, and can miss a file.
- **Very large sessions** are compared by about 200 files: those the agent logged first, then the most recently changed. So the warning can miss a file, and its count can be low.

## Sessions

Each mindmap is a session. Sessions are grouped by repository, so a repository and all of its git worktrees share one group, named after the main checkout. The group with the most recently updated session comes first, and sessions without a workspace go under **No repository**. Each row shows a neuron in the session's color, the title, the active task, the progress, the number of files touched, and when it was last updated, plus the name of the worktree if the session ran in one. The progress is a line of beads: filled for finished steps, larger and bright for the current one, hollow for those to come. With more than 10 steps, each bead stands for several. Hover over a group name to see the full path.

The file count is the files an agent logged, followed by the ones found only by the workspace watcher or a git sync, for example `6 files · 240 auto`. Rows also show what needs your attention: a session with a blocked task has a coral neuron and says **Needs you** with the task, and a session with every task completed is grey. An active task that hasn't changed for a day is dimmed, because the session has probably been abandoned.

- **Groups**: click a group name to collapse or expand it. The viewer remembers which groups you collapsed.
- **Pin**: hover over a session and click **Pin** to keep it at the top of the list, however recently the others were updated. Pinned sessions are listed in a **Pinned** group, in the order you pinned them, instead of in their repository's group, and each row names its repository. They also come first in the **Recent** list, and first in their lane on the overview. Where there is no **Pinned** heading, a small pin marks them. Filter results stay newest first. **Unpin** puts a session back. **Archive N done** on a repository group leaves pinned sessions alone. An archived session leaves the **Pinned** group but keeps its pin, so **Undo** or **Restore** puts it back in its old place; deleting a session drops its pin. Pins are remembered in this browser.
- **Recent**: click **Recent** beside the filter to see every session in one list, newest first after any pinned ones, whichever repository it's from. Each row then names its repository as well. The viewer remembers this setting.
- **Archive**: hover over a session and click **Archive** to take it out of the list. A message offers **Undo**. If it was the open session, the next one in the list opens. Archiving hides a finished session without deleting it, and the agent can keep writing to it.
- **Archive completed**: hover over a group name and click **Archive N done** to archive every finished session in the group at once. **Undo** brings them all back. Lists without groups don't have this button.
- **Archived**: the button beside the filter shows how many sessions are archived. Click it to list them, with **Restore** and **Delete** on each one, and again to go back.

  <img src="../screenshots/archive-sessions.png" alt="Sessions panel with the Archived toggle active and Restore and Delete buttons shown on a hovered session" width="260">
- **Delete**: on an archived or unreadable session, click **Delete**, then **Confirm** within a few seconds. This removes the mindmap file for good and can't be undone. An unreadable file whose name isn't a mindmap ID has no **Delete** button, so remove it from the data directory yourself. An agent can do the same with [`delete_mindmap`](../reference/tools#delete-mindmap).
- **Live dot**: shown on sessions updated in the last 2 minutes.
- **Filter**: type in the box to narrow the list. It matches session titles, what's inside a session (node labels and notes, up to about 8,000 characters per session), and repository and worktree names. Matches are one list, newest first, and each row names its repository. Archived sessions are included and marked **archived**. The header shows how many match, for example **Sessions (34 of 124)**.
- **All / Running / Blocked / Finished**: show only sessions with a task in progress, a blocked task, or every task completed, in one list like the filter's.
- **<kbd>⌥</kbd> <kbd>↑</kbd> / <kbd>⌥</kbd> <kbd>↓</kbd>** (<kbd>Alt</kbd> on Windows and Linux): switch to the previous or next session in the list as shown, skipping collapsed groups.
- **Session titles** are links: <kbd>Tab</kbd> to one and press <kbd>Enter</kbd> to open it, or <kbd>⌘</kbd>-click (<kbd>Ctrl</kbd>-click on Windows and Linux) to open it in a new tab.
- **Unreadable sessions**: a mindmap file that can't be read, because of its permissions, damaged JSON, or not being a valid mindmap, is listed at the bottom of the sidebar with the reason. It can't be opened, but you can **Delete** it there, or the agent can remove it with [`delete_mindmap`](../reference/tools#delete-mindmap).
- **Links**: the URL hash holds the session ID, for example `http://localhost:4040/#mm_Ab12Cd34`. Bookmark or share it to open that session directly, or paste it into an open viewer tab to switch to it. A link to a session that doesn't exist leaves the open session on screen and puts its URL back.
- **Back and Forward**: each switch adds an entry to the browser's history, so these buttons step through the sessions you opened.
- The handle on the edge of the list (**‹**) hides it, and shows it again. The viewer remembers this setting. In narrow windows it opens the list as a drawer instead.

When an agent updates a session you aren't viewing, only its row changes. The canvas keeps showing the session you picked.

Live updates move the most recently updated sessions to the top, but not while you're aiming at a row. While the pointer is over the list, or a row has keyboard focus, sessions stay in their places and only their contents update. A new session joins at the end. The list sorts itself as soon as you move away.

## Views

Use the view switcher beside the find box to pick what the canvas shows:

| View | Shows |
|---|---|
| **Split** | The plan, with the code mental model below it (beside it when the map is drawn as [cards](#the-map-as-cards) with **↔ Centered** on) |
| **Plan** | The plan: tasks, their statuses, and the files attached to them |
| **Code** | The code mental model (HLD), or architecture: components, data flows, decisions, hypotheses, and risks, with their labeled flow links |

**Plan** and **Code** each show one kind of node, plus the cards needed to connect them to the root, drawn faded. So a decision recorded under a task appears in **Code** under a faded copy of that task, and a task nested in a component appears in **Plan** under a faded copy of that component. If a view has nothing to show but the root, a message on the canvas says so.

![Code view: components, a data flow, a decision and a risk as cells, joined by labeled lines](../screenshots/hld-mental-model.png)

The map is drawn as a network of neurons. The session's name is at the top left, the plan's steps run left to right under it, and the parts of the code they touch are below. If the agent filed those under one branch, as `map_architecture` does by default, **The code it touches** stands for that branch: click it for its notes. The map's cells:

| On the map | What it means |
|---|---|
| Large, bright cell with its name inside | A step in progress |
| Cell with a round nucleus | A finished step, or a part of the code |
| Dashed outline | A planned step, or a hypothesis |
| Coral cell | A blocked step, with what it's waiting on under it, or a risk |
| Small cells under a step or a part | What's nested in it |
| Dotted line | Leads to a planned step. Between parts of the code, a flow link with the `dashed` style |
| Line from a step to a part of the code | The step changed a file that part also has logged. A finished step has one line, to the part it shares the most files with. Finished steps nested in another have none |
| Moving dots across a gap | Work happening now: a step in progress and the code it's changing, or a flow link with the `animated` style. They stand still if your system asks for reduced motion |

Under each name is its status or type, how many files it changed, and, for a step in progress or blocked, when it last changed. Each session has its own color, the same on the map and on the [overview](#overview). Coral is kept for what needs your attention.

In a plan with more than 7 top-level steps, the earlier finished ones fold into one cell that counts them, and so do planned ones well after the current step. With more than 14 parts of the code, branches that nothing is working on fold too, and say how many cells they hide. Click one to open it. Picking a folded step in the sidebar or with the find box opens it as well. Zoomed far out, the map leaves out its finest detail.

### The map as cards

Click **▤ Cards** in the controls to draw the map as a tree of cards instead, with each card's notes, changes and latest files on it. Click it again to go back. The viewer remembers your choice.

Node cards are colored by status (in progress, completed, blocked) or by concept type (component, data flow, decision, hypothesis, risk). Planned cards stay neutral. Each card also says when the agent last changed it, for example **◐ In Progress · 5m ago**. See the legend at the bottom of the canvas, which lists only what the current view can show. Cards with logged changes show a tally such as `+2 ✱1 ⟲1`. Labels wrap onto a second line, and anything longer is cut short on the card, as are notes. A blocked task shows up to two lines of its notes in coral, marked ⚠, because they usually say what the agent is waiting on. Hover over a card to read them in full.

The tree of cards grows to the right. In the split view, plan tasks come before the architecture branch, so the mental model never splits the plan in two.

Click **↔ Centered** in the controls to put the root in the middle instead, with branches on both sides of it. In the split view the plan grows to the right and the code mental model to the left. Otherwise the branches are shared between the two sides by height, the first ones on the right, each side still reading top to bottom. Arrow keys follow the drawing: on the left side, <kbd>←</kbd> goes to a card's children and <kbd>→</kbd> to its parent, and from the root <kbd>←</kbd> goes to the left side. The viewer remembers the layout you picked. A long run of sibling cards without children (7 or more, such as a flat plan) wraps into rows inside a dashed frame, read left to right and then top to bottom. Tasks in the frame are numbered in that order.

### Folding, links and moving around

In both styles, a card or cell with something under it has a small pill (in the neuron style, it shows when you point at the cell or select it). Click **−** to fold the branch away, and the pill shows how many cards it's hiding, for example **+3**. Click it again to unfold. **Fold done** in the controls folds every branch whose tasks are all completed, and turns into **Unfold** while any branch you folded still is. **Unfold** also opens the ones the map folded by itself. The viewer remembers folded branches for each session in your browser. A branch unfolds by itself when you jump to a card inside it or when the agent starts a task inside it.

Flow links run between the cards, with their labels beside them. Hover over a link or its label to trace it to the cards at both ends and to read its full label and notes. Click a label to go to the card the link starts from.

Drag to pan, and scroll to zoom. Touch and pen drag the canvas too. Zooming centers on the cursor and follows how far you scroll, so a trackpad zooms as smoothly as a mouse wheel. Scrolling sideways doesn't zoom. Pinching a trackpad zooms the canvas the same way in Chrome, Edge, and Firefox. In Safari, a pinch zooms the whole page instead. The controls at the bottom right are:

- **− / +**: zoom around the middle of the canvas.
- **▤ Cards**: draw the map as cards, or as neurons again (see above).
- **↔ Centered**: lay the cards out around the root (see above). It's there only while the map is drawn as cards.
- **Fit**: show the whole map.
- **◎ Focus**: center the task the agent is working on (the most recently updated task in progress) at full size. If no task in the current view is in progress, it shows the root at the left edge.
- **Fold done** / **Unfold**: see above.
- **Catch up** and **✓**: see [What changed since you last looked](#what-changed-since-you-last-looked).
- **ⓘ**: show or hide the legend.
- **▣ Minimap**: bring back the [minimap](#minimap). It's there only after you've hidden it.
- **?**: show the [keyboard shortcuts](#keyboard).

When you open a session or switch views, the canvas fits the whole map if its cards are still readable that way. Otherwise it frames the path from the root to the active task at a readable size, so you see where the session started and what it's doing now. The session's title stays clear of the find box and the view buttons. If the whole path doesn't fit, the active task stays in view. With no task in progress, for example in a finished session, it shows as much of the map as is readable, with the root in view. When the agent starts a different task, the canvas moves the same way. Other live updates leave the canvas where you put it. The selected node has a ring around it.

Picking something in the sidebar brings it into view: jumping along a link in the Inspector, clicking an Activity entry, clicking a file, or picking a change kind in the Changes tab. If the node you jump to is hidden in the current view, the view switches to the split view. If the cards are already in view at a readable size, the canvas stays put. Otherwise it pans to them, zooming out only as far as needed to show them all, or zooming in from a far zoomed-out view until they're readable.

## Handoff

A finished session, one with every task completed, opens on its handoff rather than its map: what there is for you to do before its work is merged.

![Handoff of a finished session: two things to settle, two choices, and the files to read first](../screenshots/handoff.png)

- **Before you merge**: what the agent left for you to decide, do or check, such as failing tests or a problem it found and left alone. Below that are other sessions that [changed the same files](#when-two-sessions-change-the-same-file).
- **Chosen without asking you**: what the agent decided that you might have decided differently, and what it chose against.
- **Read these first**: the files that matter most, in reading order, with how many changes the agent logged in each. Click one to [open it in your editor](#opening-files-in-your-editor). **See every change** goes to the [Changes tab](#changes-tab).
- **How it got here**: the plan's steps. A coral one has something to settle. Click a step to see it on the map.
- **Also noted on the map**: the risks, decisions, and notes on steps that the agent recorded along the way.

The agent has ended its turn by then, so you can't answer it here. **Copy a prompt to check** and **Copy a prompt to change** put a prompt on your clipboard to paste to any agent. It names the session, its folder and the point, and asks the agent to look into it and report back before changing anything.

Everything on the page is what the agent said. Synapse doesn't run the tests or read the code, so it never says that something was verified.

Agents write the handoff with [`write_handoff`](../reference/tools#write-handoff). Agents whose rules you pasted earlier need the [updated instructions](./agent-instructions). Without a handoff, the page is put together from the map and says so: the risks to settle, the decisions, the notes on steps, and the three files with the most changes.

**See the map** goes to the map, and **Handoff** beside the view buttons comes back. When a session finishes while you're watching its map, you stay on the map. If the agent starts working again, the page gives way to the map. In the session list and on the overview, a finished session's row says, for example, **2 things to settle**, in coral if the agent put them in a handoff. It says so until you archive the session.

## Minimap

When part of the map is out of view, a small drawing of it appears at the top right of the canvas, so you don't lose track of where you are. Each card is a rectangle in the color of its status or concept type, and a blue outline marks the part you're looking at.

Jumping to a card, from the find box, the keyboard, the sidebar or **Catch up**, keeps it clear of the minimap: the canvas moves a little further if the card would be under it.

Click in the minimap to move there, or drag to move around. The zoom stays as it is. It goes away once the whole map is in view, and a canvas too small for it, such as in a narrow window, never has one.

Hover over it and click **×** to hide it. The viewer remembers this, and **▣ Minimap** then appears in the controls to bring it back. If the whole map is in view when you press it, a message says so, and the minimap appears once part of the map is out of view. It's an aid for the mouse: from the keyboard, the arrow keys move between cards and bring each one into view.

## What changed since you last looked

The viewer remembers, in your browser, what each session looked like when you last left it. When you come back, every card the agent changed since then has a blue dot in its top right corner, and so do the cards that change while you watch. A session that changed since you left it has a blue dot and a bold title in the session list and on the overview. A session you have never opened in this browser has no dots: everything in it would be new.

- **Catch up N**, in the controls, goes to the card that changed longest ago of those you haven't seen and opens it in the Inspector. Press it again, or press <kbd>n</kbd>, for the next one. It shows only while there's something to catch up on.
- Selecting a card any other way also counts as seeing it.
- **✓** beside it marks every card as seen.
- Leaving a session, by opening another one, the overview or a file from disk, or by closing or reloading the tab, marks everything it showed as seen. Changes that arrive while the overview is open stay unseen until you open the session.
- Tabs in the same browser share what you've seen: catching up in one clears the dots in the others.
- The [Activity tab](#activity-tab) marks the entries logged since you last looked.

## Timeline

The strip over the map shows the open session from when it started until now, or until its last activity once every task is completed or nothing has happened for a day. It shows where an agent spent its time and where it stalled:

- A **blue dot** marks a task starting, a **green dot** a task completing and a **coral dot** a task getting blocked. Click a dot to select its task on the map.
- A **coral stretch** is how long a task stayed blocked, until its next status change or until now. Click it to select the task.
- A **hatched grey stretch** is 10 minutes or more with no activity, including the one running now. Once the activity log is full there are none: a full log drops the workspace watcher's file events, so a gap may not have been quiet.
- Thin ticks are the session's other activity.

Hover over any of them for the time and details. At the right, the strip sums up the session, for example **2h in all · 46m blocked · 1h 24m quiet**. The timeline is built from the [activity log](./how-it-works#activity-log), which keeps the latest 100 entries. When the log is full, the strip starts at its oldest entry and says **From …** instead of **Started …**, and a task that was already blocked then is blocked from the start.

## Find on the map

Press <kbd>/</kbd>, or click the box at the top left of the canvas, and type part of a card's label or notes, a file path, a symbol name, or a node ID. Every matching card is highlighted. The first match is selected and brought into view, unless the selected card already matches. The box shows which match is selected, for example **2 of 5**.

- <kbd>Enter</kbd> / <kbd>Shift</kbd> <kbd>Enter</kbd>: select the next or previous match. Matches are in outline order: a card, then its children, top to bottom. Matches hidden in the current view come last, and going to one switches to the split view.
- <kbd>Esc</kbd>: clear the box and the highlight.

A file path or symbol matches every card that logged it, including the old names of renamed files and symbols. When a file is what matched, the Inspector opens with that file marked and scrolled into view, however long the list is. The highlight stays while you keep typing and when live updates arrive.

## Theme and narrow windows

The viewer follows your system's light or dark setting.

When the canvas is too narrow for the legend beside the zoom controls, the legend moves above them. To give the map the whole window, hide the side panels with the handles on their edges (or <kbd>]</kbd> for the right one), and the legend with **ⓘ**. The legend starts closed in windows 1600 pixels wide or narrower, where it would cover part of the map. The viewer remembers what you choose for both. Clicking a card brings the side panel back.

Below 900 pixels wide, for example in a side pane next to your editor, the layout changes:

- The Inspector, Changes, and Activity tabs move below the canvas.
- The handle on the left edge opens the session list as a drawer over the canvas. Picking a session, clicking outside the drawer, or pressing <kbd>Esc</kbd> closes it.
- **ⓘ** opens the legend above the controls.
- The handle on its top edge, or <kbd>]</kbd>, hides the panel below the canvas.

## Keyboard

Press <kbd>?</kbd>, or click **?** in the controls or **⌨ Keyboard shortcuts** in the legend, to see these keys in the viewer.

| Key | Where | What it does |
|---|---|---|
| <kbd>?</kbd> | Anywhere | Show or hide the list of shortcuts |
| <kbd>⌘</kbd> <kbd>K</kbd> / <kbd>Ctrl</kbd> <kbd>K</kbd> | Anywhere | Open the [command menu](#command-menu) |
| <kbd>/</kbd> | Anywhere | Go to the find box |
| <kbd>o</kbd> | Anywhere | Show or hide the overview of every session |
| <kbd>n</kbd> | Anywhere | Go to the next card that changed since you last looked |
| <kbd>⌥</kbd> <kbd>↑</kbd> / <kbd>⌥</kbd> <kbd>↓</kbd> | Anywhere | Previous or next session |
| <kbd>⌘</kbd> <kbd>↵</kbd> or <kbd>Ctrl</kbd> <kbd>↵</kbd> | In the answer box | Send your answer to the waiting agent |
| <kbd>Enter</kbd> | On a session title | Open that session |
| <kbd>Space</kbd> | On an overview card | Peek at its session, or close peek |
| <kbd>↑</kbd> / <kbd>↓</kbd> / <kbd>←</kbd> / <kbd>→</kbd> | On an overview card | Go to another card; peek follows |
| <kbd>Tab</kbd> | On a peeked card | Move into peek; Shift+Tab goes back |
| <kbd>Enter</kbd> | On an overview card | Open that session |
| <kbd>]</kbd> | Anywhere | Show or hide the side panel |
| <kbd>⇧</kbd> <kbd>1</kbd> | Anywhere | Fit the whole map |
| <kbd>⇧</kbd> <kbd>2</kbd> | Anywhere | Zoom to the selected card and its branch, unfolding or switching to the split view if it's hidden |
| <kbd>Esc</kbd> | Anywhere | Close the session drawer or peek, or clear a file or change-kind highlight |
| <kbd>←</kbd> / <kbd>→</kbd> | On the map | Go to the nearest cell that way. As cards: to the parent, or the first child |
| <kbd>↑</kbd> / <kbd>↓</kbd> | On the map | Go to the nearest cell that way. As cards: to the previous or next sibling |
| <kbd>Enter</kbd> or <kbd>Space</kbd> | On a card | Open it in the Inspector |
| <kbd>-</kbd> / <kbd>+</kbd> | On a card | Fold or unfold its branch |

<kbd>Tab</kbd> reaches the map at the selected card. Moving between cards selects them and brings them into view.

## Command menu

Press <kbd>⌘</kbd> <kbd>K</kbd> (<kbd>Ctrl</kbd> <kbd>K</kbd> on Windows and Linux; on macOS that also works, except in a text box, where it deletes to the end of the line) and type part of a session's title, repository or status, or of an action such as "fit" or "legend". Pick with <kbd>↑</kbd> and <kbd>↓</kbd>, and press <kbd>Enter</kbd>. Before you type, it lists your most recently updated sessions and then every action. It lists only what you can do right now: map actions are left out on the overview and on a [handoff](#handoff), and archived sessions aren't listed.

## Inspector

Click a node to inspect it. The Inspector shows:

- **Now and next**, on the session's root card only: where the session stands. It lists the blocked tasks with their notes, which usually say why, then the tasks in progress, then **Next**, the first planned task in the plan's order. A phase is left out when one of its steps is listed, and once every task is completed it says so. Click a row to go to that task.
- The node's parents, as links up to the root.
- The label, status or type, and node ID. Agents use the ID in tool calls, so it's handy when you want to point the agent at a node. Click the ID to copy it.
- **Notes**: the node's `notes`.
- **Your answer**, on a task whose agent is waiting for one. See [Answering a waiting agent](#answering-a-waiting-agent).
- **Inside it** (**In this session** on the root): the nodes directly below it, each with a small cell that looks as it does on the map, plus the progress and changes of the whole branch. Click one to jump to it.
- **Linked to**: incoming and outgoing arrows with their labels. Click a link to jump to the node at the other end.
- **Files**: every file attached to the node, with its action, line range, summary, and symbol-level changes. Long lists work like the [Changes tab](#changes-tab). Click **↗** to [open a file in your editor](#opening-files-in-your-editor).

Selecting another node clears a file highlight.

### Answering a waiting agent

When an agent needs something only you can tell it, it asks with [`wait_for_answer`](../reference/tools#wait-for-answer). The task turns **blocked**, with the question in its notes, and the session shows up wherever blocked sessions do, including notifications. Click the task, type under **Your answer**, and click **Send** or press <kbd>⌘</kbd><kbd>↵</kbd> (<kbd>Ctrl</kbd><kbd>Enter</kbd>). The agent gets exactly what you typed, as your answer, and carries on.

The box is there only while an agent is waiting. A task that is blocked with nobody waiting on it has its notes and no box: tell that agent in chat.

![A waiting agent's question on a coral cell, and the answer box in the Inspector](../screenshots/answer-agent.png)

Under the box, the viewer says what happened to your answer:

| Message | Meaning |
|---|---|
| Sent. Waiting for the agent to collect it. | Synapse has stored it. The agent doesn't have it yet |
| Delivered to the agent. | The agent's waiting call returned it |
| Your answer did not reach the agent | The agent stopped waiting first. If it asks the same question again, it gets this answer |
| An answer to this question has already been sent. | Sent from another page. Only one answer is taken |

Limits:

- Most agents wait under a minute at a time and then have to ask again, so the box can disappear while an agent is busy elsewhere, and come back. What you've typed stays.
- "Delivered" means the answer was the result of the agent's tool call. A client that had silently given up on the call, without telling Synapse, would lose it; the activity log still has it.
- What you type is kept while the page is open. It isn't saved, so reloading the page clears it.
- Once you've typed something, the box stays even when the agent stops waiting, so you don't lose it. **Discard answer** removes it. If the task is removed or its session deleted while you're typing, the box stays until you discard it or pick another card or session.
- A file opened from disk has no answer box.
- Keyboard shortcuts, including <kbd>⌥</kbd><kbd>↑</kbd> and <kbd>⌥</kbd><kbd>↓</kbd>, are off while you type there.

## Changes tab

The **Changes** tab lists every file in the session:

- **Changed Files**, newest first. Each file shows its action (`create`, `modify`, `rename`, `delete`), its change rows, and the nodes it was logged on ("via"). A file that [another session changed too](#when-two-sessions-change-the-same-file) links to that session.
- **Read for Context**: files the agent only read.

To keep track of what you've reviewed, tick **Viewed** on a changed file. The file collapses to its header, and the title counts your progress, for example **Changed Files (28) · 5 viewed**. The count covers every changed file that the filters leave, auto-detected ones included. **Hide viewed** leaves only what's left to review. A file whose cards are highlighted on the map stays listed until you clear the highlight.

If the file is changed again after you marked it, the mark clears and the file says **Changed since viewed**. Reading a file doesn't count as a change. **Sync Git** records every uncommitted file again, so it clears the marks on those files, even ones whose contents are the same.

Your browser remembers the marks for each session, up to 5,000 marks altogether. Past that, the session you marked in longest ago loses its marks first. Marks on a file opened from disk last only until you open it again or reload the page. They have nothing to do with [what's changed since you last looked](#what-changed-since-you-last-looked).

The files an agent logged come first. Files found only by the [workspace watcher](./how-it-works#git-sync-and-the-workspace-watcher) or a git sync are collapsed behind **Auto-detected files (N)**, and the tab label counts them separately, for example **Changes (6 +240)**. Lists show 50 files at a time with a button for more, and a list of 10 or more has a box to filter it by path.

Filter chips at the top (**All**, **+ Added**, **~ Modified**, **✱ Fixed**, **⟲ Refactored**, **↦ Renamed**, **− Removed**, **✓ Tested**) narrow the list to one kind of change. The selected kind is also **highlighted on the canvas**, so you can see at a glance which tasks and components contain, for example, fixes. Click a file to highlight every node that touched it. Click it again to clear the highlight.

## Opening files in your editor

Every file in the Inspector and the Changes tab has a **↗** link that opens it in your code editor, at the first line the agent logged. Pick the editor with **Open files in** above the list: **VS Code**, **Cursor**, **Windsurf** or **Zed**. The viewer remembers your choice.

A relative path opens under the session's workspace. If the agent logged a relative path and the session has no workspace, there's no link, because the viewer can't tell where the file is. Deleted files have no link either. The editor must be installed on the machine you're viewing from.

## Activity tab

The Activity tab is a timeline of everything that happened in the session, newest first, under a heading for each day (**Today**, **Yesterday**, or the date): mindmap creation, plan status changes, HLD mappings, links, the files an agent logged with their change tallies, and git syncs. A file entry shows its action as a badge, like the Changes tab, with the card it was logged on below it. An entry that changed a task's status starts with that status's icon. Hover over a time to see the full date.

Files that only the [workspace watcher](./how-it-works#git-sync-and-the-workspace-watcher) picked up are left out at first, because there can be hundreds of them. Click **Auto-detected file changes (N)** to mix them in, and again to take them out. A session keeps 100 entries, and these are the first to go when it's full, so a busy workspace can't push out the history of what the agent did. The [Changes tab](#changes-tab) always lists every file.

Click an entry to select its node and bring it into view. The tab stays open, so you can step through entries one by one, and the entries about the selected node have a brighter bead on the line. Entries about a node that has since been removed can't be clicked.

Entries logged since you [last looked](#what-changed-since-you-last-looked) are tagged **new**, and the tab counts them, for example **Activity (3 new)**. A **Seen before** line marks where the entries you'd already seen begin. Seeing a card, by selecting it or catching up, also counts for the entries about it. Click **Mark seen** at the top to mark everything as seen.

![Activity feed](../screenshots/activity-feed.png)

## Sync Git

**Sync Git**, beside the session's progress, reads `git status` and `git diff` in the session's workspace and attaches every uncommitted change to the active task. This is the same as the agent calling [`sync_git_status`](../reference/tools#sync-git-status). Use it when the agent edited files without logging them. A message says how many files were synced, or that the working tree is clean. It only works for sessions that have a `workspacePath`, which the agent sets in `create_mindmap`. For other sessions, a message says so and nothing is synced. See [How It Works → Git sync](./how-it-works#git-sync-and-the-workspace-watcher) for details.

## Other buttons

- **Refresh** reloads the session list and the current mindmap. You rarely need it because updates arrive live.
- **Open file** loads a mindmap JSON file from disk to view it, including an older one whose file edits list no changes. The file isn't copied into the data directory, so it has no URL of its own, doesn't update live, and can't use **Sync Git**. A **Local file** badge beside its name shows that you're looking at one, until you pick a session. A file that isn't a mindmap is refused, and whatever you had open stays open.

If the viewer loses its connection to the viewer server, **Reconnecting…** appears beside the logo until it's back.

## Ports

The viewer listens on port **4040** by default. If 4040 is taken, it tries the next 20 ports, then lets the operating system pick a free one, and prints the URL it chose. A port counts as taken if anything answers on `127.0.0.1` or `::1`. If you set the port with `--port <n>` or `SYNAPSE_PORT`, the viewer uses exactly that port and exits with `port N is already in use` if it's busy:

```sh
npx synapse-mindmap viewer --port 5050
SYNAPSE_PORT=5050 npx synapse-mindmap viewer
```

## Security

The viewer is for local use only:

- It binds to `127.0.0.1`, so other machines can't connect to it.
- It answers only requests addressed to `localhost`, `127.0.0.1`, or `[::1]` on its own port, and returns `403` for any other `Host`. This blocks DNS-rebinding attacks.
- Its write actions, **Sync Git**, **Archive**/**Restore**, **Delete** and **Send**, are only accepted from the viewer's own origin, so other websites can't trigger them. This matters most for **Send**: an agent takes what arrives that way as your instruction. Anything running on your computer under your account can still reach the viewer and the data directory.
