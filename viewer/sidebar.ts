/** The right-hand panel: the Inspector, Changes and Activity tabs. */

import { aggregateFiles, isAutoDetected, isFileEvent, touchChanges, type AggregatedFile } from "../src/model/file-stats.js";
import { isChangeKind, isTask } from "../src/model/kinds.js";
import type { ActivityEntry, CodeChange, FileTouch, MindmapDocument, MindmapNode, TaskNode } from "../src/model/schema.js";
import { revealHighlighted, showNode } from "./canvas.js";
import { CHANGE_KINDS, TYPE_BADGES, kindOf, nodeChanges, statusIconHtml, tallyChanges, tallyHtml, toneClass } from "./display.js";
import { byId, errorMessage, escXml, serverJson, setHtml, truncate } from "./dom.js";
import { EDITORS, EDITOR_NAMES, editorUrl, firstLine, isEditor } from "./editor-link.js";
import { ROOT, ancestors, subtree } from "./layout.js";
import { nowNext } from "./now-next.js";
import {
  answerStatus,
  canSend,
  discardReply,
  doneSending,
  draftOf,
  forgetDelivered,
  problemOf,
  replyKey,
  sawDelivery,
  setDraft,
  startSending,
  type AnswerStatus,
} from "./answer.js";
import { overlapNotes } from "./overlap-view.js";
import { matchingFile } from "./search.js";
import { markAllSeen } from "./seen-store.js";
import { activityMessageHtml, nowNextTasks, taskLineHtml } from "./session-parts.js";
import { FILE_PAGE, SIDEBAR_TABS, nodeById, render, resetFileList, state, unseenActivity } from "./state.js";
import { dayLabel } from "./time.js";
import { toast } from "./toast.js";
import { changedHeadHtml, reviewOf, viewedBoxHtml, type Review } from "./viewed.js";
import { setViewed, viewedIn } from "./viewed-store.js";

/** A change as shown in the sidebar; `via` lists the nodes that logged it. */
type DisplayChange = CodeChange & { via?: string[] };

/** Lists at least this long get a path filter. */
const FILTER_MIN_FILES = 10;

function changeRowHtml(c: CodeChange, via?: string) {
  const k = kindOf(c);
  const name = c.kind === "rename" ? `${c.previousSymbol} → ${c.symbol}` : c.symbol;
  return `
    <div class="change-row ${toneClass(k)}">
      <span class="kind-badge">${CHANGE_KINDS[k].glyph} ${escXml(c.kind)}</span>
      <span><code>${escXml(name)}</code>${c.detail ? ` <span class="change-detail">— ${escXml(c.detail)}</span>` : ""}${via ? ` <span class="change-detail">(${escXml(via)})</span>` : ""}</span>
    </div>`;
}

function filePathHtml(f: FileTouch) {
  const from = f.action === "rename" ? `${escXml(f.previousPath)} → ` : "";
  return `${from}${escXml(f.path)}${f.lines ? `:${escXml(f.lines)}` : ""}`;
}

interface FileItemOptions {
  changes?: readonly DisplayChange[];
  meta?: string;
  /** Just the header row, for long lists of reads. */
  compact?: boolean;
  /** This file is why the card matches the find box. */
  findHit?: boolean;
  /** Gives the file a "Viewed" checkbox; a viewed one is collapsed to its header. */
  review?: Review;
}

const EDITOR_KEY = "synapse.editor";

try {
  const saved = localStorage.getItem(EDITOR_KEY);
  if (isEditor(saved)) state.editor = saved;
} catch {
  // Storage blocked: links open in the default editor.
}

/** Opens the file in the chosen editor at the line the agent logged. Nothing for a deleted file, or a relative path with no workspace. */
function openFileHtml(f: FileTouch) {
  const url = f.action === "delete" ? undefined : editorUrl(state.editor, f.path, state.currentDoc?.workspacePath, f.lines);
  if (!url) return "";
  const line = firstLine(f.lines);
  const title = `Open in ${EDITOR_NAMES[state.editor]}${line ? ` at line ${line}` : ""}`;
  return `<a class="open-file" href="${escXml(url)}" title="${escXml(title)}" aria-label="${escXml(`${title}: ${f.path}`)}">↗</a>`;
}

/** Which editor the ↗ links open in, beside a list of files. */
function editorPickerHtml() {
  const options = EDITORS.map((e) => `<option value="${e}" ${e === state.editor ? "selected" : ""}>${escXml(EDITOR_NAMES[e])}</option>`).join("");
  return `<label class="editor-picker">Open files in <select data-editor data-focus="editor">${options}</select></label>`;
}

