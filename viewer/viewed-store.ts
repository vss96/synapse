/** The "Viewed" marks (viewed.ts), remembered per session in local storage. */

import type { MindmapDocument } from "../src/model/schema.js";
import { state } from "./state.js";
import { parseMarks, serializeMarks, setMark, type Marks } from "./viewed.js";

const KEY = "synapse.viewed";

let cache: Marks | undefined;
/** Storage refused the last write, so this page's copy is ahead of it. */
let unsaved = false;

/**
 * Marks on files opened from disk, kept with the document: they aren't a session's, even when the file
 * is a copy of one, so they're never stored and go when the file is opened again.
 */
const fromDisk = new WeakMap<MindmapDocument, Marks>();

function diskMarks(doc: MindmapDocument): Marks | undefined {
  let marks = fromDisk.get(doc);
  if (!marks && state.localFile !== null) fromDisk.set(doc, (marks = new Map()));
  return marks;
}

function stored(): Marks {
  try {
    return parseMarks(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return new Map(); // storage blocked or a damaged record: nothing is marked
  }
}

/** The files marked in this mindmap: path → the file's latest touch when it was marked. */
export function viewedIn(doc: MindmapDocument): ReadonlyMap<string, string> | undefined {
  return (diskMarks(doc) ?? (cache ??= stored())).get(doc.id);
}

/** Mark a file viewed as of `at`, or unmark it without one. */
export function setViewed(doc: MindmapDocument, path: string, at: string | undefined): void {
  const local = diskMarks(doc);
  if (local) return setMark(local, doc.id, path, at);
  // Applied to what's stored now, so marks another tab has made since aren't written over.
  cache = unsaved && cache ? cache : stored();
  setMark(cache, doc.id, path, at);
  try {
    localStorage.setItem(KEY, serializeMarks(cache));
    unsaved = false;
  } catch {
    unsaved = true; // storage blocked or full: the marks last until the page is closed
  }
}

/** Run `redraw` when another tab changes the marks. */
export function onViewedElsewhere(redraw: () => void): void {
  window.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== KEY) return;
    cache = undefined;
    unsaved = false;
    redraw();
  });
}
