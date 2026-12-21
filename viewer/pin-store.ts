/** The pinned sessions (pins.ts), remembered in local storage. */

import { parsePins, withPin } from "./pins.js";

const KEY = "synapse.pins";

/** Read once: the list and the overview ask on every redraw. */
let cache: string[] | undefined;
/** The last save failed, so this tab's copy is ahead of what's stored. */
let unsaved = false;

/** The stored pins; undefined if storage is blocked or the record is damaged. */
function stored(): string[] | undefined {
  try {
    return parsePins(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return undefined;
  }
}

/** The pinned sessions' IDs, in the order they were pinned. */
export function pins(): readonly string[] {
  cache ??= stored() ?? [];
  return cache;
}

export function setPinned(sessionId: string, pinned: boolean): void {
  // Change what's stored now, so a pin made in another tab isn't lost.
  const before = (unsaved ? undefined : stored()) ?? pins();
  if (before.includes(sessionId) === pinned) {
    cache = [...before];
    return;
  }
  cache = withPin(before, sessionId, pinned);
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
    unsaved = false;
  } catch {
    unsaved = true; // Storage blocked or full: the pin lasts until the page is closed.
  }
}

/** Run `redraw` when another tab pins or unpins, after forgetting this tab's copy. */
export function onPinsElsewhere(redraw: () => void): void {
  window.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== KEY) return; // a null key: the other tab cleared storage
    cache = undefined;
    unsaved = false;
    redraw();
  });
}