function fileItemHtml(f: FileTouch, { changes = touchChanges(f), meta = "", compact = false, findHit = false, review }: FileItemOptions = {}) {
  const highlighted = state.highlightedFilePath === f.path;
  const collapsed = compact || review === "viewed";
  const classes = ["file-item", collapsed ? "read-only" : "", review === "viewed" ? "viewed" : "", highlighted || findHit ? "active-highlight" : "", findHit ? "find-hit" : ""];
  const details = collapsed
    ? ""
    : `${f.summary ? `<div class="file-summary">${escXml(f.summary)}</div>` : ""}
      ${changes.length ? `<div class="change-list">${changes.map((c) => changeRowHtml(c, c.via && c.via.join(", "))).join("")}</div>` : ""}
      ${!changes.length && f.symbols && f.symbols.length ? `<div class="file-meta">Symbols: <code>${escXml(f.symbols.join(", "))}</code></div>` : ""}
      ${meta}`;
  return `
    <div class="${classes.join(" ")}" data-file-path="${escXml(f.path)}">
      <div class="file-header">
        <span class="action-badge ${toneClass(f.action)}">${escXml(f.action)}</span>
        <button class="file-path" data-focus="file:${escXml(f.path)}" aria-pressed="${highlighted}" title="Highlight the cards that touched this file">${filePathHtml(f)}</button>
        ${openFileHtml(f)}
        ${review ? viewedBoxHtml(f.path, f.timestamp, review) : ""}
      </div>
      ${review === "changed" ? `<div class="file-changed-since">Changed since viewed</div>` : ""}
      ${details}
    </div>`;
}

/** One row of a file list. The HTML is only built for rows that are shown: a session can have thousands. */
interface FileRow {
  path: string;
  autoDetected: boolean;
  viewed?: boolean;
  html: () => string;
}

/** The rows the path filter leaves. */
function filteredRows(rows: readonly FileRow[]): readonly FileRow[] {
  const q = state.fileQuery.trim().toLowerCase();
  return q ? rows.filter((r) => r.path.toLowerCase().includes(q)) : rows;
}

/**
 * A file list: logged files, then auto-detected ones behind a count, cut into pages, so the files an
 * agent meant to log stay findable in a session with thousands. A row someone asked for always shows.
 */
function fileListHtml(rows: readonly FileRow[], key: string, findHit?: string): string {
  const found = filteredRows(rows);
  const logged = found.filter((r) => !r.autoDetected);
  const auto = found.filter((r) => r.autoDetected);
  const wanted = (r: FileRow) => r.path === findHit || r.path === state.highlightedFilePath;
  const autoOpen = state.showAutoFiles || state.fileQuery.trim() !== "" || auto.some(wanted);
  const listed = autoOpen ? [...logged, ...auto] : logged;
  const limit = listed.reduce((max, r, i) => (wanted(r) ? Math.max(max, i + 1) : max), state.fileLimit);

  const shownLogged = logged.slice(0, limit);
  const shownAuto = autoOpen ? auto.slice(0, Math.max(0, limit - shownLogged.length)) : [];
  // While filtering, every match shows, so there's nothing to toggle.
  const filtering = state.fileQuery.trim() !== "";
  const toggle = auto.length
    ? `<button class="file-group-toggle" data-toggle-auto data-focus="toggle-auto" aria-expanded="${autoOpen}" ${filtering ? "disabled" : ""}>${autoOpen ? "▾" : "▸"} Auto-detected files (${auto.length})</button>`
    : "";
  const more = listed.length - shownLogged.length - shownAuto.length;
  const moreButton = more > 0 ? `<button class="file-more secondary" data-show-more data-focus="show-more:${key}">Show ${Math.min(more, FILE_PAGE)} more (${more} left)</button>` : "";
  return `${shownLogged.map((r) => r.html()).join("")}${toggle}${shownAuto.map((r) => r.html()).join("")}${moreButton}`;
}

function fileFilterHtml(count: number): string {
  if (count < FILTER_MIN_FILES && !state.fileQuery) return "";
  return `<input id="file-filter" class="file-filter" data-focus="file-filter" type="search" placeholder="Filter files by path…" aria-label="Filter files by path" value="${escXml(state.fileQuery)}" autocomplete="off" spellcheck="false">`;
}

function noFilesFound(): string {
  return `<div style="color:var(--muted);font-size:12px;">No files match “${escXml(state.fileQuery.trim())}”.</div>`;
}

