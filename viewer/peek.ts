/**
 * Peek: where a session on the overview stands, without opening it. Space on a card (or its peek
 * button) shows a panel, and the arrow keys move it from card to card. Peeking isn't seeing: it
 * reads the session on its own and leaves the open session, the URL and what you've seen alone.
 */

import { isFileEvent } from "../src/model/file-stats.js";
import type { MindmapDocument, MindmapListItem } from "../src/model/schema.js";
import { LANES } from "./agent-lanes.js";
import { handoffCounts } from "../src/model/handoff.js";
import { handoffText, toneClass } from "./display.js";
import { byId, errorMessage, escXml, isTyping, serverJson, setHtml } from "./dom.js";
import { HUES, hueOf } from "./hue.js";
import { miniCell } from "./mini-cell.js";
import { lookOf } from "./neuron-layout.js";
import { nowNext } from "./now-next.js";
import { ARROW_KEYS, cardPosition, neighbourCard, type BoardCards, type CardPosition } from "./peek-nav.js";
import { repoName, worktreeName } from "./session-groups.js";
import { activityMessageHtml, nowNextTasks, taskLineHtml } from "./session-parts.js";
import { selectSession } from "./sessions.js";
import { nodeById, state } from "./state.js";
import { timeAgo } from "./time.js";

const board = byId("overview");
const panel = byId("peek");
/** Outside the panel, which is redrawn often and would be read out again each time. */
const status = byId("peek-status");

/** How many activity entries the panel lists. */
const RECENT_ENTRIES = 5;

interface Peek {
  id: string;
  /** The list's summary of the session when it was last asked for: a new one means it changed. */
  asked?: MindmapListItem;
  doc?: MindmapDocument;
  /** Why the latest request failed. */
  error?: string;
  /** Requests sent, and the newest one answered: an older answer arriving late is dropped. */
  sent: number;
  answered: number;
  /** Where its card last was, for the arrow keys once the card is gone. */
  at: CardPosition;
}

let peek: Peek | null = null;

/** The message last read out, and for which session. */
let announced = "";

function announce(key: string, message: string): void {
  if (key === announced) return;
  announced = key;
  status.textContent = message;
}

/**
 * Whether the last thing used was a mouse or finger. The panel follows focus from the keyboard only:
 * following a press on a card would scroll it from under the pointer before the click landed.
 */
let pointing = false;
document.addEventListener("pointerdown", () => (pointing = true), true);
document.addEventListener("keydown", () => (pointing = false), true);

const cardOf = (id: string) => board.querySelector<HTMLElement>(`.agent-card[data-session-id="${CSS.escape(id)}"]`);

function boardCards(): BoardCards {
  // Every lane, though an empty one isn't drawn, so a lane keeps its place when another empties.
  return LANES.map((lane) => [...board.querySelectorAll<HTMLElement>(`.lane-${lane} .agent-card`)].flatMap((card) => card.dataset.sessionId ?? []));
}

/** Point out the peeked card. The board is redrawn often, so this runs after every redraw. */
function markCard(): void {
  for (const button of board.querySelectorAll<HTMLElement>("[data-peek]")) {
    const on = button.dataset.peek === peek?.id;
    button.setAttribute("aria-expanded", String(on));
    button.parentElement?.classList.toggle("peeked", on);
  }
}

function show(id: string): void {
  const at = cardPosition(boardCards(), id);
  if (!at) return;
  peek = { id, sent: 0, answered: 0, at };
  panel.hidden = false;
  document.body.classList.add("peek-open");
  renderPeek();
  panel.scrollTop = 0;
  cardOf(id)?.scrollIntoView({ block: "nearest" });
}

function close({ refocus = true } = {}): void {
  if (!peek) return;
  const { id } = peek;
  // Only if focus was on the board or the panel: not to pull it out of the header or the session list.
  const active = document.activeElement;
  const ours = !active || active === document.body || board.contains(active) || panel.contains(active);
  peek = null;
  panel.hidden = true;
  panel.innerHTML = "";
  document.body.classList.remove("peek-open");
  markCard();
  announce("", "");
  if (refocus && ours) cardOf(id)?.focus();
}

async function load(target: Peek): Promise<void> {
  const request = ++target.sent;
  let doc: MindmapDocument | undefined;
  let error: string | undefined;
  try {
    const res = await fetch(`/api/mindmaps/${encodeURIComponent(target.id)}`, { cache: "no-store" });
    if (res.ok) doc = serverJson<MindmapDocument>(await res.text());
    else error = res.status === 404 ? "it isn't there any more" : `HTTP ${res.status}`;
  } catch (err) {
    error = errorMessage(err);
  }
  // Another card, or closed, since it was asked for; or a newer answer is already in.
  if (peek !== target || request < target.answered) return;
  target.answered = request;
  target.error = error;
  if (doc) target.doc = doc;
  draw(target);
}

