/**
 * A session's timeline: when its tasks started, finished or got blocked, how long they stayed blocked,
 * and the stretches where nothing happened, so you can see where an agent stalled. Built from the
 * activity log. Pure (the current time is a parameter), so it is unit-tested without a DOM.
 */

import { isTask, isTaskStatus, type TaskStatus } from "../src/model/kinds.js";
import type { ActivityEntry, MindmapDocument } from "../src/model/schema.js";

/** A gap this long with no activity is worth pointing out. */
export const QUIET_MS = 10 * 60 * 1000;
/** A session whose last activity is older than this is over: the timeline ends there, not now. */
export const OPEN_FOR_MS = 24 * 60 * 60 * 1000;
/** The store keeps this many entries; a full log has lost its oldest ones. */
export const LOG_LIMIT = 100;

export type MarkKind = "started" | "completed" | "blocked" | "other";

export interface Mark {
  at: number;
  kind: MarkKind;
  message: string;
  nodeId?: string;
}

export interface Span {
  from: number;
  to: number;
  /** For a blocked stretch, the task that was blocked. */
  nodeId?: string;
  label?: string;
}

export interface Timeline {
  start: number;
  end: number;
  marks: Mark[];
  blocked: Span[];
  quiet: Span[];
  /** The log is full, so the timeline starts at its oldest entry, not when the session began. */
  truncated: boolean;
  /** The session is still going: the timeline runs up to now. */
  open: boolean;
}

/** The whole message the server writes when an update changes a task's status. */
const UPDATED_WITH_STATUS = /^Updated node ".*" → (\w+)(?:, moved under ".*")?(?:, removed \d+ file touch\(es\))?$/;

/**
 * The status an entry set its task to. Entries record it since it was added to the log; with `legacy`,
 * entries written before then are recognized by the messages the server writes for status changes.
 * `label`, the task's label now, settles where the label ends in a message whose label could pass for a
 * status change, such as `Ship" → blocked`.
 */
export function entryStatus(entry: ActivityEntry, legacy = true, label?: string): TaskStatus | undefined {
  if (entry.status) return entry.status;
  if (!legacy || !entry.nodeId) return undefined;
  if (entry.message.startsWith('Started task "')) return "in_progress";
  const named = label === undefined ? undefined : `Updated node "${label}"`;
  if (named && entry.message.startsWith(named) && !entry.message.startsWith(`${named} → `)) return undefined;
  const match = /^Task ".*" marked (\w+)$/.exec(entry.message) ?? UPDATED_WITH_STATUS.exec(entry.message);
  const status = match?.[1];
  return status !== undefined && isTaskStatus(status) ? status : undefined;
}

/**
 * The nodes a remove_node entry took off the map. Entries written before they listed them don't say, so
 * for those it's every node that's gone now: a guess that's right unless several removals followed.
 */
function removedBy(entry: ActivityEntry, gone: (nodeId: string) => boolean, open: Iterable<string>): string[] {
  if (entry.removedIds) return entry.removedIds;
  return !entry.nodeId && entry.message.startsWith('Removed node "') ? [...open].filter(gone) : [];
}

const KIND_OF: Record<TaskStatus, MarkKind> = { in_progress: "started", completed: "completed", blocked: "blocked", planned: "other" };

export function sessionTimeline(doc: MindmapDocument, nowMs: number): Timeline {
  const log = [...doc.activityLog].reverse(); // oldest first, in the order they were written
  // Once one entry records its status, later ones without it changed no status, whatever their message says.
  const firstRecorded = log.findIndex((entry) => entry.status !== undefined);
  // The clock can step back between writes: a stamp never precedes the one written before it.
  let latest = -Infinity;
  const entries = log.map((entry, i) => {
    latest = Math.max(latest, Date.parse(entry.timestamp));
    const label = entry.nodeId && Object.hasOwn(doc.nodes, entry.nodeId) ? doc.nodes[entry.nodeId]?.label : undefined;
    return { entry, at: latest, status: entryStatus(entry, firstRecorded === -1 || i < firstRecorded, label) };
  });
  const first = entries[0]?.at;
  const last = Math.max(Date.parse(doc.updatedAt), ...entries.map((e) => e.at));
  const tasks = Object.values(doc.nodes).filter(isTask);
  const finished = tasks.length > 0 && tasks.every((t) => t.status === "completed");
  const open = !finished && nowMs - last < OPEN_FOR_MS;
  const end = open ? Math.max(nowMs, last) : last;
  const truncated = entries.length >= LOG_LIMIT;
  const start = truncated && first !== undefined ? first : Math.min(Date.parse(doc.createdAt), first ?? Infinity);

  const marks: Mark[] = entries.map(({ entry, at, status }) => ({
    at,
    kind: status ? KIND_OF[status] : "other",
    message: entry.message,
    ...(entry.nodeId ? { nodeId: entry.nodeId } : {}),
  }));

  // A task is blocked from the entry that blocked it until its next status change, or until the end.
  const labels = new Map<string, string>(Object.values(doc.nodes).map((n) => [n.id, n.label]));
  const blocked: Span[] = [];
  const blockedSince = new Map<string, number>();
  const close = (nodeId: string, to: number) => {
    const from = blockedSince.get(nodeId);
    if (from === undefined) return;
    blockedSince.delete(nodeId);
    const label = labels.get(nodeId);
    blocked.push({ from, to, nodeId, ...(label !== undefined ? { label } : {}) });
  };
  // A full log may have lost the entry that blocked a task: one still blocked, with no status change
  // left in the log, has been blocked since before the log starts.
  if (truncated) {
    const changed = new Set(entries.flatMap(({ entry, status }) => (status && entry.nodeId ? [entry.nodeId] : [])));
    for (const t of tasks) if (t.status === "blocked" && !changed.has(t.id)) blockedSince.set(t.id, start);
  }
  for (const { entry, at, status } of entries) {
    // Removing a task ends its blocked time.
    for (const nodeId of removedBy(entry, (id) => !labels.has(id), [...blockedSince.keys()])) close(nodeId, at);
    if (!status || !entry.nodeId) continue;
    close(entry.nodeId, at);
    if (status === "blocked") blockedSince.set(entry.nodeId, at);
  }
  for (const nodeId of [...blockedSince.keys()]) close(nodeId, end);
  blocked.sort((a, b) => a.from - b.from);

  // Quiet stretches: between entries, and from the last one until now while the session is open. Not
  // once the log is full: it then drops the watcher's file events, so a gap may not have been quiet.
  const quiet: Span[] = [];
  const points = truncated ? [] : entries.map((e) => e.at);
  if (open && !truncated) points.push(end);
  points.forEach((at, i) => {
    const prev = points[i - 1];
    if (prev !== undefined && at - prev >= QUIET_MS) quiet.push({ from: prev, to: at });
  });

  return { start, end, marks, blocked, quiet, truncated, open };
}

/** A duration the way a person says it: "45s", "12m", "3h 5m", "2d 4h". */
/**
 * How much time the spans cover between them. Two tasks blocked at once count that time once: the
 * session was blocked, not twice as blocked.
 */
export function coveredMs(spans: readonly Span[]): number {
  let total = 0;
  let reached = -Infinity;
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const from = Math.max(s.from, reached);
    if (s.to > from) total += s.to - from;
    reached = Math.max(reached, s.to);
  }
  return total;
}

export function duration(ms: number): string {
  // Round to the second first, so 59.6s reads "1m", not "60s".
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return `${seconds}s`;
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}
