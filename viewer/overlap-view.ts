/** The warnings about files two sessions both changed: a line on a card or row, and a note on a file. */

import { checkoutOf, workspaceRelative } from "../src/model/changed-paths.js";
import type { FileTouch, MindmapDocument, MindmapListItem } from "../src/model/schema.js";
import { escXml } from "./dom.js";
import { findOverlaps, overlapText, type Overlap } from "./overlaps.js";
import { sessionHash } from "./session-link.js";
import { state } from "./state.js";

/** The warning line for each of the listed sessions, or "". Compared once for a whole redraw. */
export function overlapLines(items: readonly MindmapListItem[], nowMs: number): (id: string) => string {
  const overlaps = findOverlaps(items, nowMs);
  return (id) => {
    const said = overlapText(overlaps.get(id) ?? []);
    return said ? `<div class="overlap-line" title="${escXml(said.detail)}">⚠ ${escXml(said.text)}</div>` : "";
  };
}

/** The open session's overlaps. None for a file from disk, which isn't one of the server's sessions. */
function openOverlaps(): Overlap[] {
  return state.localFile === null ? (findOverlaps(state.sessions, Date.now()).get(state.currentId) ?? []) : [];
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
  const { prefix } = checkoutOf(workspace, item.repoPath);
  return (touch) => {
    const names = (touch.action === "rename" ? [touch.path, touch.previousPath] : [touch.path]).flatMap((p) => {
      const file = workspaceRelative(p, workspace);
      return file === undefined ? [] : [`${prefix}${file}`];
    });
    const links = overlaps
      .filter((o) => o.files.some((f) => names.includes(f)))
      .map(({ other }) => `<a href="${escXml(sessionHash(other.id))}" data-focus="overlap:${escXml(other.id)}:${escXml(touch.path)}">${escXml(other.title)}</a>`);
    return links.length ? `<div class="overlap-note">⚠ Also changed in ${links.join(", ")}</div>` : "";
  };
}
