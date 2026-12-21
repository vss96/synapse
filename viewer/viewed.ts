/**
 * "Viewed" marks on the files in the Changes tab, for reviewing what an agent changed: which files
 * you've checked, and which of those changed again since. Separate from what's been seen of a session
 * (seen.ts). Pure, so it is unit-tested without a DOM; the browser's storage is in viewed-store.ts.
 */

import { escXml } from "./dom.js";

/** Session ID → path → the file's latest touch when it was marked. Sessions are kept least recently marked first, as are each one's paths. */
export type Marks = Map<string, Map<string, string>>;

/** How many marks are kept over all sessions: about half a megabyte, well inside the browser's storage quota. */
export const MAX_MARKS = 5000;

export type Review = "unviewed" | "viewed" | "changed";

/**
 * Whether a file is still as it was when marked. `at` is the file's latest touch (`aggregateFiles`):
 * every later edit moves it forward, whichever node logs it, and a later read doesn't. It can move
 * back, when the node with the latest touch is removed, and that's no new change to review.
 */
export function reviewOf(marks: ReadonlyMap<string, string> | undefined, path: string, at: string): Review {
  const marked = marks?.get(path);
  if (marked === undefined) return "unviewed";
  return at.localeCompare(marked) > 0 ? "changed" : "viewed";
}

/** Mark a file viewed as of `at`, or unmark it without one. Past `max`, the session marked longest ago loses its marks first. */
export function setMark(marks: Marks, sessionId: string, path: string, at: string | undefined, max = MAX_MARKS): void {
  const files = marks.get(sessionId) ?? new Map<string, string>();
  // Taken out and put back, so both maps stay in the order things were last marked.
  marks.delete(sessionId);
  files.delete(path);
  if (at !== undefined) files.set(path, at);
  if (files.size) marks.set(sessionId, files);

  let excess = [...marks.values()].reduce((n, f) => n + f.size, 0) - max;
  for (const [id, oldest] of marks) {
    for (const key of oldest.keys()) {
      if (excess <= 0) return;
      oldest.delete(key);
      excess--;
    }
    if (oldest.size === 0) marks.delete(id);
  }
}

export const serializeMarks = (marks: Marks): string => JSON.stringify([...marks].map(([id, files]) => [id, [...files]]));

const isPair = (value: unknown): value is [string, unknown] => Array.isArray(value) && value.length === 2 && typeof value[0] === "string";

/** Reads stored marks back. Anything that isn't a mark is dropped. */
export function parseMarks(value: unknown): Marks {
  const marks: Marks = new Map();
  for (const session of Array.isArray(value) ? value.filter(isPair) : []) {
    const [id, entries] = session;
    const files = new Map<string, string>();
    for (const [path, at] of Array.isArray(entries) ? entries.filter(isPair) : []) {
      if (typeof at === "string" && !Number.isNaN(Date.parse(at))) files.set(path, at);
    }
    if (files.size) marks.set(id, files);
  }
  return marks;
}

/** The checkbox in a changed file's header. */
export function viewedBoxHtml(path: string, at: string, review: Review): string {
  const file = escXml(path);
  return `<label class="viewed-mark"><input type="checkbox" data-viewed="${file}" data-at="${escXml(at)}" data-focus="viewed:${file}" aria-label="${escXml(`Viewed ${path}`)}" ${review === "viewed" ? "checked" : ""}>Viewed</label>`;
}

/** The Changed Files title with how far the review is, and the toggle that leaves only what's left. */
export function changedHeadHtml(total: number, viewed: number, hideViewed: boolean): string {
  const progress = viewed ? ` · ${viewed} viewed` : "";
  const toggle =
    viewed || hideViewed
      ? `<button class="kind-filter hide-viewed ${hideViewed ? "active" : ""}" data-hide-viewed data-focus="hide-viewed" aria-pressed="${hideViewed}">Hide viewed</button>`
      : "";
  return `<div class="changed-head"><div class="section-title">Changed Files (${total})${progress} · newest first</div>${toggle}</div>`;
}
