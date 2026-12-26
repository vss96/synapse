/** The left-hand session list, and opening sessions. */

import type { MindmapDocument, MindmapList, MindmapListItem, QuestionViews } from "../src/model/schema.js";
import { isFinished as isDone } from "../src/model/board-steps.js";
import { requestFreshView, showMap } from "./canvas.js";
import { loadCollapsed } from "./collapse.js";
import { fileCountText, handoffText } from "./display.js";
import { hueOf } from "./hue.js";
import { miniCell, progressBeads, sessionLook } from "./mini-cell.js";
import { byId, errorMessage, escXml, serverJson, setHtml } from "./dom.js";
import { ROOT } from "./layout.js";
import { overlapLines } from "./overlap-view.js";
import { closeDrawer, remember, remembered } from "./panels.js";
import { onPinsElsewhere, pins, setPinned } from "./pin-store.js";
import { PINNED_GROUP, PIN_MARK, groupWithPinned, pinnedFirst, withPin } from "./pins.js";
import { repoKey } from "./agent-lanes.js";
import { STATUS_FILTERS, inOrder, isFinished, isIdle, sessionsInView, visibleSessions, type SessionView } from "./session-filter.js";
import { ARCHIVED_GROUP, repoName, worktreeName } from "./session-groups.js";
import { OVERVIEW_HASH, isOverviewHash, sessionHash, sessionIdFromHash } from "./session-link.js";
import { nodeById, render, resetSelection, state } from "./state.js";
import { timeAgo } from "./time.js";
import { changedSince } from "./seen.js";
import { markAllSeen, seenOf } from "./seen-store.js";
import { toast } from "./toast.js";

/** A change the server pushes to every open page. */
export type ViewerEvent =
  | { type: "connected" }
  | { type: "mindmap_updated"; id: string; item: MindmapListItem }
  | { type: "mindmap_deleted"; id: string }
  | { type: "mindmap_unreadable"; id: string; error: string }
  /** Who is waiting for your answers on one mindmap. */
  | { type: "questions"; id: string; questions: QuestionViews };

type SessionEvent = Exclude<ViewerEvent, { type: "connected" | "questions" }>;

/**
 * Leaving the open session: everything it showed has been seen. Not from the overview: the session
 * was seen as the overview opened, and updates since then arrived behind the board, unseen.
 */
export function leaveSession(): void {
  if (state.overview) return;
  if (state.currentDoc && state.currentId === state.currentDoc.id) markAllSeen(state.currentDoc);
}

/** The session on its way was just picked, even if it's the one that was open behind the overview. */
let opening = false;

export function loadMindmap(doc: MindmapDocument): void {
  const isNew = doc.id !== state.currentDoc?.id;
  // A finished session opens on its handoff. One that finishes while you watch its map stays on the map.
  if (isNew || opening) state.handoff = isDone(doc);
  else if (!isDone(doc)) showMap(); // it's under way again
  opening = false;
  if (isNew) {
    requestFreshView();
    state.collapsed = loadCollapsed(doc.id);
    // A session opened for the first time has nothing new in it: there's nothing to compare with.
    if (!seenOf(doc.id)) markAllSeen(doc);
  }
  state.currentDoc = doc;
  state.currentId = doc.id;
  if (!nodeById(doc, state.selectedNodeId)) state.selectedNodeId = ROOT;
  render();
}

let latestFetch = 0;

