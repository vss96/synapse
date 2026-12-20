/**
 * Where a session stands, for the top of its Inspector: what's blocked, what the agent is doing, and
 * the task it will most likely pick up next. Pure, so it is unit-tested without a DOM.
 */

import { isTask } from "../src/model/kinds.js";
import type { MindmapDocument, MindmapNode, TaskNode } from "../src/model/schema.js";
import { ROOT, subtree } from "./layout.js";

export interface NowNext {
  /** Blocked tasks, most recently changed first. */
  blocked: TaskNode[];
  /** Tasks in progress, most recently changed first. */
  working: TaskNode[];
  /**
   * The first planned step (a task with no tasks below it) in outline order, or the first planned task
   * when no planned step exists. Tasks in progress or blocked elsewhere don't change it.
   */
  next?: TaskNode;
  /** Every task is completed. */
  done: boolean;
}

const newestFirst = (a: MindmapNode, b: MindmapNode) => b.updatedAt.localeCompare(a.updatedAt);

/**
 * Tasks in `status` with no task below them in the same status. A phase is in progress because one of
 * its steps is, and listing both would only say the same thing twice.
 */
function deepest(doc: MindmapDocument, tasks: readonly TaskNode[], status: TaskNode["status"]): TaskNode[] {
  return tasks.filter((t) => !subtree(doc, t).some((n) => n.id !== t.id && isTask(n) && n.status === status));
}

/** A task with no tasks below it: the steps a plan is actually done in. */
const isStep = (doc: MindmapDocument, task: TaskNode) => !subtree(doc, task).some((n) => n.id !== task.id && isTask(n));

export function nowNext(doc: MindmapDocument): NowNext {
  const root = doc.nodes[ROOT];
  // Outline order: a card, then its children, top to bottom, as the plan reads.
  const outline = (root ? subtree(doc, root) : []).filter(isTask);
  const withStatus = (status: TaskNode["status"]) => outline.filter((t) => t.status === status);
  const blocked = deepest(doc, withStatus("blocked"), "blocked").sort(newestFirst);
  const working = deepest(doc, withStatus("in_progress"), "in_progress").sort(newestFirst);
  const planned = withStatus("planned");
  const next = planned.find((t) => isStep(doc, t)) ?? planned[0];
  return { blocked, working, next, done: outline.length > 0 && outline.every((t) => t.status === "completed") };
}
