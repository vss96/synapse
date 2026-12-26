/**
 * Prompts to paste to an agent about something a finished session left. The agent that did the work has
 * ended its turn, so each one says all another agent needs to pick it up. Pure, so it is unit-tested without a DOM.
 */

import type { HandoffPoint } from "../src/model/handoff.js";
import type { MindmapDocument } from "../src/model/schema.js";

export interface PromptSource {
  doc: MindmapDocument;
  /** Synapse's tools can read the session. Not for one opened from a file. */
  live: boolean;
  /** From the handoff the agent wrote, rather than put together from its map. */
  written: boolean;
}

function about(item: HandoffPoint, { doc, live }: PromptSource, said: string): string {
  const where = doc.workspacePath ? ` in ${doc.workspacePath}` : "";
  const step = item.nodeId && doc.nodes[item.nodeId]?.label;
  return [
    `An agent finished "${doc.title}"${where}. ${said}`,
    [`> ${item.text}`, item.insteadOf ? `> Instead of: ${item.insteadOf}` : "", ...(item.detail ?? "").split("\n").map((line) => (line.trim() ? `> ${line}` : ""))].filter(Boolean).join("\n"),
    step && step !== item.text ? `It's about the step "${step}".` : "",
    live ? `For the background, read the Synapse mindmap ${doc.id} with get_mindmap, if you have that tool.` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export const settlePrompt = (item: HandoffPoint, source: PromptSource): string =>
  `${about(item, source, source.written ? "It left this to settle before the work is merged:" : "It recorded this risk:")}\n\nCheck whether it's true, and tell me what you found, how you checked, and what you suggest. Don't change anything yet.`;

export const changePrompt = (item: HandoffPoint, source: PromptSource): string =>
  `${about(item, source, source.written ? "It made this choice without asking me:" : "It recorded this decision:")}\n\nI may want this done differently. Tell me what depends on it and what the alternatives would take, and wait for my answer before you change anything.`;
