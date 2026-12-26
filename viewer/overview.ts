/** The overview board: every session's agent at a glance, a row of steps each, grouped by what it needs from you. */

import type { MindmapListItem } from "../src/model/schema.js";
import { ALL_SESSIONS, LANES, LANE_LABELS, filterOverview, isStalled, parseOverviewFilter, repoKey, sessionsByLane, type OverviewFilter } from "./agent-lanes.js";
import { answerStatus, canSend, setDraft } from "./answer.js";
import { postAnswer } from "./answer-send.js";
import { pairRows } from "./board-cells.js";
import { SYNAPSE_GAP, drawRow, drawSynapse, rowHue, type RowDrawing } from "./board-draw.js";
import { fileCountText, handoffText } from "./display.js";
import { byId, escXml, setHtml, shortcutBlocked } from "./dom.js";
import { overlapLines, overlapsAmong, type OverlapLine } from "./overlap-view.js";
import { renderPeek } from "./peek.js";
import { pins } from "./pin-store.js";
import { PIN_MARK, pinnedFirst } from "./pins.js";
import { groupSessions, repoName, worktreeName } from "./session-groups.js";
import { isFinished } from "./session-filter.js";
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

/** The board's own width, and whether a session's name goes over its steps rather than beside them. */
const INFO_W = 236;
const INFO_GAP = 20;
const STACKED_BELOW = 700;
/** Where there's no layout to measure, such as in tests. */
const DEFAULT_W = 1200;
let boardWidth = 0;

/** On the left of a row: which session it is and how it's going. */
function infoHtml(s: MindmapListItem, nowMs: number, overlapLine: string): string {
  const live = nowMs - new Date(s.updatedAt).getTime() < LIVE_WINDOW_MS;
  const place = [repoName(s), worktreeName(s)].filter(Boolean).join(" · ");
  const unseen = changedSince(s, seenOf(s.id));
  const blockedAt = s.steps?.shown.find((step) => step.id === s.steps?.current && step.status === "blocked")?.updatedAt;
  const more = s.blockedTasks > 1 ? ` <span class="agent-more">+${s.blockedTasks - 1} more</span>` : "";
  const waiting = s.blockedTasks > 0 ? `<div class="agent-waiting">Waiting on you${blockedAt ? ` for ${duration(nowMs - Date.parse(blockedAt))}` : ""}${more}</div>` : "";
  const left = s.handoff ? `<div class="${s.handoff.written && s.handoff.settle ? "agent-waiting" : "agent-meta"}">${escXml(handoffText(s.handoff))}</div>` : "";
  const progress = s.totalTasks > 0 ? `${s.completedTasks} of ${s.totalTasks} steps` : "";
  const stalled = isStalled(s, nowMs)
    ? `<div class="agent-stalled" title="Nothing has been logged and no file change picked up for this long. The agent may be on a long step, or it may have stopped.">⏸ Quiet for ${duration(nowMs - Date.parse(s.updatedAt))}</div>`
    : "";
  return `
    <div class="agent-info">
      <div class="agent-title">${unseen ? `<span class="unseen-dot" title="Changed since you last looked"></span>` : ""}${live ? `<span class="session-live-dot" title="Updated in the last 2 minutes"></span>` : ""}${pins().includes(s.id) ? PIN_MARK : ""}<span class="agent-name">${escXml(s.title)}</span></div>
      ${waiting}${left}
      <div class="agent-meta">${escXml([progress, timeAgo(s.updatedAt, nowMs)].filter(Boolean).join(", "))}</div>
      <div class="agent-meta">${escXml([place, fileCountText(s.loggedFileCount, s.fileCount)].filter(Boolean).join(" · "))}</div>
      ${stalled}${overlapLine}
      ${s.lastActivity ? `<div class="agent-last" title="${escXml(`Latest activity: ${s.lastActivity}`)}">↳ ${escXml(s.lastActivity)}</div>` : ""}
    </div>`;
}

const MIN_STEPS_W = 200;
/** Tall enough for a name on two lines and every line under it. */
const MIN_ROW_H = 136;

