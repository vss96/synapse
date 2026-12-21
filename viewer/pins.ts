/**
 * Pinned sessions: kept at the top of the list and first in their overview lane, in the order they
 * were pinned, so updates elsewhere don't move them. Archived sessions keep their pin, so restoring
 * one (or undoing an archive) puts it back where it was, but aren't treated as pinned until then.
 * Pure, so it is unit-tested without a DOM; the browser's storage is in pin-store.ts.
 */

import type { MindmapListItem } from "../src/model/schema.js";
import { groupSessions, type SessionGroup } from "./session-groups.js";

/** Not a path, so it can't collide with a repository group. */
export const PINNED_GROUP = "pinned:";

/** Far more than anyone watches at once: it only stops the record growing without end. */
export const MAX_PINS = 100;

/** The pins with `id` added at the end, or taken out. Over the limit, the oldest pins go. */
export function withPin(pins: readonly string[], id: string, pinned: boolean): string[] {
  if (!pinned) return pins.filter((p) => p !== id);
  return pins.includes(id) ? [...pins] : [...pins, id].slice(-MAX_PINS);
}

/** Pins read back from storage: the session IDs in it, or none if it isn't a list. */
export function parsePins(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.filter((id): id is string => typeof id === "string");
  return [...new Set(ids)].slice(-MAX_PINS);
}

/** The sessions treated as pinned, in the order they were pinned. */
function pinnedSessions(items: readonly MindmapListItem[], pins: readonly string[]): MindmapListItem[] {
  const byId = new Map<string, MindmapListItem>(items.filter((s) => !s.archivedAt).map((s) => [s.id, s]));
  return pins.flatMap((id) => byId.get(id) ?? []);
}

/** `items` with the pinned sessions moved to the front; the rest keep their order. */
export function pinnedFirst(items: readonly MindmapListItem[], pins: readonly string[]): MindmapListItem[] {
  const top = pinnedSessions(items, pins);
  return [...top, ...items.filter((s) => !top.includes(s))];
}

/** The list's groups: the pinned sessions, then the others by repository. */
export function groupWithPinned(items: readonly MindmapListItem[], pins: readonly string[]): SessionGroup[] {
  const top = pinnedSessions(items, pins);
  const rest = groupSessions(items.filter((s) => !top.includes(s)));
  return top.length ? [{ key: PINNED_GROUP, name: "Pinned", hint: "Pinned sessions", items: top }, ...rest] : rest;
}

/** The small mark on a pinned session, where no heading says so. */
export const PIN_MARK = `<span class="pin-mark" role="img" aria-label="Pinned" title="Pinned"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 1h5v1.2L7.6 3v2.6L9.5 7.4v1.1h-3V11L6 12l-.5-1V8.5h-3V7.4l1.9-1.8V3l-.9-.8z"/></svg></span>`;
