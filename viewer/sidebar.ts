/** The right-hand panel: the Inspector, Changes and Activity tabs. */

import { aggregateFiles, isAutoDetected, isFileEvent, touchChanges, type AggregatedFile } from "../src/model/file-stats.js";
import { isChangeKind, isTask } from "../src/model/kinds.js";
import type { ActivityEntry, CodeChange, FileTouch, MindmapDocument, MindmapNode, TaskNode } from "../src/model/schema.js";
import { fileLogText } from "./activity-text.js";
import { revealHighlighted, showNode } from "./canvas.js";
import { CHANGE_KINDS, TYPE_BADGES, kindOf, nodeChanges, statusIconHtml, tallyChanges, tallyHtml, toneClass } from "./display.js";
import { byId, errorMessage, escXml, setHtml, truncate } from "./dom.js";
import { EDITORS, EDITOR_NAMES, editorUrl, firstLine, isEditor } from "./editor-link.js";
import { ROOT, ancestors, subtree } from "./layout.js";
import { nowNext } from "./now-next.js";
import { canReply, replyDraft, replyMessage, setReplyDraft } from "./reply.js";
import { matchingFile } from "./search.js";
import { markAllSeen } from "./seen-store.js";
import { FILE_PAGE, SIDEBAR_TABS, nodeById, render, resetFileList, state, unseenActivity } from "./state.js";
import { dayLabel } from "./time.js";
import { toast } from "./toast.js";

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

