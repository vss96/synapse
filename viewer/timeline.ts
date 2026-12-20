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

/**
 * The status an entry set its task to. Entries record it since it was added to the log; older ones are
 * recognized by the messages the server writes for status changes.
 */
export function entryStatus(entry: ActivityEntry): TaskStatus | undefined {
  if (entry.status) return entry.status;
  if (!entry.nodeId) return undefined;
  if (entry.message.startsWith('Started task "')) return "in_progress";
  const match = /^Task ".*" marked (\w+)$/.exec(entry.message) ?? /^Updated node ".*" → (\w+)/.exec(entry.message);
  const status = match?.[1];
  return status !== undefined && isTaskStatus(status) ? status : undefined;
}

const KIND_OF: Record<TaskStatus, MarkKind> = { in_progress: "started", completed: "completed", blocked: "blocked", planned: "other" };

export function sessionTimeline(doc: MindmapDocument, nowMs: number): Timeline {
  const entries = [...doc.activityLog].reverse().map((entry) => ({ entry, at: Date.parse(entry.timestamp), status: entryStatus(entry) })); // oldest first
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
  for (const { entry, at, status } of entries) {
    if (!status || !entry.nodeId) continue;
    close(entry.nodeId, at);
    if (status === "blocked") blockedSince.set(entry.nodeId, at);
  }
  for (const nodeId of [...blockedSince.keys()]) close(nodeId, end);
  blocked.sort((a, b) => a.from - b.from);

  // Quiet stretches: between entries, and from the last one until now while the session is open.
  const quiet: Span[] = [];
  const points = entries.map((e) => e.at);
  if (open) points.push(end);
  points.forEach((at, i) => {
    const prev = points[i - 1];
    if (prev !== undefined && at - prev >= QUIET_MS) quiet.push({ from: prev, to: at });
  });

  return { start, end, marks, blocked, quiet, truncated, open };
}

/** A duration the way a person says it: "45s", "12m", "3h 5m", "2d 4h". */
export function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return `${Math.max(0, Math.round(ms / 1000))}s`;
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}
