/**
 * The mindmap data model as zod schemas: the single source of the TypeScript types and of the
 * checks applied wherever data enters the system (disk, MCP tools, HTTP).
 */

import { nanoid } from "nanoid";
import { z } from "zod";
import {
  ANNOTATION_TYPES,
  CHANGE_KINDS,
  CONCEPT_TYPES,
  FILE_ACTIONS,
  LINK_STYLES,
  TASK_STATUSES,
  TASK_TYPES,
} from "./kinds.js";

/* ------------------------------------------------------------------ */
/*  Identifiers and timestamps                                         */
/* ------------------------------------------------------------------ */

// Ids end up in file names and HTML attributes, so they are restricted to nanoid's alphabet.
const idString = z.string().regex(/^[A-Za-z0-9_-]+$/, "Ids may only contain letters, digits, _ and -");

export const MindmapId = idString.brand<"MindmapId">();
export type MindmapId = z.infer<typeof MindmapId>;
export const NodeId = idString.brand<"NodeId">();
export type NodeId = z.infer<typeof NodeId>;
export const LinkId = idString.brand<"LinkId">();
export type LinkId = z.infer<typeof LinkId>;

export const Timestamp = z.iso.datetime().brand<"Timestamp">();
export type Timestamp = z.infer<typeof Timestamp>;

export const ROOT_ID = NodeId.parse("root");

export const newMindmapId = (): MindmapId => MindmapId.parse(`mm_${nanoid(8)}`);
export const newNodeId = (): NodeId => NodeId.parse(`n_${nanoid(6)}`);
export const newLinkId = (): LinkId => LinkId.parse(`l_${nanoid(6)}`);
export const now = (): Timestamp => Timestamp.parse(new Date().toISOString());

const Text = z.string().trim().min(1);

/* ------------------------------------------------------------------ */
/*  Symbol-level changes and file touches                              */
/* ------------------------------------------------------------------ */

const ChangeFields = { symbol: Text, detail: z.string().optional() };

/** A change to one symbol. Renames always know the previous name. */
export const CodeChange = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(CHANGE_KINDS).exclude(["rename"]), ...ChangeFields }),
  z.object({ kind: z.literal("rename"), previousSymbol: Text, ...ChangeFields }),
]);
export type CodeChange = z.infer<typeof CodeChange>;

const TouchFields = {
  /** File path, relative to the workspace or absolute. */
  path: Text,
  /** Line range, e.g. "12-48". */
  lines: z.string().optional(),
  /** Symbols touched (functions, classes, types). */
  symbols: z.array(z.string()).optional(),
  summary: z.string().optional(),
  timestamp: Timestamp,
  /** What found this touch, when it wasn't an agent logging it. See `isAutoDetected` for older mindmaps. */
  source: z.enum(["watcher", "git"]).optional(),
};

/** Defaults to none: mindmaps written by early versions have edits without the field. */
const Changes = z.array(CodeChange).default([]);

/** A file the agent touched. Reads carry no changes; renames always know the previous path. */
export const FileTouch = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), ...TouchFields }),
  z.object({
    action: z.enum(FILE_ACTIONS).exclude(["read", "rename"]),
    changes: Changes,
    ...TouchFields,
  }),
  z.object({ action: z.literal("rename"), previousPath: Text, changes: Changes, ...TouchFields }),
]);
export type FileTouch = z.infer<typeof FileTouch>;
export type EditTouch = Exclude<FileTouch, { action: "read" }>;

/* ------------------------------------------------------------------ */
/*  Nodes                                                              */
/* ------------------------------------------------------------------ */

const NodeFields = {
  id: NodeId,
  label: Text,
  notes: z.string().optional(),
  files: z.array(FileTouch),
  children: z.array(NodeId),
  updatedAt: Timestamp,
};

export const RootNode = z.object({ type: z.literal("root"), parent: z.null(), ...NodeFields });
/** Plan work items: the only nodes with a status. */
export const TaskNode = z.object({
  type: z.enum(TASK_TYPES),
  status: z.enum(TASK_STATUSES),
  parent: NodeId,
  ...NodeFields,
});
export const AnnotationNode = z.object({ type: z.enum(ANNOTATION_TYPES), parent: NodeId, ...NodeFields });
/** The agent's mental model of the code (HLD): described, never completed. */
export const ConceptNode = z.object({ type: z.enum(CONCEPT_TYPES), parent: NodeId, ...NodeFields });

export const MindmapNode = z.discriminatedUnion("type", [RootNode, TaskNode, AnnotationNode, ConceptNode]);
export type RootNode = z.infer<typeof RootNode>;
export type TaskNode = z.infer<typeof TaskNode>;
export type AnnotationNode = z.infer<typeof AnnotationNode>;
export type ConceptNode = z.infer<typeof ConceptNode>;
export type MindmapNode = z.infer<typeof MindmapNode>;
export type ChildNode = Exclude<MindmapNode, RootNode>;

/* ------------------------------------------------------------------ */
/*  Links, activity and the document                                   */
/* ------------------------------------------------------------------ */

