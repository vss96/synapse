/** The overview board: every session's agent at a glance, in lanes by what it needs from you. */

import type { MindmapListItem } from "../src/model/schema.js";
import { LANES, LANE_LABELS, sessionsByLane } from "./agent-lanes.js";
import { fileCountText } from "./display.js";
import { byId, escXml, setHtml } from "./dom.js";
import { repoName, worktreeName } from "./session-groups.js";
import { sessionHash } from "./session-link.js";
import { LIVE_WINDOW_MS, closeOverview, onSessionsChange, openOverview, selectSession } from "./sessions.js";
import { changedSince } from "./seen.js";
import { seenOf } from "./seen-store.js";
import { state } from "./state.js";
import { timeAgo } from "./time.js";

const board = byId("overview");
const overviewBtn = byId("overview-btn");

function cardHtml(s: MindmapListItem, nowMs: number) {
  const pct = s.totalTasks > 0 ? Math.round((s.completedTasks / s.totalTasks) * 100) : 0;
  const live = nowMs - new Date(s.updatedAt).getTime() < LIVE_WINDOW_MS;
  const place = [repoName(s), worktreeName(s)].filter(Boolean).join(" · ");
  const unseen = changedSince(s, seenOf(s.id));
  const blocked = s.blockedTask
    ? `<div class="agent-task tone-blocked">✖ ${escXml(s.blockedTask)}</div>${s.blockedNote ? `<div class="agent-note">${escXml(s.blockedNote)}</div>` : ""}`
    : "";
  const active = s.activeTask ? `<div class="agent-task tone-in_progress">◐ ${escXml(s.activeTask)}</div>` : "";
  return `
    <a class="agent-card ${unseen ? "unseen" : ""}" href="${escXml(sessionHash(s.id))}" data-session-id="${escXml(s.id)}" data-focus="card:${escXml(s.id)}" title="Open ${escXml(s.title)}">
      <div class="agent-title">${unseen ? `<span class="unseen-dot" title="Changed since you last looked"></span>` : ""}${live ? `<span class="session-live-dot" title="Updated in the last 2 minutes"></span>` : ""}<span>${escXml(s.title)}</span></div>
      <div class="agent-meta">${escXml([place, timeAgo(s.updatedAt, nowMs)].filter(Boolean).join(" · "))}</div>
      ${blocked}${active}
      <div class="session-progress">
        <div class="progress-bar-wrap"><div class="progress-bar-fill" style="width:${pct}%"></div></div>
        <span>${s.completedTasks}/${s.totalTasks} tasks · ${escXml(fileCountText(s.loggedFileCount, s.fileCount))}</span>
      </div>
      ${s.lastActivity ? `<div class="agent-last" title="Latest activity">↳ ${escXml(s.lastActivity)}</div>` : ""}
    </a>`;
}

export function renderOverview(): void {
  overviewBtn.setAttribute("aria-pressed", String(state.overview));
  if (!state.overview) return;
  const nowMs = Date.now();
  const lanes = sessionsByLane(state.sessions, nowMs);
  const total = LANES.reduce((n, lane) => n + lanes[lane].length, 0);
  if (total === 0) {
    setHtml(board, `<div class="overview-empty">No sessions yet. When an agent calls <code>create_mindmap</code>, it shows up here.</div>`);
    return;
  }
  setHtml(
    board,
    `<div class="overview-lanes">${LANES.map(
      (lane) => `
      <section class="overview-lane lane-${lane}" aria-label="${escXml(LANE_LABELS[lane].title)}">
        <h2 title="${escXml(LANE_LABELS[lane].hint)}">${escXml(LANE_LABELS[lane].title)} <span class="overview-count">${lanes[lane].length}</span></h2>
        ${lanes[lane].length ? lanes[lane].map((s) => cardHtml(s, nowMs)).join("") : `<div class="overview-none">None</div>`}
      </section>`,
    ).join("")}</div>`,
  );
}

onSessionsChange(renderOverview);

board.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const card = e.target.closest<HTMLElement>(".agent-card");
  // Opening a card in a new tab or window is the browser's job.
  if (!card || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  void selectSession(card.dataset.sessionId);
});

const toggleOverview = () => (state.overview ? void closeOverview() : openOverview());
overviewBtn.addEventListener("click", toggleOverview);

document.addEventListener("keydown", (e) => {
  const t = e.target;
  const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);
  if (e.key === "o" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) toggleOverview();
});
