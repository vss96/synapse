/** The part of a session's plan the overview board draws: where the agent is, and the steps around it. Pure. */

import { isTask } from "./kinds.js";
import type { BoardSteps, MindmapDocument, MindmapNode, TaskNode } from "./schema.js";

/** About how many steps the board draws for one session; the rest are counted. */
export const MAX_BOARD_STEPS = 4;
const MAX_LABEL = 120;

/** Every task, in the plan's order: a task comes before the tasks nested in it. */
export function tasksInOrder(doc: MindmapDocument): TaskNode[] {
  const visit = (node: MindmapNode | undefined): TaskNode[] =>
    node ? [...(isTask(node) ? [node] : []), ...node.children.flatMap((id) => visit(doc.nodes[id]))] : [];
  return visit(Object.values(doc.nodes).find((n) => n.type === "root"));
}

/** The most recently updated task with this status. Of several updated at once, the first in the plan. */
export const latestWithStatus = (tasks: readonly TaskNode[], status: TaskNode["status"]) =>
  tasks.filter((t) => t.status === status).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];

/** The step the session is at: what it's blocked on, else what it's doing, else what's next, else its last. */
export function currentStep(tasks: readonly TaskNode[]): TaskNode | undefined {
  return latestWithStatus(tasks, "blocked") ?? latestWithStatus(tasks, "in_progress") ?? tasks.find((t) => t.status === "planned") ?? tasks.at(-1);
}

/** Undefined for a session with no tasks. */
export function boardSteps(doc: MindmapDocument): BoardSteps | undefined {
  const tasks = tasksInOrder(doc);
  const current = currentStep(tasks);
  if (!current) return undefined;
  const at = tasks.indexOf(current);
  // One step before the current one, and more only where there's nothing after it to show instead.
  let from = Math.max(0, Math.min(at - 1, tasks.length - MAX_BOARD_STEPS));
  let to = Math.min(tasks.length, from + MAX_BOARD_STEPS);
  // A count of one takes as much room as the step it stands for.
  if (from === 1) from = 0;
  if (to === tasks.length - 1) to++;
  const shown = tasks.slice(from, to);
  return {
    earlier: from,
    shown: shown.map(({ id, label, status, updatedAt }) => ({ id, label: label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1)}…` : label, status, updatedAt })),
    current: current.id,
    later: tasks.length - to,
  };
}

/** Whether a mindmap's work is done: it has tasks and all are completed. With no tasks, it hasn't started. */
export function isFinished(doc: MindmapDocument): boolean {
  const tasks = Object.values(doc.nodes).filter(isTask);
  return tasks.length > 0 && tasks.every((n) => n.status === "completed");
}