/** A directed concept or flow relationship, e.g. "calls", "streams SSE to". */
export const MindmapLink = z.object({
  id: LinkId,
  from: NodeId,
  to: NodeId,
  label: Text,
  style: z.enum(LINK_STYLES),
  notes: z.string().optional(),
});
export type MindmapLink = z.infer<typeof MindmapLink>;

export const ActivityEntry = z.object({
  timestamp: Timestamp,
  message: z.string(),
  /** May refer to a node that has since been removed. */
  nodeId: NodeId.optional(),
  file: z.string().optional(),
  /** The status the entry's task was set to, when the entry records a status change. */
  status: z.enum(TASK_STATUSES).optional(),
  /** The nodes a removal took off the map, the removed node and everything under it. */
  removedIds: z.array(NodeId).optional(),
});
export type ActivityEntry = z.infer<typeof ActivityEntry>;

/** What the agent says about its finished work, for whoever reviews and merges it (see handoff.ts). Its own claims: nothing checks them. */
export const Handoff = z.object({
  writtenAt: Timestamp,
  outcome: Text,
  /** What a person has to decide, do or check before the work is merged. */
  toSettle: z.array(z.object({ text: Text, detail: z.string().optional(), /** May refer to a node that has since been removed. */ nodeId: NodeId.optional() })),
  /** What the agent decided that the user might have decided differently. */
  choices: z.array(z.object({ text: Text, insteadOf: z.string().optional(), detail: z.string().optional(), nodeId: NodeId.optional() })),
  readFirst: z.array(z.object({ path: Text, why: z.string().optional() })),
  /** Tasks started after it was written, which it can't cover. Kept here because the activity log drops its oldest entries. */
  startedSince: z.array(NodeId).optional(),
});
export type Handoff = z.infer<typeof Handoff>;

/**
 * Structural rules the types alone can't express: one root, every node reachable from it,
 * parent and child pointers agreeing, and links between existing nodes.
 */
function checkTree(doc: { nodes: Record<NodeId, MindmapNode>; links: MindmapLink[] }, ctx: z.RefinementCtx): void {
  const issue = (message: string, path: PropertyKey[]) => ctx.addIssue({ code: "custom", message, path });
  const { nodes } = doc;

  // Object.entries and Object.keys widen keys to string; the keys of `nodes` are NodeIds.
  for (const [key, node] of Object.entries(nodes) as [NodeId, MindmapNode][]) {
    if (node.id !== key) issue(`Node stored under "${key}" has id "${node.id}"`, ["nodes", key, "id"]);
    if (node.type === "root" && key !== ROOT_ID) issue(`Only "${ROOT_ID}" may be the root`, ["nodes", key, "type"]);
    if (node.type !== "root") {
      const parent = nodes[node.parent];
      if (!parent) issue(`Parent "${node.parent}" does not exist`, ["nodes", key, "parent"]);
      else if (!parent.children.includes(key)) issue(`Parent "${node.parent}" does not list it as a child`, ["nodes", key, "parent"]);
    }
    const seen = new Set<NodeId>();
    for (const child of node.children) {
      if (seen.has(child)) issue(`Child "${child}" is listed twice`, ["nodes", key, "children"]);
      seen.add(child);
      if (nodes[child]?.parent !== key) issue(`Child "${child}" does not point back to "${key}"`, ["nodes", key, "children"]);
    }
  }

  const root = nodes[ROOT_ID];
  if (root?.type !== "root") {
    issue(`Node "${ROOT_ID}" must exist and be the root`, ["nodes", ROOT_ID]);
  } else {
    const reachable = new Set<NodeId>();
    const queue: NodeId[] = [ROOT_ID];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (reachable.has(id)) continue;
      reachable.add(id);
      queue.push(...(nodes[id]?.children ?? []));
    }
    for (const key of Object.keys(nodes) as NodeId[]) {
      if (!reachable.has(key)) issue(`Node "${key}" is not reachable from the root`, ["nodes", key]);
    }
  }

  doc.links.forEach((link, i) => {
    if (!nodes[link.from]) issue(`Link source "${link.from}" does not exist`, ["links", i, "from"]);
    if (!nodes[link.to]) issue(`Link target "${link.to}" does not exist`, ["links", i, "to"]);
  });
}

/**
 * The git working tree a workspace is in, as git reports it, so that sessions can be compared by it: a
 * workspace's own path doesn't say where its tree begins, and may reach it through a symlink.
 */
export const Checkout = z.object({
  /** The tree's top folder, as a real path. */
  root: z.string().min(1),
  /** The workspace's folder in the tree: "" or ending in "/". */
  prefix: z.string(),
  /** The repository's other worktrees inside this tree, relative to `root`, when this was asked. */
  nested: z.array(z.string().min(1)).optional(),
});
export type Checkout = z.infer<typeof Checkout>;

