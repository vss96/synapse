/** What the viewer is showing right now. Modules read and change it, then call `render()`. */

import type { ChangeKind } from "../src/model/kinds.js";
import type { ActivityEntry, MindmapDocument, MindmapListItem, MindmapNode, NodeId, UnreadableMindmap } from "../src/model/schema.js";
import { kindOf, nodeChanges } from "./display.js";
import type { Editor } from "./editor-link.js";
import { ROOT, type ViewMode } from "./layout.js";
import { matchesQuery } from "./search.js";
import { seeNode, unseenEntries, unseenNodes } from "./seen.js";
import { saveSeen, seenOf } from "./seen-store.js";
import type { StatusFilter } from "./session-filter.js";
import { isOverviewHash, sessionIdFromHash } from "./session-link.js";

export const SIDEBAR_TABS = ["inspector", "files", "activity"] as const;
export type SidebarTab = (typeof SIDEBAR_TABS)[number];

export interface ViewerState {
  /** The server session that's open; "" when none is. */
  currentId: string;
  currentDoc: MindmapDocument | null;
  /** The name of the file on screen, when it came from disk rather than the server. */
  localFile: string | null;
  /** Plain string: it also comes from DOM data attributes; resolve it with nodeById. */
  selectedNodeId: string;
  highlightedFilePath: string | null;
  changeKindFilter: ChangeKind | null;
  activeTab: SidebarTab;
  viewMode: ViewMode;
  sessions: MindmapListItem[];
  unreadableSessions: UnreadableMindmap[];
  sessionQuery: string;
  sessionStatus: StatusFilter;
  /** The session list shows the archive instead of the working sessions. */
  showArchived: boolean;
  /** The session list is one list, newest first, instead of groups. */
  recentSessions: boolean;
  /** The text in the canvas's find box; matching cards are highlighted. */
  mapQuery: string;
  /** The path filter over the file list in the sidebar. */
  fileQuery: string;
  /** Whether auto-detected files are expanded in the sidebar. */
  showAutoFiles: boolean;
  /** Whether the Changes tab leaves out the files marked "Viewed". */
  hideViewed: boolean;
  /** How many rows of a file list are rendered. */
  fileLimit: number;
  /** Whether the Activity tab includes the watcher's entry for each file. */
  showFileEvents: boolean;
  /** Branches folded on the canvas in this session. */
  collapsed: Set<string>;
  /** The code editor that file links open in. */
  editor: Editor;
  /** The map is drawn as cards rather than neurons. */
  cards: boolean;
  /** The cards are laid out with the root in the middle, branches growing to both sides. */
  centered: boolean;
  /** A finished session's handoff is showing instead of its map. */
  handoff: boolean;
  /** The overview board of every session is showing instead of the open session's map. */
  overview: boolean;
}

/** Whether the handoff is what's on screen: the overview covers it as it does the map. */
export const handoffShown = (): boolean => state.handoff && !state.overview && state.currentDoc !== null;

/** File lists are rendered this many rows at a time: a session can have thousands. */
export const FILE_PAGE = 50;

export const state: ViewerState = {
  currentId: isOverviewHash(location.hash) ? "" : sessionIdFromHash(location.hash),
  currentDoc: null,
  localFile: null,
  selectedNodeId: ROOT,
  highlightedFilePath: null,
  changeKindFilter: null,
  activeTab: "inspector",
  viewMode: "all",
  sessions: [],
  unreadableSessions: [],
  sessionQuery: "",
  sessionStatus: "all",
  showArchived: false,
  recentSessions: false,
  mapQuery: "",
  fileQuery: "",
  showAutoFiles: false,
  hideViewed: false,
  fileLimit: FILE_PAGE,
  showFileEvents: false,
  collapsed: new Set(),
  editor: "vscode",
  cards: false,
  centered: false,
  handoff: false,
  overview: isOverviewHash(location.hash),
};

/** Back to an unfiltered first page, for a different list of files. */
export function resetFileList(): void {
  state.fileQuery = "";
  state.showAutoFiles = false;
  state.fileLimit = FILE_PAGE;
}

/** Back to the root with nothing highlighted, for a different mindmap. */
export function resetSelection(): void {
  state.selectedNodeId = ROOT;
  state.highlightedFilePath = null;
  state.changeKindFilter = null;
  resetFileList();
}

/** Select a card. A file highlight belongs to the card it was picked on, so it ends here. Picking a card sees it. */
export function selectNode(id: string): void {
  if (id !== state.selectedNodeId) resetFileList();
  state.selectedNodeId = id;
  state.highlightedFilePath = null;
  const doc = openSessionDoc();
  const node = doc ? nodeById(doc, id) : undefined;
  const seen = doc ? seenOf(doc.id) : undefined;
  if (!doc || !node || !seen) return;
  const next = seeNode(doc, seen, node);
  if (next !== seen) saveSeen(doc.id, next);
}

/**
 * The open session's map, if it's the one on screen. While another session loads, the previous map
 * stays up, and what's seen of one must not be measured or saved against the other.
 */
function openSessionDoc(): MindmapDocument | undefined {
  const doc = state.currentDoc;
  return doc && state.currentId && doc.id === state.currentId ? doc : undefined;
}

/** The open session's cards changed since you last saw them, oldest change first. None for a file from disk. */
export function unseenCards(): MindmapNode[] {
  const doc = openSessionDoc();
  const seen = doc ? seenOf(doc.id) : undefined;
  return doc && seen ? unseenNodes(doc, seen) : [];
}

/** The open session's activity logged since you last looked. */
export function unseenActivity(): ActivityEntry[] {
  const doc = openSessionDoc();
  const seen = doc ? seenOf(doc.id) : undefined;
  return doc && seen ? unseenEntries(doc, seen) : [];
}

let draw = () => {};

/** Set what `render()` runs; app.ts composes it, so the modules that call it needn't import each other. */
export function onRender(fn: () => void): void {
  draw = fn;
}

/** Redraw everything from `state`. */
export function render(): void {
  draw();
}

/** Looks up a node by an untrusted id (URL, DOM attribute). */
export function nodeById(doc: MindmapDocument, id: string): MindmapNode | undefined {
  // hasOwn has just checked that `id` is one of the document's NodeId keys.
  return Object.hasOwn(doc.nodes, id) ? doc.nodes[id as NodeId] : undefined;
}

/** Whether the node touched the file or logged the change kind picked in the sidebar, or matches the find box. */
export function isHighlighted(node: MindmapNode): boolean {
  return (
    (state.highlightedFilePath !== null && node.files.some((f) => f.path === state.highlightedFilePath)) ||
    (state.changeKindFilter !== null && nodeChanges(node).some((c) => kindOf(c) === state.changeKindFilter)) ||
    matchesQuery(node, state.mapQuery)
  );
}