/** The rows of one lane, with a synapse between two sessions side by side that changed the same files. */
function rowsHtml(items: readonly MindmapListItem[], nowMs: number, overlapLine: OverlapLine): string {
  const overlaps = overlapsAmong(state.sessions, nowMs);
  const between = (a: string, b: string) => overlaps.get(a)?.find((o) => o.other.id === b);
  const stacked = boardWidth < STACKED_BELOW;
  const width = Math.max(MIN_STEPS_W, stacked ? boardWidth - 24 : boardWidth - INFO_W - INFO_GAP - 24);
  // A question's cell has no single step for a synapse to end at, and stacked rows have the names in between.
  const joinable = (s: MindmapListItem) => !stacked && s.blockedTasks === 0 && s.steps !== undefined;
  const byId = new Map<string, MindmapListItem>(items.map((s) => [s.id, s]));
  const rows = pairRows(items, (a, b) => {
    const [one, other] = [byId.get(a), byId.get(b)];
    return one !== undefined && other !== undefined && joinable(one) && joinable(other) && between(a, b) !== undefined;
  });
  const drawings = rows.map(({ item, pairedWithNext }, i) => drawRow(item, width, { labelsAbove: pairedWithNext, synapseAbove: rows[i - 1]?.pairedWithNext ?? false }));
  return rows
    .map(({ item, pairedWithNext }, i) => {
      const drawing = drawings[i];
      const [below, lower] = [rows[i + 1], drawings[i + 1]];
      if (!drawing) return "";
      const top = stacked ? 0 : Math.max(0, (MIN_ROW_H - drawing.height) / 2);
      const height = Math.max(MIN_ROW_H, drawing.height);
      const shared = pairedWithNext && below ? between(item.id, below.item.id) : undefined;
      let synapse = "";
      if (shared && lower?.current && drawing.current && below) {
        const lowerTop = Math.max(0, (MIN_ROW_H - lower.height) / 2);
        const from = { ...drawing.current, y: drawing.current.y + top };
        const to = { ...lower.current, y: lower.current.y + lowerTop + height + SYNAPSE_GAP };
        synapse = drawSynapse(from, to, shared.files, below.item.title, width);
      }
      // The synapse says what the two share, so the warning is only for what else this session shares.
      const joinedTo = pairedWithNext ? below?.item.id : rows[i - 1]?.pairedWithNext ? rows[i - 1]?.item.id : undefined;
      const warning = joinedTo === undefined ? overlapLine(item.id) : `<div class="sr-only">${overlapLine(item.id, (id) => id === joinedTo)}</div>${overlapLine(item.id, (id) => id !== joinedTo)}`;
      return cardHtml(item, drawing, { nowMs, top, height: stacked ? null : height, synapse, overlapLine: warning });
    })
    .join("");
}

interface RowParts {
  nowMs: number;
  top: number;
  height: number | null;
  synapse: string;
  overlapLine: string;
}

function cardHtml(s: MindmapListItem, { svg, form, height: drawingHeight }: RowDrawing, { nowMs, top, height, synapse, overlapLine }: RowParts): string {
  const unseen = changedSince(s, seenOf(s.id));
  // The answer box and the peek button sit beside the link, not inside it: a link can't hold them.
  return `
    <div class="agent-card-wrap ${rowHue(s)} ${isFinished(s) ? "finished" : ""}" data-keep="row:${escXml(s.id)}" style="${height === null ? "" : `height:${height}px;`}${synapse ? `margin-bottom:${SYNAPSE_GAP}px` : ""}">
    <a class="agent-card ${unseen ? "unseen" : ""}" href="${escXml(sessionHash(s.id))}" data-session-id="${escXml(s.id)}" data-focus="card:${escXml(s.id)}" aria-label="${escXml(cardName(s))}">
      ${infoHtml(s, nowMs, overlapLine)}
      <div class="agent-steps" style="margin-top:${top}px">${svg}</div>
    </a>
    <div class="agent-over" data-keep="over" style="margin-top:${top}px;height:${drawingHeight}px">${form}${synapse}</div>
    <button class="peek-btn" type="button" data-peek="${escXml(s.id)}" data-focus="peek:${escXml(s.id)}" aria-controls="peek" aria-expanded="false" aria-label="${escXml(`Peek at “${s.title}”`)}" title="Peek without opening ( Space )">◨</button>
    </div>`;
}

