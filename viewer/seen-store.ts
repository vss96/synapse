/** What this browser has seen of each session (seen.ts), remembered in local storage. */

import type { MindmapDocument } from "../src/model/schema.js";
import { parseSeen, seenAll, type Seen } from "./seen.js";

const storageKey = (sessionId: string) => `synapse.seen.${sessionId}`;

/** Read once per session: the list and the overview ask for every session on every redraw. */
const cache = new Map<string, Seen | undefined>();

/** What this browser has seen of a session; nothing if it has never been opened here. */
export function seenOf(sessionId: string): Seen | undefined {
  if (cache.has(sessionId)) return cache.get(sessionId);
  let seen: Seen | undefined;
  try {
    seen = parseSeen(JSON.parse(localStorage.getItem(storageKey(sessionId)) ?? "null"));
  } catch {
    seen = undefined; // storage blocked or a damaged record: as if never opened
  }
  cache.set(sessionId, seen);
  return seen;
}

export function saveSeen(sessionId: string, seen: Seen): void {
  cache.set(sessionId, seen);
  try {
    localStorage.setItem(storageKey(sessionId), JSON.stringify(seen));
  } catch {
    // Storage blocked or full: it still works until the page is closed.
  }
}

/** Everything in the session as it is now has been seen. */
export function markAllSeen(doc: MindmapDocument): void {
  saveSeen(doc.id, seenAll(doc));
}
