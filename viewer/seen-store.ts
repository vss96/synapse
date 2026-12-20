/** What this browser has seen of each session (seen.ts), remembered in local storage. */

import type { MindmapDocument } from "../src/model/schema.js";
import { mergeSeen, parseSeen, seenAll, type Seen } from "./seen.js";

const PREFIX = "synapse.seen.";
const storageKey = (sessionId: string) => `${PREFIX}${sessionId}`;

/** Read once per session: the list and the overview ask for every session on every redraw. */
const cache = new Map<string, Seen | undefined>();

/** What this browser has seen of a session; nothing if it has never been opened here. */
export function seenOf(sessionId: string): Seen | undefined {
  if (cache.has(sessionId)) return cache.get(sessionId);
  const seen = stored(sessionId);
  cache.set(sessionId, seen);
  return seen;
}

function stored(sessionId: string): Seen | undefined {
  try {
    return parseSeen(JSON.parse(localStorage.getItem(storageKey(sessionId)) ?? "null"));
  } catch {
    return undefined; // storage blocked or a damaged record: as if never opened
  }
}

/** Save what's been seen, keeping anything another tab has seen since this one last looked. */
export function saveSeen(sessionId: string, seen: Seen): void {
  const theirs = stored(sessionId);
  const merged = theirs ? mergeSeen(theirs, seen) : seen;
  cache.set(sessionId, merged);
  try {
    localStorage.setItem(storageKey(sessionId), JSON.stringify(merged));
  } catch {
    // Storage blocked or full: it still works until the page is closed.
  }
}

/**
 * Run `redraw` when another tab saves what it has seen (catching up there, say), after forgetting
 * this tab's copy so the next read picks up the new record.
 */
export function onSeenElsewhere(redraw: () => void): void {
  window.addEventListener("storage", (e) => {
    if (e.key === null) cache.clear(); // the other tab cleared storage
    else if (e.key.startsWith(PREFIX)) cache.delete(e.key.slice(PREFIX.length));
    else return;
    redraw();
  });
}

/** Everything in the session as it is now has been seen. */
export function markAllSeen(doc: MindmapDocument): void {
  saveSeen(doc.id, seenAll(doc));
}