function breadcrumbHtml(doc: MindmapDocument, node: MindmapNode): string {
  const parents = ancestors(doc, node);
  if (parents.length === 0) return "";
  const crumbs = parents.map((n) => `<button class="crumb" data-jump-node="${escXml(n.id)}" data-focus="crumb:${escXml(n.id)}" title="${escXml(n.label)}">${escXml(truncate(n.label, 26))}</button>`);
  return `<nav class="breadcrumb" aria-label="Parent nodes">${crumbs.join(`<span aria-hidden="true">›</span>`)}</nav>`;
}

/** The node's children, and what their whole branch adds up to. */
function childrenHtml(doc: MindmapDocument, node: MindmapNode): string {
  const children = node.children.flatMap((id) => doc.nodes[id] ?? []);
  if (children.length === 0) return "";
  const below = subtree(doc, node).filter((n) => n.id !== node.id);
  const tasks = below.filter(isTask);
  const done = tasks.filter((n) => n.status === "completed").length;
  const progress = tasks.length ? ` · ${done}/${tasks.length} tasks done` : "";
  const rows = children.map((child) => {
    const status = isTask(child) ? statusIconHtml(child.status) : `<span class="type-tag ${toneClass(child.type)}">${escXml(child.type.replace("_", " "))}</span>`;
    return `<button class="link-item child-item" data-jump-node="${escXml(child.id)}" data-focus="child:${escXml(child.id)}">${status} <span>${escXml(child.label)}</span></button>`;
  });
  return `
    <div class="section-title">Child Nodes (${children.length})${progress} ${tallyHtml(below.flatMap(nodeChanges))}</div>
    ${rows.join("")}`;
}

function linksHtml(doc: MindmapDocument, node: MindmapNode): string {
  const related = doc.links.filter((l) => l.from === node.id || l.to === node.id);
  if (related.length === 0) return "";
  return `
    <div class="section-title">Concept & Data Flow Links (${related.length})</div>
    ${related
      .map((l) => {
        const isOut = l.from === node.id;
        const otherId = isOut ? l.to : l.from;
        const otherLabel = doc.nodes[otherId]?.label || otherId;
        return `
          <button class="link-item" data-jump-node="${escXml(otherId)}" data-focus="link:${escXml(l.id)}">
            <span class="link-item-line"><b>${isOut ? "──[" + escXml(l.label) + "]──▶" : "◀──[" + escXml(l.label) + "]──"}</b> ${escXml(otherLabel)}</span>
            ${l.notes ? `<span class="link-item-notes">${escXml(l.notes)}</span>` : ""}
          </button>
        `;
      })
      .join("")}
  `;
}

/** One task in the Now / Next summary: a button that shows it on the map, with its notes when they say why. */
function nowNextRow(task: TaskNode, label: string) {
  return `
    <button class="link-item now-next-item ${toneClass(task.status)}" data-jump-node="${escXml(task.id)}" data-focus="now:${escXml(task.id)}">
      ${taskLineHtml(task, label)}
      ${task.status === "blocked" && task.notes ? `<span class="link-item-notes">${escXml(truncate(task.notes, 200))}</span>` : ""}
    </button>`;
}

/** Where the session stands: what's blocked and why, what the agent is doing, and what's next. */
function nowNextHtml(doc: MindmapDocument): string {
  const summary = nowNext(doc);
  if (summary.done) return `<div class="section-title">Now / Next</div><div class="now-next-done">✔ Every task is completed.</div>`;
  const rows = nowNextTasks(summary).map(({ task, label }) => nowNextRow(task, label));
  return rows.length ? `<div class="section-title">Now / Next</div>${rows.join("")}` : "";
}

/** The same as MAX_ANSWER_LENGTH in src/model/schema.ts, which the viewer can't import without bundling zod. */
const MAX_ANSWER = 10_000;

/** The answer box on screen, if there is one. */
const answerBox = (): HTMLTextAreaElement | null => content.querySelector<HTMLTextAreaElement>("textarea[data-reply]");

/**
 * The box of a task that was removed, or whose session was deleted, while you were answering it. It stays,
 * so that what you go on typing lands in it rather than on the page's shortcuts.
 */
let orphan: { mindmap: string; task: string; view: string } | null = null;

function trackOrphan(doc: MindmapDocument | null): void {
  const box = answerBox();
  const { mindmap, reply: task } = box?.dataset ?? {};
  const gone =
    mindmap !== undefined && task !== undefined && (doc?.id === mindmap ? !nodeById(doc, task) : !state.sessions.some((s) => s.id === mindmap));
  if (!gone) {
    orphan = null;
    return;
  }
  // It stays while you're in it, and otherwise until you pick another card or session.
  const view = `${doc?.id} ${state.selectedNodeId}`;
  if (box === document.activeElement || (!orphan && draftOf(mindmap, task))) orphan = { mindmap, task, view };
  else if (orphan && orphan.view !== view) orphan = null;
}

