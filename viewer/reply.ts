/**
 * The answer to a blocked task. The viewer can't message an agent, so it writes the message for you to
 * paste: which session and task, what the agent said it was waiting on, your answer, and what to do next.
 * Pure, so it is unit-tested without a DOM.
 */

import type { MindmapDocument, TaskNode } from "../src/model/schema.js";

/** Answers being written, by session and task. Kept in memory only: they end with the page. */
const drafts = new Map<string, string>();

/** Ids have no spaces, so no two sessions and tasks share a key. */
const draftKey = (mindmapId: string, nodeId: string): string => `${mindmapId} ${nodeId}`;

export function replyDraft(mindmapId: string, nodeId: string): string {
  return drafts.get(draftKey(mindmapId, nodeId)) ?? "";
}

export function setReplyDraft(mindmapId: string, nodeId: string, text: string): void {
  if (text) drafts.set(draftKey(mindmapId, nodeId), text);
  else drafts.delete(draftKey(mindmapId, nodeId));
}

/** An answer that's only white space says nothing. */
export const canReply = (answer: string): boolean => answer.trim() !== "";

/** Line and paragraph separators, controls, and the marks that reorder text on screen. */
const UNSEEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]+/gu;

/**
 * Characters that show nothing but that an agent still reads, so a whole sentence can hide in them. The
 * joiners and the two emoji variation selectors stay, because real words and emoji are written with them.
 */
const INVISIBLE = /(?![\u200c\u200d\ufe0e\ufe0f])\p{Default_Ignorable_Code_Point}/gu;

/** Text written by an agent as it looks on screen, on one line. */
const visible = (text: string): string => text.replace(UNSEEN, " ").replace(INVISIBLE, "");

/**
 * A title or label in quotes, on one line. The message is pasted as your own words, so text written by an
 * agent mustn't be able to end its quote or start a line that reads as yours.
 */
const named = (text: string): string => JSON.stringify(visible(text).trim());

/** The agent's notes, with every line marked as a quote. */
const quoted = (text: string): string =>
  text
    .split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/)
    .map((line) => `> ${visible(line)}`.trimEnd())
    .join("\n");

/** The message to paste to the agent. It reads the notes and label as they are now, not as when you started typing. */
export function replyMessage(doc: Pick<MindmapDocument, "id" | "title">, task: Pick<TaskNode, "id" | "label" | "notes">, answer: string): string {
  const notes = task.notes?.trim();
  return [
    `Here is my answer to a blocked task in the Synapse mindmap ${named(doc.title)} (mindmapId: ${doc.id}).`,
    `Task: ${named(task.label)} (nodeId: ${task.id})`,
    ...(notes ? [`What you were waiting on:\n${quoted(notes)}`] : []),
    `My answer:\n${answer.trim()}`,
    `Please call update_plan_status with mindmapId "${doc.id}", nodeId "${task.id}" and status "in_progress", then carry on with the task.`,
  ].join("\n\n");
}
