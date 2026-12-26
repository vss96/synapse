/** The warnings about files two sessions both changed: a line on a card or row, and a note on a file. */

import { checkoutOf, placeOf, sessionRelative, worktreeRoots } from "../src/model/changed-paths.js";
import type { FileTouch, MindmapDocument, MindmapListItem } from "../src/model/schema.js";
import { escXml } from "./dom.js";
import { findOverlaps, overlapText, type Overlap } from "./overlaps.js";
import { sessionHash } from "./session-link.js";
import { state } from "./state.js";

/** A comparison is used again for this long, after which a session may have been quiet for too long to count. */
const COMPARED_FOR_MS = 30_000;

let compared: { items: readonly MindmapListItem[]; atMs: number; overlaps: Map<string, Overlap[]> } | undefined;

/**
 * `findOverlaps`, once per change to the list: it's redrawn on every key typed in its search box, and
 * comparing hundreds of busy sessions takes long enough to notice. Every change replaces `state.sessions`.
 */
export function overlapsAmong(items: readonly MindmapListItem[], nowMs: number): Map<string, Overlap[]> {
  if (compared?.items !== items || nowMs - compared.atMs >= COMPARED_FOR_MS) compared = { items, atMs: nowMs, overlaps: findOverlaps(items, nowMs) };
  return compared.overlaps;
}

/** A session's warning line, or "". With `among`, only about the other sessions it picks. */
export type OverlapLine = (id: string, among?: (otherId: string) => boolean) => string;

/** The warning line for each of the listed sessions. */
export function overlapLines(items: readonly MindmapListItem[], nowMs: number): OverlapLine {
  const overlaps = overlapsAmong(items, nowMs);
  return (id, among = () => true) => {
    const said = overlapText((overlaps.get(id) ?? []).filter((o) => among(o.other.id)));
    return said ? `<div class="overlap-line" title="${escXml(said.detail)}">⚠ ${escXml(said.text)}</div>` : "";
  };
}

/** The open session's overlaps. None for a file from disk, which isn't one of the server's sessions. */
function openOverlaps(): Overlap[] {
  return state.localFile === null ? (overlapsAmong(state.sessions, Date.now()).get(state.currentId) ?? []) : [];
}

const signature = (overlaps: readonly Overlap[]): string => JSON.stringify(overlaps.map((o) => [o.other.id, o.other.title, o.files]));

/** What the file notes last drawn were made from. */
let drawn = signature([]);

/** Whether the file notes on screen no longer match the session list. */
export const overlapNotesStale = (): boolean => signature(openOverlaps()) !== drawn;

/** For each of the open session's changed files, a note linking the other sessions that changed it, or "". */
export function overlapNotes(doc: MindmapDocument): (touch: FileTouch) => string {
  const overlaps = openOverlaps();
  drawn = signature(overlaps);
  const item = state.sessions.find((s) => s.id === doc.id);
  const workspace = item?.workspacePath;
  if (!workspace || overlaps.length === 0) return () => "";
  const checkout = checkoutOf(workspace, item.repoPath, item.checkout);
  const others = state.sessions.flatMap((s) => (s.workspacePath ? [checkoutOf(s.workspacePath, s.repoPath, s.checkout)] : []));
  const roots = worktreeRoots([checkout, ...others]);
  return (touch) => {
    const names = (touch.action === "rename" ? [touch.path, touch.previousPath] : [touch.path]).flatMap((p) => {
      const file = sessionRelative(p, workspace, item.checkout);
      return (file !== undefined && placeOf(file, checkout, roots)?.path) || [];
    });
    const links = overlaps
      .filter((o) => o.files.some((f) => names.includes(f)))
      .map(({ other }) => `<a href="${escXml(sessionHash(other.id))}" data-focus="overlap:${escXml(other.id)}:${escXml(touch.path)}">${escXml(other.title)}</a>`);
    return links.length ? `<div class="overlap-note">⚠ Also changed in ${links.join(", ")}</div>` : "";
  };
}