const ANSWER_NOTES: Record<AnswerStatus, string> = {
  open: "The agent is waiting for your answer.",
  resend: "Your earlier answer did not reach the agent. It's waiting again, so you can send it now.",
  sending: "Sending…",
  sent: "Sent. Waiting for the agent to collect it.",
  unknown: "Sent, but the viewer server is out of reach, so whether the agent collected it isn't known.",
  delivered: "Delivered to the agent.",
  missed: "Your answer did not reach the agent: it stopped waiting before collecting it.",
  taken: "An answer to this question has already been sent.",
  idle: "No agent is waiting for an answer now, so this can't be sent. Your text is still here.",
};
/** What was sent can't be edited: it's what the agent has, or may yet collect. */
const SENT_STATUSES: readonly AnswerStatus[] = ["sending", "sent", "unknown", "delivered"];
const DISCARDABLE: readonly AnswerStatus[] = ["idle", "missed", "taken", "delivered"];

/** What the box says under itself. `node` is its task, unless that has been removed. */
function answerNote(status: AnswerStatus, node: MindmapNode | undefined): string {
  const stillBlocked = node !== undefined && isTask(node) && node.status === "blocked";
  if (status === "missed") {
    return `${ANSWER_NOTES.missed} ${
      stillBlocked
        ? "It's kept, and goes to the agent if it asks this question again."
        : "The task has moved on, so tell the agent in chat if it still matters."
    }`;
  }
  if (!node && status !== "delivered") return "The task you were answering was removed. Your text is still here.";
  return ANSWER_NOTES[status];
}

/**
 * Where you answer the question an agent is waiting on. Without its `node`, because the task is gone, it
 * only keeps your text.
 */
function replyHtml(mindmap: string, task: string, node?: MindmapNode): string {
  const status = answerStatus(mindmap, task);
  const draft = draftOf(mindmap, task);
  const key = escXml(replyKey(mindmap, task));
  // The parser drops a line break right after <textarea>, so a draft that starts with one needs another.
  const lead = draft.startsWith("\n") ? "\n" : "";
  // No button where nothing can be sent.
  const send = node && (status === "open" || status === "resend" || status === "sending")
    ? `<button data-keep="send" data-send-answer="${escXml(task)}" data-focus="send:${key}" title="Send your answer to the agent (⌘↵ or Ctrl+Enter)" ${canSend(status, draft) ? "" : "disabled"}>Send</button>`
    : "";
  const discard =
    DISCARDABLE.includes(status) || !node
      ? `<button class="secondary" data-keep="discard" data-discard-reply data-focus="discard-reply:${key}">${status === "delivered" || status === "missed" ? "Dismiss" : "Discard answer"}</button>`
      : "";
  // Only a missed answer the agent can still collect is fixed; the others may be edited and sent again.
  const kept = status === "missed" && node !== undefined && isTask(node) && node.status === "blocked";
  // data-keep: a redraw leaves the box and its buttons on the page (see setHtml).
  return `<div class="reply-box" data-keep="reply:${key}">
    <label class="section-title reply-label" for="reply-text">Your answer</label>
    <textarea id="reply-text" class="reply-text" data-keep="text" data-reply="${escXml(task)}" data-mindmap="${escXml(mindmap)}" rows="3" maxlength="${MAX_ANSWER}" placeholder="Answer the agent's question…" ${SENT_STATUSES.includes(status) || kept ? "readonly" : ""}>${lead}${escXml(draft)}</textarea>
    <div class="reply-note" role="status">${escXml(problemOf(mindmap, task) ?? answerNote(status, node))}</div>
    <div class="reply-actions" data-keep="actions">${send}${discard}</div>
  </div>`;
}

/**
 * The box for a card: while an agent is waiting on it, and after that for as long as you're typing in it or
 * it holds an answer. Never for a file opened from disk: no agent is waiting on it.
 */
function taskReplyHtml(doc: MindmapDocument, node: MindmapNode): string {
  if (orphan || !isTask(node) || state.localFile !== null) return "";
  const status = answerStatus(doc.id, node.id);
  const box = answerBox();
  const inUse = box === document.activeElement && box?.dataset.mindmap === doc.id && box.dataset.reply === node.id;
  if (status !== "open" && status !== "resend" && !inUse && !draftOf(doc.id, node.id)) return "";
  sawDelivery(doc.id, node.id);
  return replyHtml(doc.id, node.id, node);
}