export async function fetchMindmapById(id: string): Promise<void> {
  if (!id) return;
  const fetchId = ++latestFetch;
  const res = await fetch(`/api/mindmaps/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (res.ok) {
    const doc = serverJson<MindmapDocument>(await res.text());
    // Ignore a session we already switched away from, and an older copy that lost a race with a newer one.
    if (id === state.currentId && fetchId === latestFetch) loadMindmap(doc);
  }
}

/** Sessions updated this recently get a live dot. */
export const LIVE_WINDOW_MS = 2 * 60 * 1000;
/** How long a Delete button waits for its second click. */
const DELETE_ARMED_MS = 4000;
/** A second click sooner than this is a double-click on Delete, not a decision. */
const DELETE_MIN_CONFIRM_MS = 500;
/** The server deletes by mindmap id, so a file with any other name has to be removed by hand. */
const DELETABLE_ID = /^[A-Za-z0-9_-]+$/;

const sessionList = byId("session-list");
const archivedToggle = byId("archived-toggle");
const recentToggle = byId("recent-toggle");
const statusButtons = document.querySelectorAll<HTMLElement>("#session-status button");

const COLLAPSED_GROUPS_KEY = "synapse.collapsedGroups";
const RECENT_KEY = "synapse.sessionsRecent";

state.recentSessions = remembered(RECENT_KEY) === "1";

/** Group keys the user collapsed; the archived group starts collapsed. */
const collapsedGroups = new Set<string>(
  (() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_GROUPS_KEY) ?? "null");
      return Array.isArray(saved) ? saved.filter((k): k is string => typeof k === "string") : [ARCHIVED_GROUP];
    } catch {
      return [ARCHIVED_GROUP];
    }
  })(),
);

function toggleGroup(key: string) {
  if (!collapsedGroups.delete(key)) collapsedGroups.add(key);
  saveCollapsedGroups();
  renderSessions();
}

function saveCollapsedGroups() {
  try {
    localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify([...collapsedGroups]));
  } catch {
    // Storage blocked or full: the group still toggles, it just isn't remembered.
  }
}

/** The session whose Delete button was clicked once; the next click there deletes it. */
let armedDelete: string | null = null;
let armedAt = 0;
let disarmDelete: ReturnType<typeof setTimeout> | undefined;

function deleteButton(id: string) {
  const armed = armedDelete === id;
  return `<button class="session-action danger" data-action="delete" data-focus="delete:${escXml(id)}" title="Delete this session for good">${armed ? "Confirm" : "Delete"}</button>`;
}

function pinButton(id: string) {
  const pinned = pins().includes(id);
  return `<button class="session-action" data-action="pin" data-focus="pin:${escXml(id)}" title="${pinned ? "Unpin this session" : "Keep this session at the top of the list"}">${pinned ? "Unpin" : "Pin"}</button>`;
}

/** Pin or unpin from a row. The row moves, even in a held list: this is the change the user asked for. */
function togglePin(id: string) {
  const session = state.sessions.find((s) => s.id === id);
  if (!session) return;
  const pinned = !pins().includes(id);
  setPinned(id, pinned);
  heldPins = withPin(heldPins, id, pinned);
  // Open the group the row is going to, so it doesn't vanish, taking keyboard focus with it.
  if (!state.recentSessions && !narrowed() && collapsedGroups.delete(pinned ? PINNED_GROUP : repoKey(session))) saveCollapsedGroups();
  renderSessions();
}

/** Whether a group's "Archive done" takes this session. One pinned in another tab may still be listed there while the order is held. */
const archivesInBulk = (s: MindmapListItem) => isFinished(s) && !pins().includes(s.id);

/** Where a session ran, beside its time. A flat list has no group headings to say the rest. */
function placeHtml(s: MindmapListItem, flat: boolean) {
  const place = [flat ? repoName(s) : undefined, worktreeName(s), flat && s.archivedAt ? "archived" : undefined].filter(Boolean);
  return place.length ? `<span class="session-worktree">· ${escXml(place.join(" · "))}</span>` : "";
}

/** What a row says is waiting on you: the latest blocked step, and how many more there are. */
function needs(s: MindmapListItem): string {
  if (!s.blockedTask) return `${s.blockedTasks} blocked step${s.blockedTasks === 1 ? "" : "s"}`;
  return s.blockedTasks > 1 ? `${s.blockedTask} (+${s.blockedTasks - 1} more)` : s.blockedTask;
}

/** `flat`: no repository heading over the row, so it names its own. `marked`: nor does one say it's pinned. */
function sessionItemHtml(s: MindmapListItem, flat: boolean, overlapLine: string, marked = false) {
  const open = s.id === state.currentId;
  const nowMs = Date.now();
  const live = nowMs - new Date(s.updatedAt).getTime() < LIVE_WINDOW_MS;
  const idle = isIdle(s, nowMs);
  const unseen = !(open && !state.overview) && changedSince(s, seenOf(s.id));
  const actions = s.archivedAt
    ? `<button class="session-action" data-action="restore" data-focus="restore:${escXml(s.id)}" title="Restore this session">Restore</button>${deleteButton(s.id)}`
    : `${pinButton(s.id)}<button class="session-action" data-action="archive" data-focus="archive:${escXml(s.id)}" title="Archive this session">Archive</button>`;
  return `
    <div class="session-item hue-${isFinished(s) ? "grey" : hueOf(s.id)} ${open ? "active" : ""} ${s.archivedAt ? "archived" : ""} ${unseen ? "unseen" : ""}" data-session-id="${escXml(s.id)}" title="${escXml(s.title)}${s.workspacePath ? `\n${escXml(s.workspacePath)}` : ""}">
      ${miniCell(sessionLook(s), s.id)}
      <div class="session-body">
      <div class="session-title">${live ? `<span class="session-live-dot" title="Updated in the last 2 minutes"></span>` : ""}${unseen ? `<span class="unseen-dot" title="Changed since you last looked"></span>` : ""}${marked ? PIN_MARK : ""}<a class="session-title-text" href="${escXml(sessionHash(s.id))}" data-focus="open:${escXml(s.id)}" ${open ? `aria-current="true"` : ""}>${escXml(s.title)}</a></div>
      <div class="session-sub">${escXml(timeAgo(s.updatedAt))}${placeHtml(s, flat)}
        <span class="session-actions">${actions}</span>
      </div>
      ${s.blockedTasks > 0 && !s.archivedAt ? `<div class="session-task blocked" ${s.blockedNote ? `title="${escXml(s.blockedNote)}"` : ""}>Needs you: ${escXml(needs(s))}</div>` : ""}
      ${s.activeTask && !s.archivedAt ? `<div class="session-task ${idle ? "idle" : ""}" ${idle ? `title="Idle: no update for ${escXml(timeAgo(s.updatedAt).replace(" ago", ""))}"` : ""}>Now: ${escXml(s.activeTask)}</div>` : ""}
      ${s.handoff && !s.archivedAt ? `<div class="session-task ${s.handoff.written && s.handoff.settle ? "blocked" : ""}">${escXml(handoffText(s.handoff))}</div>` : ""}
      ${overlapLine}
      <div class="session-progress">
        ${progressBeads({ total: s.totalTasks, done: s.completedTasks, at: s.blockedTasks > 0 ? "hot" : s.activeTask ? "now" : null })}
        <span>${s.totalTasks > 0 ? `${s.completedTasks} of ${s.totalTasks}` : "No steps yet"} · ${escXml(fileCountText(s.loggedFileCount, s.fileCount))}</span>
      </div>
      </div>
    </div>`;
}

/** The sessions listed right now, top to bottom, skipping collapsed groups. */
function listedSessions(): string[] {
  return [...sessionList.querySelectorAll<HTMLElement>(".session-item")].flatMap((el) => el.dataset.sessionId ?? []);
}

/** The session to open once these leave the list: the next one down, else the nearest one up. */
function neighbourOf(ids: readonly string[]): string | undefined {
  const rows = listedSessions();
  const at = rows.indexOf(state.currentId);
  const stays = (id: string) => !ids.includes(id);
  return rows.slice(at + 1).find(stays) ?? rows.slice(0, Math.max(at, 0)).reverse().find(stays);
}

/** Archive or restore sessions, and return the ones that took: some may fail while others go through. */
async function postArchived(ids: readonly string[], archived: boolean): Promise<string[]> {
  const results = await Promise.allSettled(
    ids.map(async (id) => {
      const res = await fetch("/api/archive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mindmapId: id, archived }),
      });
      if (!res.ok) throw new Error(serverJson<{ error?: string }>(await res.text()).error ?? `HTTP ${res.status}`);
      return id;
    }),
  );
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) toast(`Could not ${archived ? "archive" : "restore"} the session: ${errorMessage(failed.reason)}`, { error: true });
  await refreshSessions();
  return results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
}

/** Archive sessions, moving off the open one, and offer to undo it. */
async function archiveSessions(ids: readonly string[]) {
  const open = ids.includes(state.currentId) ? state.currentId : undefined;
  const next = open ? neighbourOf(ids) : undefined;
  const titleOf = (id: string) => state.sessions.find((s) => s.id === id)?.title;
  const title = ids[0] && ids.length === 1 ? `“${titleOf(ids[0])}”` : `${ids.length} sessions`;
  const archived = await postArchived(ids, true);
  if (archived.length === 0) return;
  // From the overview, stay on the board: the session it remembers can change without opening one.
  if (next && open && archived.includes(open) && !state.overview) await selectSession(next);
  toast(`Archived ${archived.length === ids.length ? title : `${archived.length} of ${ids.length} sessions`}`, {
    action: {
      label: "Undo",
      run: async () => {
        const restored = await postArchived(archived, false);
        if (open && restored.includes(open) && !state.overview) await selectSession(open);
      },
    },
  });
}

async function deleteSession(id: string) {
  const next = id === state.currentId ? neighbourOf([id]) : undefined;
  try {
    const res = await fetch(`/api/mindmaps/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) throw new Error(serverJson<{ error?: string }>(await res.text()).error ?? `HTTP ${res.status}`);
    setPinned(id, false);
    if (next && !state.overview) await selectSession(next);
    toast(`Deleted ${id}`);
  } catch (err) {
    toast(`Could not delete the session: ${errorMessage(err)}`, { error: true });
  }
  await refreshSessions();
  if (id === state.currentId && !state.sessions.some((s) => s.id === id)) await leaveDeletedSession();
}

