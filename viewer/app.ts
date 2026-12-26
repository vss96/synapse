/** Boots the viewer: composes `render()`, wires up the header and toolbar, and follows live events. */

import { loseQuestions, resetQuestions, setQuestions } from "./answer.js";
import { isTask, CHANGE_KINDS as KIND_ORDER } from "../src/model/kinds.js";
import { aggregateFiles } from "../src/model/file-stats.js";
import type { MindmapDocument } from "../src/model/schema.js";
import { setViewMode, showNode } from "./canvas.js";
import { saveCollapsed } from "./collapse.js";
import "./command-menu.js";
import { CHANGE_KINDS, fileCountText, toneClass } from "./display.js";
import { byId, errorMessage, serverJson, setHtml, shortcutBlocked } from "./dom.js";
import { updateMapSearchCount } from "./find.js";
import { VIEW_MODES, finishedBranches } from "./layout.js";
import { hueOf } from "./hue.js";
import { progressBeads } from "./mini-cell.js";
import { readMindmapDocument } from "./local-file.js";
import { attentionChange, tabTitle } from "./agent-lanes.js";
import { openFolded, quietBranches } from "./neuron-render.js";
import { notify } from "./notify.js";
import { overlapNotesStale } from "./overlap-view.js";
import { renderHandoff } from "./handoff.js";
import { renderOverview } from "./overview.js";
import { applyToSessions, fetchMindmapById, init, leaveDeletedSession, leaveSession, loadMindmap, onSessionsChange, openLocalFile, reloadSessions, renderSessions, selectSession, type ViewerEvent } from "./sessions.js";
import "./shortcuts.js";
import { renderSidebar, updateTabUI } from "./sidebar.js";
import { handoffShown, onRender, render, state, unseenCards } from "./state.js";
import { markAllSeen, onSeenElsewhere } from "./seen-store.js";
import { onViewedElsewhere } from "./viewed-store.js";
import { openSidebar } from "./panels.js";
import { renderMap } from "./svg-render.js";
import { renderTimeline } from "./timeline-bar.js";
import { toast } from "./toast.js";

interface SyncGitResponse {
  synced?: number;
  mindmap?: MindmapDocument;
  error?: string;
}

const APP_TITLE = document.title;

/** The browser tab names the open session (or the overview), and counts the sessions that need you. */
function updateTabTitle() {
  const doc = state.currentDoc;
  const base = state.overview ? `Overview – Synapse` : doc ? `${doc.title} – Synapse` : APP_TITLE;
  document.title = tabTitle(base, state.sessions);
}

/** Names the open session over the side panel, in its color, and on the browser tab. */
function updateSessionName(doc: MindmapDocument | null) {
  const name = byId("session-name");
  const text = doc?.title ?? "";
  name.textContent = text;
  name.title = text;
  byId("sidebar").className = doc ? `hue-${hueOf(doc.id)}` : "";
  updateTabTitle();
  const badge = byId("local-badge");
  badge.hidden = !state.localFile || state.overview;
  badge.title = state.localFile ? `${state.localFile}, opened from disk. It isn't live and isn't in the session list.` : "";
}

function updateProgress(doc: MindmapDocument | null) {
  const wrap = byId("progress-summary");
  const txt = byId("progress-text");
  const filesTabBtn = byId("tab-files-btn");

  // The overview is about every session, so one session's progress would mislead there.
  if (!doc || state.overview) {
    wrap.hidden = true;
    filesTabBtn.textContent = "Changes (0)";
    return;
  }

  const tasks = Object.values(doc.nodes).filter(isTask);
  const completed = tasks.filter((n) => n.status === "completed");
  const files = [...aggregateFiles(Object.values(doc.nodes)).values()];
  const logged = files.filter((f) => !f.autoDetected).length;
  const changed = files.filter((f) => f.touch.action !== "read");
  const changedAuto = changed.filter((f) => f.autoDetected).length;
  wrap.hidden = false;
  const at = tasks.some((n) => n.status === "blocked") ? "hot" : tasks.some((n) => n.status === "in_progress") ? "now" : null;
  setHtml(byId("progress-beads"), progressBeads({ total: tasks.length, done: completed.length, at }));
  txt.textContent = `${tasks.length ? `${completed.length} of ${tasks.length} steps` : "No steps yet"} · ${fileCountText(logged, files.length)}`;
  filesTabBtn.textContent = `Changes (${changed.length - changedAuto}${changedAuto ? ` +${changedAuto}` : ""})`;
  filesTabBtn.title = `${changed.length - changedAuto} logged by an agent, ${changedAuto} auto-detected`;
}

