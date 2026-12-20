/** The timeline strip under the header: the open session's activity over time (timeline.ts). */

import { showNode } from "./canvas.js";
import { byId, escXml, setHtml } from "./dom.js";
import { state } from "./state.js";
import { duration, sessionTimeline, type Mark } from "./timeline.js";
import { timeAgo } from "./time.js";

const bar = byId("timeline");

const MARK_LABELS: Record<Mark["kind"], string> = { started: "Started", completed: "Completed", blocked: "Blocked", other: "" };

export function renderTimeline(): void {
  const doc = state.currentDoc;
  // Only for a session that's open on the map: the overview and a file from disk have no timeline.
  const shown = Boolean(doc && !state.overview && doc.activityLog.length > 0);
  bar.hidden = !shown;
  if (!doc || !shown) return;
  const nowMs = Date.now();
  const t = sessionTimeline(doc, nowMs);
  const span = Math.max(1, t.end - t.start);
  const pos = (ms: number) => `${(((ms - t.start) / span) * 100).toFixed(3)}%`;
  const width = (from: number, to: number) => `${(((to - from) / span) * 100).toFixed(3)}%`;
  const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  const quiet = t.quiet
    .map((q) => `<div class="tl-quiet" style="left:${pos(q.from)};width:${width(q.from, q.to)}" title="${escXml(`No activity for ${duration(q.to - q.from)} (${clock(q.from)}–${clock(q.to)})`)}"></div>`)
    .join("");
  const blocked = t.blocked
    .map((b) => {
      const title = `Blocked for ${duration(b.to - b.from)}${b.label ? `: ${b.label}` : ""}`;
      return b.nodeId && b.label
        ? `<button class="tl-blocked" style="left:${pos(b.from)};width:${width(b.from, b.to)}" data-tl-node="${escXml(b.nodeId)}" data-focus="tl-blocked:${escXml(b.nodeId)}:${b.from}" title="${escXml(title)}" aria-label="${escXml(title)}"></button>`
        : `<div class="tl-blocked" style="left:${pos(b.from)};width:${width(b.from, b.to)}" title="${escXml(title)}"></div>`;
    })
    .join("");
  // Status changes are buttons that show their task; everything else is a faint tick.
  const marks = t.marks
    .map((m) => {
      const title = `${clock(m.at)} · ${m.message}`;
      if (m.kind === "other" || !m.nodeId || !Object.hasOwn(doc.nodes, m.nodeId)) return `<div class="tl-tick" style="left:${pos(m.at)}" title="${escXml(title)}" aria-hidden="true"></div>`;
      return `<button class="tl-mark tl-mark-${m.kind}" style="left:${pos(m.at)}" data-tl-node="${escXml(m.nodeId)}" data-focus="tl-mark:${escXml(m.nodeId)}:${m.at}" title="${escXml(title)}" aria-label="${escXml(`${MARK_LABELS[m.kind]} at ${title}`)}"></button>`;
    })
    .join("");

  const startLabel = t.truncated ? `From ${timeAgo(new Date(t.start).toISOString(), nowMs)}` : `Started ${timeAgo(doc.createdAt, nowMs)}`;
  const startTitle = t.truncated ? "Older activity isn't kept: the log holds the latest 100 entries" : new Date(t.start).toLocaleString();
  const endLabel = t.open ? "now" : `Last ${timeAgo(new Date(t.end).toISOString(), nowMs)}`;
  const blockedTotal = t.blocked.reduce((n, b) => n + (b.to - b.from), 0);
  const quietTotal = t.quiet.reduce((n, q) => n + (q.to - q.from), 0);
  const summary = [`${duration(t.end - t.start)} in all`, blockedTotal ? `${duration(blockedTotal)} blocked` : "", quietTotal ? `${duration(quietTotal)} quiet` : ""].filter(Boolean).join(" · ");

  setHtml(
    bar,
    `<span class="tl-edge" title="${escXml(startTitle)}">${escXml(startLabel)}</span>
     <div class="tl-track" role="group" aria-label="${escXml(`Session timeline: ${summary}`)}">${quiet}${blocked}${marks}</div>
     <span class="tl-edge">${escXml(endLabel)}</span>
     <span class="tl-summary">${escXml(summary)}</span>`,
  );
}

bar.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const id = e.target.closest<HTMLElement>("[data-tl-node]")?.dataset.tlNode;
  if (id) showNode(id);
});