/** Delete on a deliberate second click: there's no undo. */
function clickDelete(id: string) {
  if (armedDelete === id) {
    if (Date.now() - armedAt < DELETE_MIN_CONFIRM_MS) return;
    clearTimeout(disarmDelete);
    armedDelete = null;
    void deleteSession(id);
    return;
  }
  armedDelete = id;
  armedAt = Date.now();
  clearTimeout(disarmDelete);
  disarmDelete = setTimeout(() => {
    armedDelete = null;
    renderSessions();
  }, DELETE_ARMED_MS);
  renderSessions();
}

const sessionView = (): SessionView => ({ query: state.sessionQuery, status: state.sessionStatus, archived: state.showArchived });

/** Whether the filter box or a status is narrowing the list. */
const narrowed = () => state.sessionQuery.trim() !== "" || state.sessionStatus !== "all";

function renderSessionControls(visible: number) {
  const view = sessionView();
  const total = sessionsInView(state.sessions, { ...view, status: "all" }).length;
  byId("sessions-count").textContent = narrowed() ? `Sessions (${visible} of ${total})` : `Sessions (${total})`;

  const archivedCount = state.sessions.filter((s) => s.archivedAt).length;
  archivedToggle.hidden = archivedCount === 0 && !state.showArchived;
  archivedToggle.textContent = `Archived ${archivedCount}`;
  archivedToggle.setAttribute("aria-pressed", String(state.showArchived));
  recentToggle.setAttribute("aria-pressed", String(state.recentSessions));
  statusButtons.forEach((el) => {
    const on = el.dataset.status === state.sessionStatus;
    el.classList.toggle("active", on);
    el.setAttribute("aria-pressed", String(on));
  });
}

