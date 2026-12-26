/**
 * What a finished session leaves for the person taking over its work: what to settle before merging, what
 * the agent chose without asking, and which files to read first. From the handoff the agent wrote or, without
 * one, from what it noted along the way. The browser imports this, so it has no runtime dependencies
 * beyond kinds.ts, file-stats.ts and changed-paths.ts.
 */

import { sessionRelative } from "./changed-paths.js";
import { aggregateFiles, type AggregatedFile } from "./file-stats.js";
import { isTask } from "./kinds.js";
import type { ChildNode, HandoffCounts, MindmapDocument, MindmapNode, NodeId } from "./schema.js";

export interface HandoffPoint {
  text: string;
  detail?: string;
  /** What the agent did not choose, or had chosen before. */
  insteadOf?: string;
  /** The card it's about, if that's still on the map. */
  nodeId?: NodeId;
}

export interface FileToRead {
  path: string;
  why?: string;
  /** The logged file it names. Missing if the agent never logged one. */
  file?: AggregatedFile;
}

export interface HandoffView {
  /** The agent wrote a handoff, rather than this being pieced together from its notes. */
  written: boolean;
  outcome?: string;
  /** Steps started after the handoff was written, which it can't cover. */
  startedSince: string[];
  settle: HandoffPoint[];
  choices: HandoffPoint[];
  /** Everything else it noted on the map, so that nothing it wrote down is only in a card. */
  notes: (HandoffPoint & { nodeId: NodeId; type: ChildNode["type"] })[];
  readFirst: FileToRead[];
  /** The other files it changed. */
  otherFiles: string[];
}

/** How many files to suggest reading when the agent didn't say. */
const SUGGESTED_FILES = 3;

/** The nodes in the plan's order, without the root. */
function inOrder(doc: MindmapDocument): ChildNode[] {
  const visit = (node: MindmapNode | undefined): ChildNode[] =>
    node ? [...(node.type === "root" ? [] : [node]), ...node.children.flatMap((id) => visit(doc.nodes[id]))] : [];
  return visit(Object.values(doc.nodes).find((n) => n.type === "root"));
}

const point = (node: ChildNode) => ({ text: node.label, ...(node.notes ? { detail: node.notes } : {}), nodeId: node.id, type: node.type });

/** Logged files before those only the watcher saw, then the most changed. */
const byChanges = (a: AggregatedFile, b: AggregatedFile) => Number(a.autoDetected) - Number(b.autoDetected) || b.changes.length - a.changes.length || a.touch.path.localeCompare(b.touch.path);

export function handoffOf(doc: MindmapDocument): HandoffView {
  const { handoff } = doc;
  const nodes = inOrder(doc);
  const onMap = <T extends { nodeId?: NodeId }>(item: T): T => (item.nodeId && !Object.hasOwn(doc.nodes, item.nodeId) ? { ...item, nodeId: undefined } : item);

  const risks = nodes.filter((n) => n.type === "risk").map(point);
  const decisions = nodes.filter((n) => n.type === "decision").map(point);
  // A note is all label; on any other card only what's written under the label is new.
  const others = nodes.filter((n) => n.type === "note" || ((isTask(n) || n.type === "hypothesis") && n.notes)).map(point);

  // Files can be logged on the root too. One the agent names may be one it only read, and either path may be absolute.
  const files = [...aggregateFiles(Object.values(doc.nodes)).values()];
  const placed = (path: string) => sessionRelative(path, doc.workspacePath, doc.checkout) ?? path;
  const changed = files.filter((f) => f.touch.action !== "read").sort(byChanges);
  const named = handoff?.readFirst ?? [];
  const readFirst: FileToRead[] = named.length
    ? named.map((item) => ({ ...item, file: files.find((f) => placed(f.touch.path) === placed(item.path)) }))
    : changed
        .filter((f) => f.touch.action !== "delete")
        .slice(0, SUGGESTED_FILES)
        .map((file) => ({ path: file.touch.path, why: file.autoDetected ? undefined : file.touch.summary, file }));
  const listed = new Set(readFirst.map((f) => f.file));

  return {
    written: handoff !== undefined,
    outcome: handoff?.outcome,
    startedSince: (handoff?.startedSince ?? []).flatMap((id) => (Object.hasOwn(doc.nodes, id) && doc.nodes[id]?.label) || []),
    settle: handoff ? handoff.toSettle.map(onMap) : risks,
    choices: handoff ? handoff.choices.map(onMap) : decisions,
    notes: handoff ? [...risks, ...decisions, ...others] : others,
    readFirst,
    otherFiles: changed.filter((f) => !listed.has(f)).map((f) => f.touch.path),
  };
}

/** For the session list. Undefined when the session left nothing to look at. */
export function handoffCounts(doc: MindmapDocument): HandoffCounts | undefined {
  const { written, settle, notes } = handoffOf(doc);
  return settle.length || (!written && notes.length) ? { written, settle: settle.length, notes: notes.length } : undefined;
}
