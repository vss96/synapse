/**
 * What you've already seen of a session, so the viewer can point out what changed since you last
 * looked: the cards updated since then, and the sessions that changed while you were elsewhere.
 * Pure, so it is unit-tested without a DOM; the browser's storage is in seen-store.ts.
 */

import type { MindmapDocument, MindmapListItem, MindmapNode } from "../src/model/schema.js";

export interface Seen {
  /** Everything updated up to this time has been seen. */
  at: string;
  /** Cards seen one by one since `at`: node ID → the card's `updatedAt` when it was seen. */
  nodes: Record<string, string>;
}

const isNewer = (time: string, than: string) => time.localeCompare(than) > 0;

/**
 * Nothing in the session is new: everything it holds now has been seen. The newest card counts too: a
 * card's time can come from the file it touched, which isn't always older than the session's.
 */
export function seenAll(doc: MindmapDocument): Seen {
  const at = Object.values(doc.nodes).reduce((latest, n) => (isNewer(n.updatedAt, latest) ? n.updatedAt : latest), doc.updatedAt);
  return { at, nodes: {} };
}

/** When the card was last seen as it was: on its own, or with everything else. */
function seenSince(seen: Seen, node: MindmapNode): string {
  const own = seen.nodes[node.id];
  return own !== undefined && isNewer(own, seen.at) ? own : seen.at;
}

/** Cards changed since they were last seen, oldest change first: the order to catch up in. */
export function unseenNodes(doc: MindmapDocument, seen: Seen): MindmapNode[] {
  return Object.values(doc.nodes)
    .filter((n) => n.type !== "root" && isNewer(n.updatedAt, seenSince(seen, n)))
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
}

/** `seen` with this card seen as it is now. Once no card is left to see, it all folds into `at`. */
export function seeNode(doc: MindmapDocument, seen: Seen, node: MindmapNode): Seen {
  if (!isNewer(node.updatedAt, seen.at)) return seen;
  const next = { at: seen.at, nodes: { ...seen.nodes, [node.id]: node.updatedAt } };
  return unseenNodes(doc, next).length === 0 ? seenAll(doc) : next;
}

/** Whether a session changed after you last saw it. Sessions you've never opened don't count: all of it would be new. */
export const changedSince = (s: MindmapListItem, seen: Seen | undefined): boolean => seen !== undefined && isNewer(s.updatedAt, seen.at);

/** Reads a stored record back, or nothing for one that isn't valid. */
export function parseSeen(value: unknown): Seen | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const at: unknown = Reflect.get(value, "at");
  const nodes: unknown = Reflect.get(value, "nodes");
  if (typeof at !== "string") return undefined;
  const entries = typeof nodes === "object" && nodes !== null ? Object.entries(nodes) : [];
  return { at, nodes: Object.fromEntries(entries.filter((e): e is [string, string] => typeof e[1] === "string")) };
}