/** What a row is called to a screen reader: the drawing's words alone would be a list of steps without their states. */
function cardName(s: MindmapListItem): string {
  const now = s.blockedTask ? `waiting on you: ${s.blockedTask}${s.blockedNote ? `. ${s.blockedNote}` : ""}` : s.activeTask ? `now: ${s.activeTask}` : s.handoff ? handoffText(s.handoff) : "";
  const progress = s.totalTasks > 0 ? `${s.completedTasks} of ${s.totalTasks} steps done` : "no steps yet";
  return [s.title, progress, now].filter(Boolean).join(", ");
}

export function renderOverview(): void {
  drawBoard();
  renderPeek(); // after the board: it marks the card it's about, and closes with the overview
}

/** The width inside the board's padding, which makes room for the peek panel. */
function contentWidth(): number {
  const { paddingLeft, paddingRight } = getComputedStyle(board);
  return (board.clientWidth || DEFAULT_W) - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0);
}

// More or fewer steps fit when the window, or the peek panel, changes the board's width.
new ResizeObserver(() => {
  if (state.overview && Math.abs(contentWidth() - boardWidth) > 1) drawBoard();
}).observe(board);

function drawBoard(): void {
  overviewBtn.setAttribute("aria-pressed", String(state.overview));
  if (!state.overview) return;
  const nowMs = Date.now();
  boardWidth = contentWidth();
  board.classList.toggle("stacked", boardWidth < STACKED_BELOW);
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
    `${filtersHtml(shown.length, active.length)}<div class="overview-lanes" data-keep="lanes">${LANES.filter((lane) => lanes[lane].length > 0).map(
      (lane) => `
      <section class="overview-lane lane-${lane}" data-keep="${lane}" aria-label="${escXml(LANE_LABELS[lane].title)}">
        <h2 title="${escXml(LANE_LABELS[lane].hint)}">${escXml(LANE_LABELS[lane].title)} <span class="overview-count">${lanes[lane].length}</span></h2>
        ${rowsHtml(lanes[lane], nowMs, overlapLine)}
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
  const sendButton = e.target.closest("[data-board-send]");
  if (sendButton) return send(sendButton.parentElement?.querySelector("textarea"));
  const card = e.target.closest<HTMLElement>(".agent-card");
  // Opening a card in a new tab or window is the browser's job.
  if (!card || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  void selectSession(card.dataset.sessionId);
});

function send(box: HTMLTextAreaElement | null | undefined): void {
  const { mindmap, boardReply } = box?.dataset ?? {};
  if (mindmap !== undefined && boardReply !== undefined) void postAnswer(mindmap, boardReply);
}

board.addEventListener("input", (e) => {
  if (!(e.target instanceof HTMLTextAreaElement)) return;
  const { mindmap, boardReply } = e.target.dataset;
  if (mindmap === undefined || boardReply === undefined) return;
  setDraft(mindmap, boardReply, e.target.value);
  e.target.parentElement?.querySelector("[data-board-send]")?.toggleAttribute("disabled", !canSend(answerStatus(mindmap, boardReply), e.target.value));
});

// One line, so Enter sends; Shift+Enter starts another.
board.addEventListener("keydown", (e) => {
  if (!(e.target instanceof HTMLTextAreaElement) || e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  send(e.target);
});

const toggleOverview = () => (state.overview ? void closeOverview() : openOverview());
overviewBtn.addEventListener("click", toggleOverview);

document.addEventListener("keydown", (e) => {
  if (e.key === "o" && !shortcutBlocked(e) && !e.metaKey && !e.ctrlKey && !e.altKey) toggleOverview();
});