function inspectorHtml(doc: MindmapDocument, node: MindmapNode): string {
  const findHit = matchingFile(node, state.mapQuery);
  const rows = node.files.map((f): FileRow => ({ path: f.path, autoDetected: isAutoDetected(f), html: () => fileItemHtml(f, { findHit: f.path === findHit }) }));
  const filesHtml =
    node.files.length === 0
      ? `<div style="color:var(--muted);font-size:12px;">No files logged on this node yet.</div>`
      : filteredRows(rows).length === 0
        ? noFilesFound()
        : fileListHtml(rows, "node", findHit);

  return `
    ${breadcrumbHtml(doc, node)}
    <div class="inspector-card">
      <div class="inspector-title">${escXml(node.label)}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:6px;">
        <span class="type-tag ${toneClass(node.type)}">${escXml(TYPE_BADGES[node.type] || node.type)}</span>
        ${isTask(node) ? `<span class="status-tag ${toneClass(node.status)}">${escXml(node.status.replace("_", " "))}</span>` : ""}
        <button class="copy-id" data-copy="${escXml(node.id)}" data-focus="copy-id" title="Copy this ID, to point an agent at the node">ID: <code>${escXml(node.id)}</code> ⧉</button>
      </div>
    </div>

    ${node.type === "root" ? nowNextHtml(doc) : ""}

    ${
      node.notes
        ? `<div class="section-title">Agent Thinking / Notes</div>
           <div class="notes-box">${escXml(node.notes)}</div>`
        : ""
    }

    ${taskReplyHtml(doc, node)}

    ${childrenHtml(doc, node)}

    ${linksHtml(doc, node)}

    <div class="section-title">Files & Changes on Node (${node.files.length}) ${tallyHtml(nodeChanges(node))}</div>
    ${node.files.length ? editorPickerHtml() : ""}
    ${fileFilterHtml(node.files.length)}
    <div id="file-list">${filesHtml}</div>
  `;
}

function changesHtml(doc: MindmapDocument): string {
  const fileMap = aggregateFiles(Object.values(doc.nodes));
  if (fileMap.size === 0) {
    return `<div style="color:var(--muted);font-size:12.5px;">No files have been logged yet. Use <code>log_file_touch</code> or click <b>⎇ Sync Git</b>.</div>`;
  }

  const all = [...fileMap.values()].sort((a, b) => b.touch.timestamp.localeCompare(a.touch.timestamp));
  const changed = all.filter((f) => f.touch.action !== "read");
  const readOnly = all.filter((f) => f.touch.action === "read");
  const allChanges = changed.flatMap((f) => f.changes);

  const filterChips = [
    `<button class="kind-filter ${state.changeKindFilter ? "" : "active"}" data-kind="" data-focus="kind:" aria-pressed="${!state.changeKindFilter}">All ${allChanges.length}</button>`,
    ...tallyChanges(allChanges).map(
      ([k, n]) =>
        `<button class="kind-filter toned ${toneClass(k)} ${state.changeKindFilter === k ? "active" : ""}" data-kind="${k}" data-focus="kind:${k}" aria-pressed="${state.changeKindFilter === k}">${CHANGE_KINDS[k].glyph} ${CHANGE_KINDS[k].label} ${n}</button>`
    ),
  ].join("");

  const visible = state.changeKindFilter
    ? changed
        .map((f) => ({ f, changes: f.changes.filter((c) => kindOf(c) === state.changeKindFilter) }))
        .filter((x) => x.changes.length > 0)
    : changed.map((f) => ({ f, changes: f.changes }));

  const overlapNote = overlapNotes(doc);
  const marks = viewedIn(doc);
  const changeRows = visible.map(({ f, changes }): FileRow => {
    const review = reviewOf(marks, f.touch.path, f.touch.timestamp);
    return {
      path: f.touch.path,
      autoDetected: f.autoDetected,
      viewed: review === "viewed",
      html: () =>
        fileItemHtml(f.touch, {
          changes,
          meta: `${overlapNote(f.touch)}<div class="file-meta">via ${f.nodes.map((n) => `<b>${escXml(n.label)}</b>`).join(", ")}</div>`,
          review,
        }),
    };
  });
  const readRows = readOnly.map((f: AggregatedFile): FileRow => ({ path: f.touch.path, autoDetected: false, html: () => fileItemHtml(f.touch, { compact: true }) }));
  // Progress counts every listed file, auto-detected ones too: they're changes to review like the rest.
  const matching = filteredRows(changeRows);
  // A highlighted file stays, viewed or not: its row is what clears the highlight on the map.
  const left = state.hideViewed ? changeRows.filter((r) => !r.viewed || r.path === state.highlightedFilePath) : changeRows;
  const narrowed = state.changeKindFilter !== null || state.fileQuery.trim() !== "";
  const changedHtml = !matching.length
    ? `<div style="color:var(--muted);font-size:12px;">No matching changes.</div>`
    : filteredRows(left).length
      ? fileListHtml(left, "changed")
      : `<div style="color:var(--muted);font-size:12px;margin-bottom:8px;">All ${matching.length} ${narrowed ? "matching" : "changed"} file${matching.length === 1 ? " is" : "s are"} viewed.</div>`;
  const showReads = filteredRows(readRows).length > 0 && !state.changeKindFilter;

  return `
    ${allChanges.length ? `<div class="kind-filters">${filterChips}</div>` : ""}
    ${editorPickerHtml()}
    ${fileFilterHtml(all.length)}
    <div id="file-list">
      ${changedHeadHtml(matching.length, matching.filter((r) => r.viewed).length, state.hideViewed)}
      ${changedHtml}
      ${showReads ? `<div class="section-title">Read for Context (${filteredRows(readRows).length})</div>${fileListHtml(readRows, "read")}` : ""}
    </div>
  `;
}