export const MindmapDocument = z
  .object({
    id: MindmapId,
    title: Text,
    /** Workspace / repository root used for git and file tracking. */
    workspacePath: z.string().optional(),
    /** The repository's main checkout, the same for all of its worktrees. Kept because a worktree may be deleted. */
    repoPath: z.string().optional(),
    /** Absent outside a repository, and on mindmaps saved before it was recorded. */
    checkout: Checkout.optional(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
    /** Set when the session is archived in the viewer; archived sessions are listed separately. */
    archivedAt: Timestamp.optional(),
    nodes: z.record(NodeId, MindmapNode),
    links: z.array(MindmapLink),
    /** Replaced each time the agent writes one. Absent if it never did. */
    handoff: Handoff.optional(),
    /** Newest first, capped at 100 entries (see `recordActivity`). */
    activityLog: z.array(ActivityEntry).max(100),
  })
  .superRefine(checkTree);
export type MindmapDocument = z.infer<typeof MindmapDocument>;

/* ------------------------------------------------------------------ */
/*  Questions for the user                                             */
/* ------------------------------------------------------------------ */

/** The longest question a tool takes, and the longest answer the viewer sends back. */
export const MAX_QUESTION_LENGTH = 4000;
export const MAX_ANSWER_LENGTH = 10_000;

export const QuestionId = idString.brand<"QuestionId">();
export type QuestionId = z.infer<typeof QuestionId>;
export const newQuestionId = (): QuestionId => QuestionId.parse(`q_${nanoid(10)}`);

/** A question an agent is waiting on, kept beside its mindmap while it's asked (see questions.ts). */
export const Question = z.object({
  id: QuestionId,
  text: Text,
  /** The MCP server waiting, while one of its tool calls is, and which call asked last. */
  pid: z.number().int().optional(),
  call: z.string(),
  /** When nobody is waiting any more, unless another call extends it. */
  until: Timestamp,
  /** Sent by the viewer, and not necessarily collected yet. */
  answer: z.string().max(MAX_ANSWER_LENGTH).optional(),
  /** Set when a tool call returned the answer to the agent. */
  deliveredAt: Timestamp.optional(),
  /** The task's last question whose answer was delivered, so a page that missed that can still tell. */
  previous: QuestionId.optional(),
});
export type Question = z.infer<typeof Question>;

export const Questions = z.record(NodeId, Question);
export type Questions = z.infer<typeof Questions>;

/** Where a question stands. "missed": the wait ended without an answer reaching the agent. */
export type QuestionState = "open" | "sent" | "delivered" | "missed";

/** What the viewer's pages are told about a question, by node ID. */
export type QuestionViews = Record<string, { id: string; text: string; state: QuestionState; previous?: string }>;

/** One step of a session's plan, as the overview board draws it. */
export interface BoardStep {
  id: NodeId;
  label: string;
  status: TaskNode["status"];
  updatedAt: string;
}

/** The steps around the one a session is at, in the plan's order (see board-steps.ts). */
export interface BoardSteps {
  /** How many steps come before the ones shown, and how many after. */
  earlier: number;
  later: number;
  shown: BoardStep[];
  current: NodeId;
}

/** How much a finished session left for you, as the board and the session list say it. */
export interface HandoffCounts {
  /** The agent wrote a handoff. Without one, `settle` counts the risks it recorded and `notes` its other notes. */
  written: boolean;
  settle: number;
  notes: number;
}

/** Summary of a stored mindmap, as listed by the store and the viewer's session list. */
export interface MindmapListItem {
  id: MindmapId;
  title: string;
  updatedAt: string;
  createdAt: string;
  workspacePath?: string;
  repoPath?: string;
  archivedAt?: string;
  nodeCount: number;
  completedTasks: number;
  totalTasks: number;
  blockedTasks: number;
  /** Label of the most recently updated in-progress task. */
  activeTask?: string;
  /** Label of the most recently updated blocked task. */
  blockedTask?: string;
  /** That blocked task's notes, usually why it's blocked: whole, up to the longest question a tool takes. */
  blockedNote?: string;
  /** The steps the overview board draws. Not for a session without tasks. */
  steps?: BoardSteps;
  /** Only for a finished session that left something to look at. */
  handoff?: HandoffCounts;
  /** The newest activity entry's message, cut to a bounded length. */
  lastActivity?: string;
  fileCount: number;
  /** How many of those files an agent logged, rather than the workspace watcher picking them up. */
  loggedFileCount: number;
  /** Node labels and notes, cut to a bounded length, for finding a session by what's in it. */
  searchText: string;
  /** Files an agent logged as changed, relative to the workspace, bounded (see `changedPaths`). Not for archived sessions. */
  changedPaths?: string[];
  /** Files changed according only to the workspace watcher or a git sync; listed like `changedPaths`. */
  detectedPaths?: string[];
  /** Where those paths are: only sent along with them. */
  checkout?: Checkout;
}

/** A mindmap file that exists but can't be loaded. `id` comes from the file name; the contents can't be trusted. */
export interface UnreadableMindmap {
  id: string;
  error: string;
}

/** Everything in the data directory. */
export interface MindmapList {
  mindmaps: MindmapListItem[];
  unreadable: UnreadableMindmap[];
}
