/** The overview board: every session's agent at a glance, in lanes by what it needs from you. */

import type { MindmapListItem } from "../src/model/schema.js";
import { ALL_SESSIONS, LANES, LANE_LABELS, filterOverview, isStalled, parseOverviewFilter, repoKey, sessionsByLane, type OverviewFilter } from "./agent-lanes.js";
import { fileCountText } from "./display.js";
import { byId, escXml, setHtml, shortcutBlocked } from "./dom.js";
import { overlapLines } from "./overlap-view.js";
import { renderPeek } from "./peek.js";
import { pins } from "./pin-store.js";
import { PIN_MARK, pinnedFirst } from "./pins.js";
import { groupSessions, repoName, worktreeName } from "./session-groups.js";
import { sessionHash } from "./session-link.js";
import { LIVE_WINDOW_MS, closeOverview, onSessionsChange, openOverview, selectSession } from "./sessions.js";
import { changedSince } from "./seen.js";
import { seenOf } from "./seen-store.js";
import { state } from "./state.js";
import { timeAgo } from "./time.js";
import { duration } from "./timeline.js";

const board = byId("overview");
const overviewBtn = byId("overview-btn");

const FILTER_KEY = "synapse.overviewFilter";

function storedFilter(): OverviewFilter {
  try {
    return parseOverviewFilter(JSON.parse(localStorage.getItem(FILTER_KEY) ?? "null"));
  } catch {
    return ALL_SESSIONS; // storage blocked or a damaged record
  }
}

let filter = storedFilter();

function setFilter(next: OverviewFilter) {
  filter = next;
  try {
    localStorage.setItem(FILTER_KEY, JSON.stringify(filter));
  } catch {
    // Storage blocked or full: the filter lasts until the page is closed.
  }
  renderOverview();
}

/** Above the lanes: which repository, and whether to show only the sessions that need you. */
function filtersHtml(shown: number, total: number) {
  const repos = groupSessions(state.sessions).filter((g) => g.items.every((s) => !s.archivedAt));
  const options = [`<option value="" ${filter.repo === null ? "selected" : ""}>All repositories (${total})</option>`]
    .concat(repos.map((g) => `<option value="repo:${escXml(g.key)}" title="${escXml(g.hint)}" ${filter.repo === g.key ? "selected" : ""}>${escXml(g.name)} (${g.items.length})</option>`))
    .join("");
  const filtered = filter.repo !== null || filter.needsMe;
  const needing = filterOverview(state.sessions.filter((s) => !s.archivedAt), { repo: filter.repo, needsMe: true }, seenOf).length;
  return `
    <div class="overview-filters" role="group" aria-label="Filter the board">
      <label class="overview-repo">Repository <select data-overview-repo data-focus="overview-repo">${options}</select></label>
      <button class="secondary overview-needs-me" data-overview-needs-me data-focus="overview-needs-me" aria-pressed="${filter.needsMe}" title="Only blocked sessions, and finished ones you haven't looked at since">Blocked or unseen (${needing})</button>
      ${filtered ? `<span class="overview-shown">${shown} of ${total} sessions</span>` : ""}
    </div>`;
}