function activityHtml(doc: MindmapDocument): string {
  const log = doc.activityLog;
  if (log.length === 0) return `<div style="color:var(--muted);font-size:12.5px;">No activity recorded yet.</div>`;
  const fileEvents = log.filter(isFileEvent).length;
  const shown = state.showFileEvents ? log : log.filter((entry) => !isFileEvent(entry));
  const toggle = fileEvents
    ? `<button class="file-group-toggle" data-toggle-file-events data-focus="toggle-file-events" aria-expanded="${state.showFileEvents}">${state.showFileEvents ? "▾" : "▸"} Auto-detected file changes (${fileEvents})</button>`
    : "";
  const empty = shown.length === 0 ? `<div style="color:var(--muted);font-size:12.5px;">Only auto-detected file changes so far.</div>` : "";
  const unseen = new Set(unseenActivity());
  const newCount = shown.filter((entry) => unseen.has(entry)).length;
  const summary = newCount
    ? `<div class="activity-new-summary"><span class="unseen-dot"></span>${newCount} new since you last looked <button class="link-button" data-mark-seen>Mark seen</button></div>`
    : "";
  // Newest first, under a heading for each day. Entries about a node that still exists jump to it.
  let day = "";
  // A line marks where the entries you'd already seen begin: below the last new one. New entries
  // aren't always one block on top, since opening a card marks just its own entries seen.
  let lastNew = -1;
  shown.forEach((entry, i) => {
    if (unseen.has(entry)) lastNew = i;
  });
  const rows = shown
    .map((entry, i) => {
      const isNew = unseen.has(entry);
      const divider = lastNew >= 0 && i === lastNew + 1 ? `<div class="activity-seen-divider">Seen before</div>` : "";
      const label = dayLabel(entry.timestamp);
      const heading = label === day && !divider ? "" : `<div class="section-title">${escXml(label)}</div>`;
      day = label;
      const time = new Date(entry.timestamp);
      const node = entry.nodeId ? nodeById(doc, entry.nodeId) : undefined;
      const body = `
        <div class="activity-time" title="${escXml(time.toLocaleString())}">${escXml(time.toLocaleTimeString())}${isNew ? ` <span class="activity-new">new</span>` : ""}</div>
        ${activityMessageHtml(entry, node)}`;
      const classes = `activity-item${isNew ? " unseen" : ""}`;
      return node
        ? `${divider}${heading}<button class="${classes} ${node.id === state.selectedNodeId ? "active" : ""}" data-jump-node="${escXml(node.id)}" data-focus="activity:${escXml(entry.timestamp)}:${escXml(node.id)}" title="Show “${escXml(node.label)}” on the map">${body}</button>`
        : `${divider}${heading}<div class="${classes}">${body}</div>`;
    })
    .join("");
  return `${toggle}${summary}${empty}${rows}`;
}

const content = byId("sidebar-content");

const orphanHtml = (): string => (orphan ? replyHtml(orphan.mindmap, orphan.task) : "");

function sidebarHtml(doc: MindmapDocument): string {
  if (state.activeTab === "files") return changesHtml(doc);
  if (state.activeTab === "activity") return activityHtml(doc);
  const node = nodeById(doc, state.selectedNodeId) ?? doc.nodes[ROOT];
  return node ? orphanHtml() + inspectorHtml(doc, node) : "";
}