function nowNextHtml(doc: MindmapDocument): string {
  const summary = nowNext(doc);
  if (summary.done) {
    const left = handoffCounts(doc);
    return `<div class="now-next-done">Every step is done.</div>${left ? `<div class="${left.written ? "agent-waiting" : "agent-meta"}">${escXml(handoffText(left))}</div>` : ""}`;
  }
  const rows = nowNextTasks(summary).map(
    ({ task, label }) => `
    <div class="link-item now-next-item peek-task">
      ${miniCell(lookOf(task), task.id)}<span>${taskLineHtml(task, label)}
      ${task.status === "blocked" && task.notes ? `<span class="link-item-notes">${escXml(task.notes)}</span>` : ""}</span>
    </div>`,
  );
  return rows.length ? `<div class="cell-line">${rows.join("")}</div>` : `<div class="peek-empty">No tasks under way or planned.</div>`;
}

function activityHtml(doc: MindmapDocument, nowMs: number): string {
  const entries = doc.activityLog.filter((entry) => !isFileEvent(entry)).slice(0, RECENT_ENTRIES);
  if (!entries.length) return `<div class="peek-empty">No activity recorded yet.</div>`;
  return entries
    .map(
      (entry) => `
    <div class="activity-item">
      <div class="activity-time" title="${escXml(new Date(entry.timestamp).toLocaleString())}">${escXml(timeAgo(entry.timestamp, nowMs))}</div>
      ${activityMessageHtml(entry, entry.nodeId ? nodeById(doc, entry.nodeId) : undefined)}
    </div>`,
    )
    .join("");
}

/** What's wrong with the peeked session, if anything. */
function problemOf({ id, error }: Peek, item: MindmapListItem | undefined): string | undefined {
  if (item) return error ? `Couldn't load this session: ${error}` : undefined;
  const unreadable = state.unreadableSessions.find((s) => s.id === id);
  return unreadable ? `Can't read this session: ${unreadable.error}` : "This session was deleted.";
}

function bodyHtml({ doc }: Peek, item: MindmapListItem | undefined, problem: string | undefined): string {
  if (!item) return `<div class="peek-message">${escXml(problem)}</div>`;
  const failed = problem ? `<div class="peek-message">${escXml(problem)} <button class="secondary" data-peek-retry data-focus="peek-retry">Retry</button></div>` : "";
  if (!doc) return failed || `<div class="peek-empty">Loading…</div>`;
  return `
    ${failed}
    <div class="section-title">Now and next</div>
    ${nowNextHtml(doc)}
    <div class="section-title">Recent activity</div>
    ${activityHtml(doc, Date.now())}`;
}

function draw(target: Peek): void {
  const item = state.sessions.find((s) => s.id === target.id);
  const nowMs = Date.now();
  // The last title known, for a session that has just been deleted.
  const known = item ?? target.asked;
  const title = known?.title ?? target.id;
  const meta = known ? [repoName(known), worktreeName(known), `changed ${timeAgo(known.updatedAt, nowMs)}`, item?.archivedAt ? "archived" : ""].filter(Boolean).join(" · ") : "";
  panel.setAttribute("aria-label", `Peek at “${title}”`);
  const problem = problemOf(target, item);
  const focusWasInside = panel.contains(document.activeElement);
  panel.classList.remove(...HUES.map((h) => `hue-${h}`));
  panel.classList.add(`hue-${hueOf(target.id)}`);
  setHtml(
    panel,
    `
    <div class="peek-head">
      <h2 class="peek-title">${escXml(title)}</h2>
      <button class="secondary peek-close" data-peek-close data-focus="peek-close" aria-label="Close peek" title="Close ( Esc )">✕</button>
    </div>
    <div class="peek-meta">${escXml(meta)}</div>
    ${item ? `<button class="peek-open-session" data-peek-open data-focus="peek-open">Open session</button>` : ""}
    ${bodyHtml(target, item, problem)}`,
  );
  // The focused button can be gone (Retry, or Open session once deleted): don't drop focus to the page.
  if (focusWasInside && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  const message = problem ?? `Peeking at “${title}”.`;
  const hint = !problem && document.activeElement === cardOf(target.id) ? " Press Tab to read it." : "";
  announce(`${target.id} ${message}`, message + hint);
}

/** Bring the panel up to date with the session list: run after every redraw of the board. */
export function renderPeek(): void {
  if (!peek) return;
  if (!state.overview) return close({ refocus: false });
  const target = peek;
  target.at = cardPosition(boardCards(), target.id) ?? target.at;
  markCard();
  const item = state.sessions.find((s) => s.id === target.id);
  // Live updates and reloads bring a new summary object; redraws for any other reason don't.
  const changed = item !== undefined && item !== target.asked;
  if (changed) target.asked = item;
  draw(target);
  if (changed) void load(target);
}

const openSession = () => {
  if (peek && state.sessions.some((s) => s.id === peek?.id)) void selectSession(peek.id);
};

board.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const id = e.target.closest<HTMLElement>("[data-peek]")?.dataset.peek;
  if (id === undefined) return;
  if (peek?.id === id) return close();
  show(id);
  panel.focus({ preventScroll: true }); // asked for by its button, so go and read it
});