function cardHtml(s: MindmapListItem, nowMs: number, overlapLine: string) {
  const pct = s.totalTasks > 0 ? Math.round((s.completedTasks / s.totalTasks) * 100) : 0;
  const live = nowMs - new Date(s.updatedAt).getTime() < LIVE_WINDOW_MS;
  const place = [repoName(s), worktreeName(s)].filter(Boolean).join(" · ");
  const unseen = changedSince(s, seenOf(s.id));
  const blocked = s.blockedTask
    ? `<div class="agent-task tone-blocked">✖ ${escXml(s.blockedTask)}${s.blockedTasks > 1 ? ` <span class="agent-more">+${s.blockedTasks - 1} more</span>` : ""}</div>${s.blockedNote ? `<div class="agent-note">${escXml(s.blockedNote)}</div>` : ""}`
    : "";
  const active = s.activeTask ? `<div class="agent-task tone-in_progress">◐ ${escXml(s.activeTask)}</div>` : "";
  const stalled = isStalled(s, nowMs)
    ? `<div class="agent-stalled" title="Nothing has been logged and no file change picked up for this long. The agent may be on a long step, or it may have stopped.">⏸ Quiet for ${duration(nowMs - Date.parse(s.updatedAt))}</div>`
    : "";
  // The peek button sits beside the link, not inside it: a link can't hold a button.
  return `
    <div class="agent-card-wrap">
    <a class="agent-card ${unseen ? "unseen" : ""}" href="${escXml(sessionHash(s.id))}" data-session-id="${escXml(s.id)}" data-focus="card:${escXml(s.id)}" title="Open ${escXml(s.title)}">
      <div class="agent-title">${unseen ? `<span class="unseen-dot" title="Changed since you last looked"></span>` : ""}${live ? `<span class="session-live-dot" title="Updated in the last 2 minutes"></span>` : ""}${pins().includes(s.id) ? PIN_MARK : ""}<span>${escXml(s.title)}</span></div>
      <div class="agent-meta">${escXml([place, timeAgo(s.updatedAt, nowMs)].filter(Boolean).join(" · "))}</div>
      ${blocked}${active}${stalled}${overlapLine}
      <div class="session-progress">
        <div class="progress-bar-wrap"><div class="progress-bar-fill" style="width:${pct}%"></div></div>
        <span>${s.completedTasks}/${s.totalTasks} tasks · ${escXml(fileCountText(s.loggedFileCount, s.fileCount))}</span>
      </div>
      ${s.lastActivity ? `<div class="agent-last" title="Latest activity">↳ ${escXml(s.lastActivity)}</div>` : ""}
    </a>
    <button class="peek-btn" type="button" data-peek="${escXml(s.id)}" data-focus="peek:${escXml(s.id)}" aria-controls="peek" aria-expanded="false" aria-label="${escXml(`Peek at “${s.title}”`)}" title="Peek without opening ( Space )">◨</button>
    </div>`;
}

export function renderOverview(): void {
  drawBoard();
  renderPeek(); // after the board: it marks the card it's about, and closes with the overview
}

function drawBoard(): void {
  overviewBtn.setAttribute("aria-pressed", String(state.overview));
  if (!state.overview) return;
  const nowMs = Date.now();
  const active = state.sessions.filter((s) => !s.archivedAt);
  if (active.length === 0) {
    setHtml(board, `<div class="overview-empty">No sessions yet. When an agent calls <code>create_mindmap</code>, it shows up here.</div>`);
    return;
  }
  // A repository with no sessions left shows everything rather than an empty board.
  if (filter.repo !== null && !active.some((s) => repoKey(s) === filter.repo)) filter = { ...filter, repo: null };
  const shown = filterOverview(active, filter, seenOf);
  const lanes = sessionsByLane(pinnedFirst(shown, pins()), nowMs);
  if (shown.length === 0) {
    setHtml(
      board,
      `${filtersHtml(0, active.length)}<div class="overview-empty">${filter.needsMe ? "Nothing needs you right now." : "No sessions match."} <button class="link-button" data-overview-all data-focus="overview-all">Show every session</button></div>`,
    );
    return;
  }
  // Over every session, not just those shown: the filter mustn't hide who else changed a file.
  const overlapLine = overlapLines(state.sessions, nowMs);
  setHtml(
    board,
    `${filtersHtml(shown.length, active.length)}<div class="overview-lanes">${LANES.map(
      (lane) => `
      <section class="overview-lane lane-${lane}" aria-label="${escXml(LANE_LABELS[lane].title)}">
        <h2 title="${escXml(LANE_LABELS[lane].hint)}">${escXml(LANE_LABELS[lane].title)} <span class="overview-count">${lanes[lane].length}</span></h2>
        ${lanes[lane].length ? lanes[lane].map((s) => cardHtml(s, nowMs, overlapLine(s.id))).join("") : `<div class="overview-none">None</div>`}
      </section>`,
    ).join("")}</div>`,
  );
}

onSessionsChange(renderOverview);

board.addEventListener("change", (e) => {
  if (!(e.target instanceof HTMLSelectElement) || e.target.dataset.overviewRepo === undefined) return;
  const { value } = e.target;
  setFilter({ ...filter, repo: value.startsWith("repo:") ? value.slice("repo:".length) : null });
});

board.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest("[data-overview-needs-me]")) return setFilter({ ...filter, needsMe: !filter.needsMe });
  if (e.target.closest("[data-overview-all]")) return setFilter(ALL_SESSIONS);
  const card = e.target.closest<HTMLElement>(".agent-card");
  // Opening a card in a new tab or window is the browser's job.
  if (!card || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  void selectSession(card.dataset.sessionId);
});

const toggleOverview = () => (state.overview ? void closeOverview() : openOverview());
overviewBtn.addEventListener("click", toggleOverview);

document.addEventListener("keydown", (e) => {
  if (e.key === "o" && !shortcutBlocked(e) && !e.metaKey && !e.ctrlKey && !e.altKey) toggleOverview();
});