function fileItemHtml(f: FileTouch, { changes = touchChanges(f), meta = "", compact = false, findHit = false }: FileItemOptions = {}) {
  const highlighted = state.highlightedFilePath === f.path;
  const classes = ["file-item", compact ? "read-only" : "", highlighted || findHit ? "active-highlight" : "", findHit ? "find-hit" : ""];
  const details = compact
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
      </div>
      ${details}
    </div>`;
}

/** One row of a file list. The HTML is only built for rows that are shown: a session can have thousands. */
interface FileRow {
  path: string;
  autoDetected: boolean;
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

/** An entry's message: a file entry as in the Changes tab, a status change with its status's icon. */
function activityMessageHtml(entry: ActivityEntry, node: MindmapNode | undefined): string {
  const file = fileLogText(entry, node?.label);
  if (file) {
    const on = file.on === undefined ? "" : `<div class="activity-on">on ${escXml(file.on)}</div>`;
    return `<div><span class="action-badge ${toneClass(file.action)}">${escXml(file.action)}</span> ${escXml(file.text)}</div>${on}`;
  }
  return `<div>${entry.status ? `${statusIconHtml(entry.status)} ` : ""}${escXml(entry.message)}</div>`;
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
function nowNextRow(task: TaskNode, label: string, showNotes: boolean) {
  return `
    <button class="link-item now-next-item ${toneClass(task.status)}" data-jump-node="${escXml(task.id)}" data-focus="now:${escXml(task.id)}">
      <span class="link-item-line"><span class="now-next-label">${escXml(label)}</span> ${escXml(task.label)}</span>
      ${showNotes && task.notes ? `<span class="link-item-notes">${escXml(truncate(task.notes, 200))}</span>` : ""}
    </button>`;
}

/** Where the session stands: what's blocked and why, what the agent is doing, and what's next. */
function nowNextHtml(doc: MindmapDocument): string {
  const { blocked, working, next, done } = nowNext(doc);
  if (done) return `<div class="section-title">Now / Next</div><div class="now-next-done">✔ Every task is completed.</div>`;
  const rows = [
    ...blocked.map((t) => nowNextRow(t, "✖ Blocked", true)),
    ...working.map((t) => nowNextRow(t, "◐ Now", false)),
    ...(next ? [nowNextRow(next, "○ Next", false)] : []),
  ];
  return rows.length ? `<div class="section-title">Now / Next</div>${rows.join("")}` : "";
}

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
  if (box === document.activeElement || (!orphan && replyDraft(mindmap, task))) orphan = { mindmap, task, view };
  else if (orphan && orphan.view !== view) orphan = null;
}

/** "blocked": the agent is waiting. Otherwise the box is only there because you were using it. */
type ReplyState = "blocked" | "unblocked" | "removed";

const REPLY_NOTES: Record<ReplyState, string> = {
  blocked: "",
  unblocked: "This task is no longer blocked.",
  removed: "The task you were answering was removed. Copy your text if you still need it.",
};

/** Where you answer a blocked task's question, to copy the answer to the agent. */
function replyHtml(mindmap: string, task: string, reply: ReplyState): string {
  const draft = replyDraft(mindmap, task);
  const key = escXml(`${mindmap} ${task}`);
  // The parser drops a line break right after <textarea>, so a draft that starts with one needs another.
  const lead = draft.startsWith("\n") ? "\n" : "";
  const copy =
    reply === "removed"
      ? ""
      : `<button class="secondary" data-keep="copy" data-copy-reply="${escXml(task)}" data-focus="copy-reply:${key}" title="Copy a message with your answer, to paste to the agent" ${canReply(draft) ? "" : "disabled"}>Copy reply</button>`;
  const discard =
    reply === "blocked" ? "" : `<button class="secondary" data-keep="discard" data-discard-reply data-focus="discard-reply:${key}">Discard answer</button>`;
  // data-keep: a redraw leaves the box and its buttons on the page (see setHtml).
  return `<div class="reply-box" data-keep="reply:${key}">
    <label class="section-title reply-label" for="reply-text">Your answer</label>
    <textarea id="reply-text" class="reply-text" data-keep="text" data-reply="${escXml(task)}" data-mindmap="${escXml(mindmap)}" rows="3" placeholder="Answer what it's waiting on…">${lead}${escXml(draft)}</textarea>
    ${REPLY_NOTES[reply] ? `<div class="reply-note" role="status">${REPLY_NOTES[reply]}</div>` : ""}
    <div class="reply-actions" data-keep="actions">${copy}${discard}</div>
  </div>`;
}

/**
 * The box for a card: on a blocked task, and after that for as long as you're typing in it or it holds
 * an answer. Never for a file opened from disk: no agent here is waiting on it, and its IDs were never checked.
 */
function taskReplyHtml(doc: MindmapDocument, node: MindmapNode): string {
  if (orphan || !isTask(node) || state.localFile !== null) return "";
  if (node.status === "blocked") return replyHtml(doc.id, node.id, "blocked");
  const box = answerBox();
  const inUse = box === document.activeElement && box?.dataset.mindmap === doc.id && box.dataset.reply === node.id;
  return inUse || replyDraft(doc.id, node.id) ? replyHtml(doc.id, node.id, "unblocked") : "";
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

  const changeRows = visible.map(({ f, changes }): FileRow => ({
    path: f.touch.path,
    autoDetected: f.autoDetected,
    html: () =>
      fileItemHtml(f.touch, {
        changes,
        meta: `<div class="file-meta">via ${f.nodes.map((n) => `<b>${escXml(n.label)}</b>`).join(", ")}</div>`,
      }),
  }));
  const readRows = readOnly.map((f: AggregatedFile): FileRow => ({ path: f.touch.path, autoDetected: false, html: () => fileItemHtml(f.touch, { compact: true }) }));
  const changedHtml = filteredRows(changeRows).length ? fileListHtml(changeRows, "changed") : `<div style="color:var(--muted);font-size:12px;">No matching changes.</div>`;
  const showReads = filteredRows(readRows).length > 0 && !state.changeKindFilter;

  return `
    ${allChanges.length ? `<div class="kind-filters">${filterChips}</div>` : ""}
    ${editorPickerHtml()}
    ${fileFilterHtml(all.length)}
    <div id="file-list">
      <div class="section-title">Changed Files (${filteredRows(changeRows).length}) · newest first</div>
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

const orphanHtml = (): string => (orphan ? replyHtml(orphan.mindmap, orphan.task, "removed") : "");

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

export function renderSidebar(doc: MindmapDocument | null): void {
  updateActivityTab();
  trackOrphan(doc);
  if (!doc) {
    setHtml(content, `${orphanHtml()}<div style="color:var(--muted);font-size:13px;">Load or create a mindmap to inspect plan tasks, HLD concepts, and touched code.</div>`);
    return;
  }
  setHtml(content, sidebarHtml(doc));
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

async function copyText(text: string, what: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch (err) {
    toast(`Could not copy the ${what}: ${errorMessage(err)}`, { error: true });
  }
}

/** The message is built on the click, from the task as it is now. */
function copyReply(id: string) {
  const doc = state.currentDoc;
  const node = doc && nodeById(doc, id);
  if (!doc || !node || !isTask(node)) return;
  void copyText(replyMessage(doc, node, replyDraft(doc.id, node.id)), "reply", "Copied your reply. Paste it to the agent.");
}

/** Drops the answer in the box, which takes the box of a task that isn't blocked with it. */
function discardReply() {
  const { mindmap, reply } = answerBox()?.dataset ?? {};
  if (mindmap !== undefined && reply !== undefined) setReplyDraft(mindmap, reply, "");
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
  // The editor opens the file; the card shouldn't also highlight it.
  if (e.target.closest(".open-file, .editor-picker")) return;
  const el = e.target.closest<HTMLElement>("[data-jump-node], [data-copy], [data-copy-reply], [data-discard-reply], [data-kind], [data-toggle-auto], [data-toggle-file-events], [data-show-more], .file-item");
  if (!el) return;
  if (el.dataset.jumpNode !== undefined) {
    showNode(el.dataset.jumpNode);
    // The row a keyboard user was on may be gone now; don't drop them back at the top of the page.
    if (e.detail === 0 && !content.contains(document.activeElement)) content.focus({ preventScroll: true });
  } else if (el.dataset.copy !== undefined) {
    void copyText(el.dataset.copy, "ID", `Copied ${el.dataset.copy}`);
  } else if (el.dataset.copyReply !== undefined) {
    copyReply(el.dataset.copyReply);
  } else if (el.dataset.discardReply !== undefined) {
    discardReply();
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

content.addEventListener("change", (e) => {
  if (!(e.target instanceof HTMLSelectElement) || e.target.dataset.editor === undefined || !isEditor(e.target.value)) return;
  state.editor = e.target.value;
  try {
    localStorage.setItem(EDITOR_KEY, state.editor);
  } catch {
    // Storage blocked or full: the choice lasts until the page is closed.
  }
  renderSidebar(state.currentDoc);
});

/** Keeps what's typed in the answer box, and offers to copy it once there's something to say. */
content.addEventListener("input", (e) => {
  if (!(e.target instanceof HTMLTextAreaElement)) return;
  // The box names its own session, which may not be the one being loaded by now.
  const { mindmap, reply } = e.target.dataset;
  if (mindmap === undefined || reply === undefined) return;
  setReplyDraft(mindmap, reply, e.target.value);
  const button = content.querySelector("[data-copy-reply]");
  if (button) button.toggleAttribute("disabled", !canReply(e.target.value));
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