// Tabbing or arrowing to another card takes the panel with it.
board.addEventListener("focusin", (e) => {
  if (!peek || pointing || !(e.target instanceof HTMLElement) || !e.target.classList.contains("agent-card")) return;
  const { sessionId } = e.target.dataset;
  if (sessionId !== undefined && sessionId !== peek.id) show(sessionId);
});

panel.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest("[data-peek-close]")) return close();
  if (e.target.closest("[data-peek-open]")) return openSession();
  if (e.target.closest("[data-peek-retry]") && peek) {
    peek.asked = undefined;
    peek.error = undefined;
    panel.focus({ preventScroll: true }); // Retry is about to go
    renderPeek();
  }
});

/**
 * The panel comes after the whole board in the page, so Tab goes into it from the peeked card:
 * Shift+Tab goes back, and Tab past its end carries on along the board from that card's button.
 */
function tabAcross(e: KeyboardEvent): void {
  if (!peek) return;
  const card = cardOf(peek.id);
  const controls = panel.querySelectorAll("button, a[href]");
  let to: HTMLElement | null | undefined;
  if (!e.shiftKey && e.target === card) to = panel;
  else if (e.shiftKey && e.target === panel) to = card;
  else if (!e.shiftKey && e.target === controls[controls.length - 1]) to = card?.parentElement?.querySelector<HTMLElement>("[data-peek]");
  if (!to) return;
  e.preventDefault();
  to.focus();
}

// Capturing, so the session drawer is still open when Escape gets here, and can have it to itself.
document.addEventListener(
  "keydown",
  (e) => {
    if (!state.overview || e.metaKey || e.ctrlKey || e.altKey) return;
    const { target } = e;
    if (isTyping(target) || target instanceof HTMLSelectElement || document.querySelector("dialog[open]")) return;
    if (e.key === "Tab") return tabAcross(e);
    if (e.shiftKey) return;
    if (e.key === "Escape") {
      if (!peek || document.body.classList.contains("sessions-open")) return;
      e.preventDefault();
      e.stopPropagation(); // Esc also clears a file highlight on the open session's map: not this time
      return close();
    }
    const card = target instanceof HTMLElement && target.classList.contains("agent-card") ? target : null;
    // Elsewhere (the header, the filters, the session list) keys keep their usual meaning.
    const inPeek = peek !== null && (target === document.body || (target instanceof Node && panel.contains(target)));
    if (!card && !inPeek) return;
    const onControl = target instanceof HTMLElement && target.closest("button, a") !== null;
    if (e.key === " ") {
      if (!card && onControl) return;
      e.preventDefault(); // or the page scrolls
      if (e.repeat) return;
      const id = card?.dataset.sessionId;
      if (id !== undefined && id !== peek?.id) show(id);
      else close();
    } else if (e.key === "Enter") {
      // A card is a link and a button is a button: Enter already works on those.
      if (card || onControl) return;
      e.preventDefault();
      openSession();
    } else {
      const arrow = ARROW_KEYS.find((key) => key === e.key);
      if (!arrow) return;
      const cards = boardCards();
      const here = cardPosition(cards, card?.dataset.sessionId ?? peek?.id ?? "");
      const from = here ?? peek?.at;
      const next = from && neighbourCard(cards, from, arrow, !here);
      if (peek) e.preventDefault(); // at an edge too, so the board doesn't scroll away under the panel
      if (next === undefined) return;
      e.preventDefault();
      if (card) cardOf(next)?.focus();
      else show(next);
    }
  },
  true,
);