/** What the panel showed last time: the scroll position only means something for the same thing. */
let shownView = "";

const activityTab = document.querySelector<HTMLElement>('.sidebar-tab[data-tab="activity"]');

/** The Activity tab counts what's new since you last looked. */
function updateActivityTab() {
  if (!activityTab) return;
  const shown = unseenActivity().filter((entry) => state.showFileEvents || !isFileEvent(entry)).length;
  activityTab.textContent = shown ? `Activity (${shown} new)` : "Activity";
  activityTab.classList.toggle("has-new", shown > 0);
}

/**
 * Redraw the panel. When "Hide viewed" takes away the file row that has focus, go on to the file now
 * in its place, else the last one, else the toggle.
 */
function redrawKeepingPlace(html: string) {
  const viewedBoxes = () => [...content.querySelectorAll<HTMLInputElement>("input[data-viewed]")];
  const box = document.activeElement?.closest(".file-item")?.querySelector<HTMLInputElement>("input[data-viewed]");
  const i = box ? viewedBoxes().indexOf(box) : -1;
  setHtml(content, html);
  if (i < 0 || content.contains(document.activeElement)) return;
  const boxes = viewedBoxes();
  (boxes[i] ?? boxes.at(-1) ?? content.querySelector<HTMLElement>('[data-focus="hide-viewed"]'))?.focus();
}

export function renderSidebar(doc: MindmapDocument | null): void {
  updateActivityTab();
  trackOrphan(doc);
  if (!doc) {
    setHtml(content, `${orphanHtml()}<div style="color:var(--muted);font-size:13px;">Load or create a mindmap to inspect plan tasks, HLD concepts, and touched code.</div>`);
    return;
  }
  forgetDelivered(replyKey(doc.id, state.selectedNodeId));
  redrawKeepingPlace(sidebarHtml(doc));
  updateActivityTab();
  const view = `${doc.id} ${state.activeTab} ${state.activeTab === "inspector" ? state.selectedNodeId : ""}`;
  if (view !== shownView) content.scrollTop = 0;
  shownView = view;
}

/** Redraw only the list below the path filter. Rebuilding the box being typed in would break IME composition and undo. */
function updateFileList(doc: MindmapDocument) {
  const page = document.createElement("template");
  page.innerHTML = sidebarHtml(doc);
  const next = page.content.querySelector("#file-list");
  if (next) content.querySelector("#file-list")?.replaceWith(next);
}

async function copyId(id: string) {
  try {
    await navigator.clipboard.writeText(id);
    toast(`Copied ${id}`);
  } catch (err) {
    toast(`Could not copy the ID: ${errorMessage(err)}`, { error: true });
  }
}

/** Sends what's in the box to the agent. Does nothing if it can't be sent, or is on its way already. */
async function sendAnswer(mindmapId: string, nodeId: string) {
  const sending = startSending(mindmapId, nodeId);
  if (!sending) return;
  renderSidebar(state.currentDoc);
  let problem: string | undefined;
  try {
    const res = await fetch("/api/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mindmapId, nodeId, ...sending }),
    });
    if (!res.ok) problem = `Not sent: ${serverJson<{ error?: string }>(await res.text()).error ?? `HTTP ${res.status}`}.`;
  } catch (err) {
    problem = `The viewer server didn't answer, so this may not have been sent: ${errorMessage(err)}`;
  }
  doneSending(mindmapId, nodeId, problem);
  renderSidebar(state.currentDoc);
}

/** Drops the answer in the box, which takes the box of a task nobody is waiting on with it. */
function discardAnswer() {
  const { mindmap, reply } = answerBox()?.dataset ?? {};
  if (mindmap !== undefined && reply !== undefined) discardReply(mindmap, reply);
  orphan = null;
  content.focus({ preventScroll: true });
  renderSidebar(state.currentDoc);
}