/** The order the rows had when someone started aiming at one, kept until they stop. */
let heldOrder: string[] | null = null;
/** The pins that go with it: one made in another tab would move rows too. */
let heldPins: readonly string[] = [];
let pointerOverList = false;

/**
 * Whether someone is aiming at a row, which a re-sort could swap for another under them. A mouse click
 * can leave focus on a row for as long as the session stays open, so only keyboard focus counts.
 */
const aiming = () => pointerOverList || sessionList.querySelector(":focus-visible") !== null;

function holdOrder() {
  if (heldOrder) return;
  heldOrder = state.sessions.map((s) => s.id);
  heldPins = pins();
}

function releaseOrder() {
  if (!heldOrder || aiming()) return;
  heldOrder = null;
  renderSessions();
}

const sessionsListeners: Array<() => void> = [];

/** Run `fn` whenever the session list is redrawn: after every change to `state.sessions`. */
export function onSessionsChange(fn: () => void): void {
  sessionsListeners.push(fn);
}

export function renderSessions(): void {
  drawSessionList();
  sessionsListeners.forEach((fn) => fn());
}

function drawSessionList() {
  const list = sessionList;
  const visible = visibleSessions(heldOrder ? inOrder(state.sessions, heldOrder) : state.sessions, sessionView());
  renderSessionControls(visible.length);

  const unreadable = byId("sessions-unreadable");
  unreadable.hidden = state.unreadableSessions.length === 0;
  setHtml(
    unreadable,
    `
    <div class="sessions-unreadable-head">⚠ Can't read ${state.unreadableSessions.length} session${state.unreadableSessions.length === 1 ? "" : "s"}</div>
    ${state.unreadableSessions.map((s) => `<div class="sessions-unreadable-item" data-session-id="${escXml(s.id)}"><code>${escXml(s.id)}</code> ${escXml(s.error)} ${DELETABLE_ID.test(s.id) ? deleteButton(s.id) : ""}</div>`).join("")}`,
  );

  if (visible.length === 0) {
    const empty = state.sessions.length === 0 ? "No sessions yet." : state.showArchived && !state.sessionQuery.trim() ? "Nothing archived here." : "No matching sessions.";
    list.innerHTML = `<div style="color:var(--muted);font-size:12px;padding:8px;">${empty}</div>`;
    return;
  }

  const overlapLine = overlapLines(state.sessions, Date.now());

  // Filter results are for picking one session, so groups would only hide the most recent ones, and
  // pins don't reorder them.
  const placed = heldOrder ? heldPins : pins();
  if (state.recentSessions || narrowed()) {
    const rows = narrowed() ? visible : pinnedFirst(visible, placed);
    setHtml(list, rows.map((s) => sessionItemHtml(s, true, overlapLine(s.id), !s.archivedAt && pins().includes(s.id))).join(""));
    return;
  }

  setHtml(
    list,
    groupWithPinned(visible, placed)
      .map((g) => {
        // The archive starts collapsed, but it's all that's listed once someone asks for it.
        const collapsed = !state.showArchived && collapsedGroups.has(g.key);
        // Pinned sessions are ones to keep an eye on, so no button archives them in bulk.
        const finished = g.key === ARCHIVED_GROUP || g.key === PINNED_GROUP ? 0 : g.items.filter(archivesInBulk).length;
        return `
        <div class="session-group">
          <div class="session-group-row">
            <button class="session-group-head" data-group="${escXml(g.key)}" data-focus="group:${escXml(g.key)}" title="${escXml(g.hint)}" aria-expanded="${!collapsed}">
              <span class="session-group-chevron">${collapsed ? "▸" : "▾"}</span>
              <span class="session-group-name">${escXml(g.name)}</span>
              <span class="session-group-count">${g.items.length}</span>
            </button>
            ${finished ? `<button class="session-group-action" data-archive-finished="${escXml(g.key)}" data-focus="finished:${escXml(g.key)}" title="Archive the finished sessions in this group">Archive ${finished} done</button>` : ""}
          </div>
          ${collapsed ? "" : g.items.map((s) => sessionItemHtml(s, g.key === PINNED_GROUP, overlapLine(s.id))).join("")}
        </div>`;
      })
      .join(""),
  );
}