const syncGitBtn = byId("sync-git-btn", HTMLButtonElement);
const legend = byId("legend");
const foldBtn = byId("fold-btn");

function updateFoldButton(doc: MindmapDocument | null) {
  const anyFolded = state.collapsed.size > 0;
  foldBtn.textContent = anyFolded ? "Unfold" : "Fold done";
  foldBtn.title = anyFolded ? "Unfold every branch" : "Fold the branches whose tasks are all completed";
  foldBtn.toggleAttribute("disabled", !doc || (!anyFolded && finishedBranches(doc).length === 0));
}

const catchUpBtn = byId("catch-up-btn");
const markSeenBtn = byId("mark-seen-btn");

/** The catch-up buttons show only while something changed since you last looked. */
function updateCatchUp() {
  const count = unseenCards().length;
  catchUpBtn.hidden = count === 0;
  markSeenBtn.hidden = count === 0;
  catchUpBtn.textContent = `Catch up ${count}`;
  catchUpBtn.setAttribute("aria-label", `Go to the next of ${count} card${count === 1 ? "" : "s"} that changed since you last looked`);
}

/** Go to the card that changed longest ago of those you haven't seen, and show it in the Inspector. */
function catchUp() {
  const next = unseenCards()[0];
  if (!next) return;
  state.activeTab = "inspector";
  updateTabUI();
  openSidebar();
  showNode(next.id);
}

catchUpBtn.onclick = catchUp;
markSeenBtn.onclick = () => {
  if (!state.currentDoc || !state.currentId) return;
  markAllSeen(state.currentDoc);
  render();
};

document.addEventListener("keydown", (e) => {
  if (e.key === "n" && !shortcutBlocked(e) && !e.metaKey && !e.ctrlKey && !e.altKey && !state.overview) catchUp();
});

// What you had on screen counts as seen once you leave, by closing or reloading the tab too.
window.addEventListener("pagehide", leaveSession);

// Catching up in another tab (one opened from the overview, say) clears the dots in this one too.
onSeenElsewhere(() => {
  renderSessions();
  render();
});
onViewedElsewhere(render);

// Keep the cards' "5m ago" current while nothing else redraws them.
setInterval(() => {
  if (state.currentDoc && !state.overview && document.visibilityState === "visible") render();
}, 60_000);

foldBtn.onclick = () => {
  const doc = state.currentDoc;
  if (!doc) return;
  // The neuron map mustn't fold a quiet branch by itself right after you unfold it.
  state.collapsed.forEach(openFolded);
  if (state.collapsed.size > 0) quietBranches().forEach(openFolded);
  state.collapsed = new Set(state.collapsed.size > 0 ? [] : finishedBranches(doc));
  saveCollapsed();
  render();
};

onRender(() => {
  const doc = state.currentDoc;
  document.body.classList.toggle("no-session", !doc);
  document.body.classList.toggle("overview-open", state.overview);
  document.body.classList.toggle("handoff-open", handoffShown());
  renderOverview();
  renderHandoff();
  syncGitBtn.disabled = !state.currentId;
  legend.dataset.view = state.viewMode;
  updateSessionName(doc);
  updateProgress(doc);
  renderTimeline();
  renderSidebar(doc);
  renderMap(doc);
  updateFoldButton(doc); // after the map: drawing it can unfold a branch for the agent's new task
  updateCatchUp();
  updateMapSearchCount(doc);
});

document.querySelectorAll<HTMLElement>("#view-switcher button").forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = VIEW_MODES.find((m) => m === btn.dataset.mode);
    if (mode) setViewMode(mode);
  });
});

byId("legend-kinds").innerHTML = KIND_ORDER.map(
  (k) => `<span class="kind-tally ${toneClass(k)}" title="${CHANGE_KINDS[k].label}">${CHANGE_KINDS[k].glyph} ${k}</span>`,
).join("");