content.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest("[data-mark-seen]")) {
    if (state.currentDoc && state.currentDoc.id === state.currentId) markAllSeen(state.currentDoc);
    render();
    return;
  }
  // These have their own job (opening the file or another session, or marking it viewed), so the row isn't also highlighted.
  if (e.target.closest(".open-file, .editor-picker, .viewed-mark, .overlap-note a")) return;
  const el = e.target.closest<HTMLElement>("[data-jump-node], [data-copy], [data-send-answer], [data-discard-reply], [data-kind], [data-toggle-auto], [data-toggle-file-events], [data-hide-viewed], [data-show-more], .file-item");
  if (!el) return;
  if (el.dataset.jumpNode !== undefined) {
    showNode(el.dataset.jumpNode);
    // The row a keyboard user was on may be gone now; don't drop them back at the top of the page.
    if (e.detail === 0 && !content.contains(document.activeElement)) content.focus({ preventScroll: true });
  } else if (el.dataset.copy !== undefined) {
    void copyId(el.dataset.copy);
  } else if (el.dataset.sendAnswer !== undefined) {
    const mindmap = answerBox()?.dataset.mindmap;
    if (mindmap !== undefined) void sendAnswer(mindmap, el.dataset.sendAnswer);
  } else if (el.dataset.discardReply !== undefined) {
    discardAnswer();
  } else if (el.dataset.kind !== undefined) {
    const kind = el.dataset.kind;
    state.changeKindFilter = isChangeKind(kind) ? kind : null;
    state.fileLimit = FILE_PAGE;
    render();
    if (state.changeKindFilter) revealHighlighted();
  } else if (el.dataset.toggleAuto !== undefined) {
    state.showAutoFiles = !state.showAutoFiles;
    renderSidebar(state.currentDoc);
  } else if (el.dataset.toggleFileEvents !== undefined) {
    state.showFileEvents = !state.showFileEvents;
    renderSidebar(state.currentDoc);
  } else if (el.dataset.hideViewed !== undefined) {
    state.hideViewed = !state.hideViewed;
    state.fileLimit = FILE_PAGE;
    renderSidebar(state.currentDoc);
  } else if (el.dataset.showMore !== undefined) {
    state.fileLimit += FILE_PAGE;
    renderSidebar(state.currentDoc);
  } else {
    const fp = el.dataset.filePath ?? null;
    state.highlightedFilePath = state.highlightedFilePath === fp ? null : fp;
    render();
    if (state.highlightedFilePath) revealHighlighted();
  }
});

function onFileFilter(e: Event) {
  if (!(e.target instanceof HTMLInputElement) || e.target.id !== "file-filter") return;
  if (e instanceof InputEvent && e.isComposing) return; // compositionend follows, with the finished text
  state.fileQuery = e.target.value;
  state.fileLimit = FILE_PAGE;
  if (state.currentDoc) updateFileList(state.currentDoc);
}

function onViewedChange(box: HTMLInputElement) {
  const { viewed: path, at } = box.dataset;
  if (!state.currentDoc || path === undefined) return;
  setViewed(state.currentDoc, path, box.checked ? at : undefined);
  renderSidebar(state.currentDoc);
}

content.addEventListener("change", (e) => {
  if (e.target instanceof HTMLInputElement && e.target.dataset.viewed !== undefined) return onViewedChange(e.target);
  if (!(e.target instanceof HTMLSelectElement) || e.target.dataset.editor === undefined || !isEditor(e.target.value)) return;
  state.editor = e.target.value;
  try {
    localStorage.setItem(EDITOR_KEY, state.editor);
  } catch {
    // Storage blocked or full: the choice lasts until the page is closed.
  }
  renderSidebar(state.currentDoc);
});

/** Keeps what's typed in the answer box, and enables Send once there's something to say. */
content.addEventListener("input", (e) => {
  if (!(e.target instanceof HTMLTextAreaElement)) return;
  // The box names its own session, which may not be the one being loaded by now.
  const { mindmap, reply } = e.target.dataset;
  if (mindmap === undefined || reply === undefined) return;
  setDraft(mindmap, reply, e.target.value);
  content.querySelector("[data-send-answer]")?.toggleAttribute("disabled", !canSend(answerStatus(mindmap, reply), e.target.value));
});

content.addEventListener("keydown", (e) => {
  if (!(e.target instanceof HTMLTextAreaElement) || e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.isComposing) return;
  const { mindmap, reply } = e.target.dataset;
  if (mindmap === undefined || reply === undefined) return;
  e.preventDefault();
  void sendAnswer(mindmap, reply);
});

content.addEventListener("input", onFileFilter);
content.addEventListener("compositionend", onFileFilter);

export function updateTabUI(): void {
  document.querySelectorAll<HTMLElement>(".sidebar-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === state.activeTab);
    btn.setAttribute("aria-selected", String(btn.dataset.tab === state.activeTab));
  });
}

document.querySelectorAll<HTMLElement>(".sidebar-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = SIDEBAR_TABS.find((t) => t === btn.dataset.tab);
    if (!tab) return;
    state.activeTab = tab;
    if (state.activeTab !== "files") state.changeKindFilter = null;
    resetFileList();
    updateTabUI();
    render();
  });
});