// Delegated, because the list is redrawn on every update.
function onSessionClick(e: MouseEvent) {
  if (!(e.target instanceof Element)) return;
  const action = e.target.closest<HTMLElement>(".session-action");
  const id = e.target.closest<HTMLElement>("[data-session-id]")?.dataset.sessionId;
  if (action && id) {
    e.stopPropagation();
    if (action.dataset.action === "archive") void archiveSessions([id]);
    else if (action.dataset.action === "restore") void postArchived([id], false);
    else if (action.dataset.action === "pin") {
      togglePin(id);
      // By keyboard, follow the row. Under a pointer the list stays where it is.
      if (e.detail === 0) document.activeElement?.closest(".session-item")?.scrollIntoView({ block: "nearest" });
    }
    else clickDelete(id);
    return;
  }
  const finished = e.target.closest<HTMLElement>("[data-archive-finished]")?.dataset.archiveFinished;
  if (finished !== undefined) {
    const group = groupWithPinned(visibleSessions(state.sessions, sessionView()), heldOrder ? heldPins : pins()).find((g) => g.key === finished);
    if (group) void archiveSessions(group.items.filter(archivesInBulk).map((s) => s.id));
    return;
  }
  const head = e.target.closest<HTMLElement>(".session-group-head");
  if (head) {
    toggleGroup(head.dataset.group ?? "");
  } else if (e.target.closest(".session-item")) {
    // Opening a title in a new tab or window is the browser's job.
    if (e.target.closest("a") && (e.metaKey || e.ctrlKey || e.shiftKey)) return;
    e.preventDefault();
    void selectSession(id);
  }
}