onSessionsChange(updateTabTitle);

// Another session's update changes the notes on the open session's files.
onSessionsChange(() => {
  if (state.activeTab === "files" && overlapNotesStale()) renderSidebar(state.currentDoc);
});

byId("refresh-btn").onclick = reloadSessions;

/** Tell someone about a session they aren't looking at that just got blocked or finished. */
function announce(event: Extract<ViewerEvent, { type: "mindmap_updated" }>) {
  const before = state.sessions.find((s) => s.id === event.id);
  const change = attentionChange(before, event.item);
  if (!change) return;
  const open = () => void selectSession(event.id);
  // A tab in the background can't show the open session either, so the desktop hears about every one.
  const what = change.kind === "blocked" ? `Blocked${change.task ? `: ${change.task}` : ""}` : "Finished every task";
  if (notify(event.item.title, what, `synapse:${event.id}`, open)) return;
  if (event.id === state.currentId && !state.overview) return;
  const title = `“${event.item.title}”`;
  const message = change.kind === "blocked" ? `${title} is blocked${change.task ? `: ${change.task}` : ""}` : `${title} finished every task`;
  toast(message, { error: change.kind === "blocked", action: { label: "Open", run: open } });
}

syncGitBtn.onclick = async () => {
  syncGitBtn.disabled = true;
  try {
    const res = await fetch("/api/sync-git", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mindmapId: state.currentId }),
    });
    const data = serverJson<SyncGitResponse>(await res.text());
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    if (data.mindmap?.id === state.currentId) loadMindmap(data.mindmap); // unless another session was opened meanwhile
    const synced = data.synced ?? 0;
    toast(synced > 0 ? `Synced ${synced} changed file${synced === 1 ? "" : "s"} from git` : "Working tree clean (0 uncommitted changes)");
  } catch (err) {
    toast(`Git sync failed: ${errorMessage(err)}`, { error: true });
  }
  syncGitBtn.disabled = !state.currentId;
};

// File upload
const fileUpload = byId("file-upload", HTMLInputElement);
byId("upload-btn").onclick = () => {
  fileUpload.click();
};
fileUpload.onchange = async () => {
  const file = fileUpload.files?.[0];
  if (!file) return;
  try {
    const parsed: unknown = JSON.parse(await file.text());
    const doc = readMindmapDocument(parsed);
    if (doc) openLocalFile(doc, file.name);
    else toast(`${file.name} isn't a Synapse mindmap`, { error: true });
  } catch (err) {
    toast(`Invalid JSON: ${errorMessage(err)}`, { error: true });
  }
  fileUpload.value = "";
};

// ── Live Server-Sent Events (SSE) Connection ────────────────────
function connectSSE() {
  const indicator = byId("live-indicator");
  const liveText = byId("live-text");
  const es = new EventSource("/events");

  es.onopen = () => {
    indicator.classList.remove("offline");
    liveText.textContent = "";
  };

  // The first "connected" is covered by init(); a later one means events may have been missed.
  let reconnecting = false;

  es.onmessage = async (event) => {
    try {
      const payload = serverJson<ViewerEvent>(event.data);
      if (payload.type === "connected") {
        resetQuestions();
        if (reconnecting) await reloadSessions();
        reconnecting = true;
        return;
      }
      if (payload.type === "questions") {
        setQuestions(payload.id, payload.questions);
        if (payload.id === state.currentDoc?.id) render();
        else renderOverview(); // its answer boxes
        return;
      }
      if (payload.type === "mindmap_updated") announce(payload);
      applyToSessions(payload);
      if (payload.type === "mindmap_deleted" && payload.id === state.currentId) await leaveDeletedSession();
      // Only reload the canvas for the session being viewed; a file that can't be read isn't opened.
      if (payload.type !== "mindmap_updated") return;
      if (!state.currentId && !state.localFile && !state.overview) await selectSession(payload.id, { replace: true });
      else if (payload.id === state.currentId) await fetchMindmapById(state.currentId);
    } catch {
      // ignore malformed event
    }
  };

  es.onerror = () => {
    indicator.classList.add("offline");
    liveText.textContent = "Reconnecting…";
    loseQuestions();
    render();
  };
}

init();
connectSSE();
