/**
 * The overview board: which lane each session's agent is in, and which live changes deserve a
 * message. Pure (the current time is a parameter), so it is unit-tested without a DOM.
 */

import type { MindmapListItem } from "../src/model/schema.js";
import { changedSince, type Seen } from "./seen.js";
import { isFinished, isIdle } from "./session-filter.js";

/** Left to right on the board: what needs you first, what's done last. */
export const LANES = ["blocked", "working", "waiting", "done"] as const;
export type Lane = (typeof LANES)[number];

export const LANE_LABELS: Record<Lane, { title: string; hint: string }> = {
  blocked: { title: "Needs you", hint: "Sessions with a blocked task" },
  working: { title: "Working", hint: "Sessions with a task in progress that changed in the last day" },
  waiting: { title: "Waiting", hint: "Sessions with no task in progress, or none that changed in the last day" },
  done: { title: "Done", hint: "Sessions with every task completed" },
};

/** The lane a session belongs in. A blocked task outranks everything: it's the one that needs you. */
export function laneOf(s: MindmapListItem, nowMs: number): Lane {
  if (s.blockedTasks > 0) return "blocked";
  if (isFinished(s)) return "done";
  if (s.activeTask !== undefined && !isIdle(s, nowMs)) return "working";
  return "waiting";
}

/**
 * A working session unchanged for this long is worth a look: its agent may have stopped. Files the
 * workspace watcher picks up count as changes, so an agent that edits without logging isn't quiet.
 */
export const STALLED_AFTER_MS = 30 * 60 * 1000;

/** Whether a session in the Working lane has gone quiet. Long steps go quiet too, so this is a hint, not a lane. */
export function isStalled(s: MindmapListItem, nowMs: number): boolean {
  return laneOf(s, nowMs) === "working" && nowMs - Date.parse(s.updatedAt) >= STALLED_AFTER_MS;
}

/** The sessions that aren't archived, by lane, each lane in the order `items` gives them. */
export function sessionsByLane(items: readonly MindmapListItem[], nowMs: number): Record<Lane, MindmapListItem[]> {
  const lanes: Record<Lane, MindmapListItem[]> = { blocked: [], working: [], waiting: [], done: [] };
  for (const s of items) if (!s.archivedAt) lanes[laneOf(s, nowMs)].push(s);
  return lanes;
}

/** What the board shows: one repository's sessions or every one, and all of them or only those that need you. */
export interface OverviewFilter {
  /** A repository's path, "" for sessions outside one, or null for every repository. */
  repo: string | null;
  needsMe: boolean;
}

export const ALL_SESSIONS: OverviewFilter = { repo: null, needsMe: false };

/** The repository a session is grouped under, as in the session list. */
export const repoKey = (s: MindmapListItem): string => s.repoPath ?? s.workspacePath ?? "";

/**
 * Whether a session is waiting on you: an agent blocked on a question, or one that finished work you
 * haven't looked at since (or never opened).
 */
export function needsYou(s: MindmapListItem, seen: Seen | undefined): boolean {
  if (s.blockedTasks > 0) return true;
  return isFinished(s) && (seen === undefined || changedSince(s, seen));
}

/** The sessions the board shows under `filter`. `seenOf` says what you've seen of each. */
export function filterOverview(items: readonly MindmapListItem[], filter: OverviewFilter, seenOf: (id: string) => Seen | undefined): MindmapListItem[] {
  return items.filter((s) => (filter.repo === null || repoKey(s) === filter.repo) && (!filter.needsMe || needsYou(s, seenOf(s.id))));
}

/** A filter read back from storage, or showing everything if it isn't one. */
export function parseOverviewFilter(value: unknown): OverviewFilter {
  if (typeof value !== "object" || value === null) return ALL_SESSIONS;
  const repo: unknown = Reflect.get(value, "repo");
  const needsMe: unknown = Reflect.get(value, "needsMe");
  return { repo: typeof repo === "string" ? repo : null, needsMe: needsMe === true };
}

/** Something a live update changed that is worth telling someone who isn't looking at that session. */
export type Attention = { kind: "blocked"; task?: string } | { kind: "finished" };

/**
 * What changed for the worse or for good between two summaries of one session: a newly blocked task,
 * or the last task completed. Archived sessions and new ones say nothing: nobody has seen them yet.
 */
export function attentionChange(before: MindmapListItem | undefined, after: MindmapListItem): Attention | null {
  if (!before || after.archivedAt) return null;
  if (after.blockedTasks > before.blockedTasks) return { kind: "blocked", task: after.blockedTask };
  if (isFinished(after) && !isFinished(before)) return { kind: "finished" };
  return null;
}

/** The browser tab's title, counting the sessions that need you so a background tab shows it. */
export function tabTitle(base: string, items: readonly MindmapListItem[]): string {
  const blocked = items.filter((s) => !s.archivedAt && s.blockedTasks > 0).length;
  return blocked > 0 ? `(${blocked} blocked) ${base}` : base;
}