byId("sessions").addEventListener("click", onSessionClick);

sessionList.addEventListener("pointerenter", () => {
  pointerOverList = true;
  holdOrder();
});

sessionList.addEventListener("pointerleave", () => {
  pointerOverList = false;
  releaseOrder();
});

sessionList.addEventListener("focusin", () => {
  if (aiming()) holdOrder();
});

// Not straight away: Tab moves focus from row to row, and a redraw takes it away and gives it back.
sessionList.addEventListener("focusout", () => setTimeout(releaseOrder));

archivedToggle.addEventListener("click", () => {
  state.showArchived = !state.showArchived;
  renderSessions();
});

recentToggle.addEventListener("click", () => {
  state.recentSessions = !state.recentSessions;
  remember(RECENT_KEY, state.recentSessions);
  renderSessions();
});

statusButtons.forEach((el) => {
  el.addEventListener("click", () => {
    state.sessionStatus = STATUS_FILTERS.find((f) => f === el.dataset.status) ?? "all";
    renderSessions();
  });
});

/** Switch to a session, leaving the URL as it is. */
async function showSession(id: string) {
  if (id !== state.currentId) leaveSession();
  // The map was hidden behind the overview, so its camera has nothing to go on.
  if (state.overview) requestFreshView();
  state.overview = false;
  state.currentId = id;
  opening = true;
  state.localFile = null;
  resetSelection();
  closeDrawer();
  renderSessions();
  document.querySelector(".session-item.active")?.scrollIntoView({ block: "nearest" });
  await fetchMindmapById(id);
}

/**
 * Open a session. Switching adds a history entry, so Back returns to the session you left. With
 * `replace`, for a session nobody picked, it doesn't, so Back leaves the viewer instead of landing
 * on a URL with no session in it.
 */
export async function selectSession(id: string | undefined, { replace = false } = {}): Promise<void> {
  if (!id || (id === state.currentId && !state.overview)) return;
  if (replace) history.replaceState(null, "", sessionHash(id));
  else history.pushState(null, "", sessionHash(id));
  await showSession(id);
}

/**
 * Switch to the session the URL names (Back, Forward or a pasted link). If there is no such
 * session, put back the URL of the open one. A session this page hasn't heard of yet may be new, or
 * the list may still be loading, so the server decides.
 */
async function followUrl() {
  if (isOverviewHash(location.hash)) return setOverview(true);
  const id = sessionIdFromHash(location.hash);
  if (id === state.currentId) {
    // The page opened on the overview, so no session was open behind it: open one rather than nothing.
    if (!id && state.overview && !state.localFile) return closeOverview({ replace: true });
    return setOverview(false);
  }
  const known = () => state.sessions.some((s) => s.id === id);
  if (id && !known()) await refreshSessions();
  if (known()) await showSession(id);
  else history.replaceState(null, "", state.overview ? OVERVIEW_HASH : sessionHash(state.currentId));
}

/** Show or hide the overview board, leaving the URL as it is. */
function setOverview(on: boolean) {
  if (state.overview === on) return;
  if (!on) requestFreshView(); // the map was hidden, so its camera has nothing to go on
  else leaveSession();
  state.overview = on;
  closeDrawer();
  renderSessions();
  render();
}

/** Show the overview board of every session. Back returns to the session that was open. */
export function openOverview(): void {
  if (state.overview) return;
  history.pushState(null, "", OVERVIEW_HASH);
  setOverview(true);
}

/** Back to the session that was open before the overview, or the most recent one if none was. */
export async function closeOverview({ replace = false } = {}): Promise<void> {
  if (!state.overview) return;
  const id = state.currentId || (state.sessions.find((s) => !s.archivedAt) ?? state.sessions[0])?.id;
  if (id) return selectSession(id, { replace });
  history.replaceState(null, "", sessionHash(""));
  setOverview(false);
}

// Back and Forward fire both; a pasted link fires hashchange.
window.addEventListener("popstate", followUrl);
window.addEventListener("hashchange", followUrl);

/** How many full lists are on their way, and the live events since: each list may predate them. */
let listsLoading = 0;
const eventsSinceList: SessionEvent[] = [];

