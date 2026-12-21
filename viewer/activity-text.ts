/** Taking apart the activity log's messages for display. Pure, so it is unit-tested without a DOM. */

import { isFileAction, type FileAction } from "../src/model/kinds.js";
import type { ActivityEntry } from "../src/model/schema.js";

export interface FileLogText {
  action: FileAction;
  /** The path, its lines, the change counts and the summary. */
  text: string;
  /** The card it was logged on, when the message ends by naming it. */
  on?: string;
}

/**
 * The parts of a log_file_touch message, `[MODIFY] a.ts:1-9 (2 add) — why (on "Card")`, or null for any
 * other entry. `label` is the card's label now: summaries and labels are free text, so only an ending
 * that names this very card is taken off. A card renamed since keeps the message's own ending.
 */
export function fileLogText(entry: ActivityEntry, label?: string): FileLogText | null {
  const match = entry.file === undefined ? null : /^\[([A-Z]+)\] ([^]+)$/.exec(entry.message);
  const action = match?.[1]?.toLowerCase();
  const text = match?.[2];
  if (action === undefined || text === undefined || !isFileAction(action)) return null;
  const ending = ` (on "${label}")`;
  if (label === undefined || !text.endsWith(ending)) return { action, text };
  return { action, text: text.slice(0, -ending.length), on: label };
}
