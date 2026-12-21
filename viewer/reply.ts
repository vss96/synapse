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

/** The marks that only say which way the text around them runs. Real right-to-left text is full of them. */
const DIRECTION_MARKS = /[\u061c\u200e\u200f]/g;

/** Line and paragraph separators, controls, and the characters that reorder text on screen. */
const UNSEEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]+/gu;

/** The flags of England, Scotland and Wales: a black flag, then the region spelled in tag characters. */
const FLAGS = ["gbeng", "gbsct", "gbwls"]
  .map((region) => `\\u{1f3f4}${[...region].map((c) => `\\u{${(0xe0000 + c.charCodeAt(0)).toString(16)}}`).join("")}\\u{e007f}`)
  .join("|");

/**
 * Characters that show nothing but that an agent still reads, so a whole sentence can hide in them. What
 * real words and emoji are written with stays ($1): the joiners, those three flags, and one variation
 * selector right after a character it can change. Plain Latin letters have no variants.
 */
const INVISIBLE = new RegExp(
  `(${FLAGS}|[\\u200c\\u200d]` +
    `|(?<=[\\p{L}\\p{N}\\p{P}\\p{S}])(?<![A-Za-z\\p{Default_Ignorable_Code_Point}])[\\ufe00-\\ufe0f]` +
    `|(?<=\\p{Ideographic})[\\u{e0100}-\\u{e01ef}]` +
    `|(?<=\\p{Script=Mongolian})(?<!\\p{Default_Ignorable_Code_Point})[\\u180b-\\u180d\\u180f])` +
    `|\\p{Default_Ignorable_Code_Point}`,
  "gu"
);

/** Text written by an agent as it looks on screen, on one line. */
const visible = (text: string): string => text.replace(DIRECTION_MARKS, "").replace(UNSEEN, " ").replace(INVISIBLE, "$1");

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

/**
 * The message to paste to the agent. It reads the task as it is now, not as when you started typing: one
 * that's no longer blocked has other notes, and mustn't be set back to in progress.
 */
export function replyMessage(doc: Pick<MindmapDocument, "id" | "title">, task: Pick<TaskNode, "id" | "label" | "notes" | "status">, answer: string): string {
  const notes = task.notes?.trim();
  const blocked = task.status === "blocked";
  return [
    `Here is my answer to a ${blocked ? "blocked " : ""}task in the Synapse mindmap ${named(doc.title)} (mindmapId: ${doc.id}).`,
    `Task: ${named(task.label)} (nodeId: ${task.id})`,
    ...(notes ? [`${blocked ? "What you were waiting on" : "The task's notes"}:\n${quoted(notes)}`] : []),
    `My answer:\n${answer.trim()}`,
    blocked
      ? `Please call update_plan_status with mindmapId "${doc.id}", nodeId "${task.id}" and status "in_progress", then carry on with the task.`
      : `The task is no longer marked blocked (it is ${task.status}), so take my answer into account where it still applies.`,
  ].join("\n\n");
}