export async function refreshSessions(): Promise<void> {
  listsLoading++;
  try {
    const res = await fetch("/api/mindmaps", { cache: "no-store" });
    if (!res.ok) return;
    const list = serverJson<MindmapList>(await res.text());
    state.sessions = list.mindmaps;
    state.unreadableSessions = list.unreadable;
    eventsSinceList.forEach(applyEvent);
    renderSessions();
  } catch {
    // Viewer opened without the API server; sessions list stays empty
  } finally {
    listsLoading--;
    if (listsLoading === 0) eventsSinceList.length = 0;
  }
}

/** Catch up when events may have been missed: the list, and the open session, which may be gone by now. */
export async function reloadSessions(): Promise<void> {
  await refreshSessions();
  if (!state.currentId) return;
  if (state.sessions.some((s) => s.id === state.currentId)) await fetchMindmapById(state.currentId);
  else await leaveDeletedSession();
}

/** The open session is gone: open another, or show that nothing is open. */
export async function leaveDeletedSession(): Promise<void> {
  state.currentId = "";
  state.currentDoc = null;
  render();
  if (state.overview) return; // the board is on screen: there's no need to open another session
  const first = state.sessions.find((s) => !s.archivedAt) ?? state.sessions[0];
  if (first) await selectSession(first.id, { replace: true });
  else history.replaceState(null, "", sessionHash(""));
}

/**
 * View a mindmap file from disk. It isn't one of the server's sessions, so nothing about it goes to
 * the server: the URL names no session, and Sync Git has nothing to act on.
 */
export function openLocalFile(doc: MindmapDocument, fileName: string): void {
  requestFreshView();
  leaveSession();
  state.overview = false;
  state.localFile = fileName;
  state.currentDoc = doc;
  state.handoff = isDone(doc);
  state.currentId = "";
  state.collapsed = new Set();
  resetSelection();
  history.replaceState(null, "", location.pathname);
  renderSessions();
  render();
}

function applyEvent(event: SessionEvent) {
  state.sessions = state.sessions.filter((s) => s.id !== event.id);
  state.unreadableSessions = state.unreadableSessions.filter((s) => s.id !== event.id);
  if (event.type === "mindmap_updated") {
    state.sessions.push(event.item);
    state.sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } else if (event.type === "mindmap_unreadable") {
    state.unreadableSessions.push({ id: event.id, error: event.error });
    state.unreadableSessions.sort((a, b) => a.id.localeCompare(b.id));
  }
}

/** Apply a live event to the session list; the list stays newest first, like the server sends it. */
export function applyToSessions(event: SessionEvent): void {
  if (listsLoading > 0) eventsSinceList.push(event);
  if (event.type === "mindmap_deleted") setPinned(event.id, false);
  applyEvent(event);
  renderSessions();
}

export async function init(): Promise<void> {
  await refreshSessions();
  if (state.overview) {
    render();
  } else if (state.currentId && state.sessions.some((s) => s.id === state.currentId)) {
    await fetchMindmapById(state.currentId);
  } else {
    state.currentId = "";
    // Prefer a session that isn't archived: the Archived group starts collapsed.
    const first = state.sessions.find((s) => !s.archivedAt) ?? state.sessions[0];
    if (first) await selectSession(first.id, { replace: true });
  }
}

const sessionSearch = byId("session-search", HTMLInputElement);
sessionSearch.addEventListener("input", () => {
  state.sessionQuery = sessionSearch.value;
  renderSessions();
});

document.addEventListener("keydown", (e) => {
  if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  // Unlike the letter shortcuts this one works while typing (in the session search, say), but not behind a dialog,
  // nor in a box of several lines, where ⌥↑ and ⌥↓ move the caret.
  if (document.querySelector("dialog[open]") || e.target instanceof HTMLTextAreaElement) return;
  // Follow the list as shown: grouped, and skipping collapsed groups.
  const visible = [...document.querySelectorAll<HTMLElement>("#session-list .session-item")].map((el) => el.dataset.sessionId);
  if (visible.length === 0) return;
  e.preventDefault();
  const idx = visible.indexOf(state.currentId);
  const next = e.key === "ArrowDown" ? Math.min(visible.length - 1, idx + 1) : Math.max(0, idx - 1);
  selectSession(visible[next]);
});

onPinsElsewhere(renderSessions);

setInterval(renderSessions, 30000); // keep "x m ago" and live dots fresh
