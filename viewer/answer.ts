/**
 * What the answer box knows: which questions agents are waiting on (as the server says), what you've typed,
 * and what became of what you sent. Nothing here claims more than the server has said. In memory only.
 * Pure, so it is unit-tested without a DOM.
 */

import type { QuestionViews } from "../src/model/schema.js";

export type AnswerStatus =
  /** An agent is waiting, and you can send. */
  | "open"
  /** Waiting on a new question, after an answer of yours didn't arrive. */
  | "resend"
  | "sending"
  /** Stored for the agent, which hasn't collected it yet. */
  | "sent"
  /** Sent, and the server can't be asked what happened next. */
  | "unknown"
  | "delivered"
  /** The agent stopped waiting before collecting it. */
  | "missed"
  /** Another answer got there first: from another page, say. */
  | "taken"
  /** Nobody is waiting. */
  | "idle";

/** What an answer box says about itself. */
export const ANSWER_NOTES: Record<AnswerStatus, string> = {
  open: "The agent is waiting for your answer.",
  resend: "Your earlier answer did not reach the agent. It's waiting again, so you can send it now.",
  sending: "Sending…",
  sent: "Sent. Waiting for the agent to collect it.",
  unknown: "Sent, but the viewer server is out of reach, so whether the agent collected it isn't known.",
  delivered: "Delivered to the agent.",
  missed: "Your answer did not reach the agent: it stopped waiting before collecting it.",
  taken: "An answer to this question has already been sent.",
  idle: "No agent is waiting for an answer now, so this can't be sent. Your text is still here.",
};

interface Reply {
  draft: string;
  /** The question your answer went to. */
  sent?: string;
  sending?: boolean;
  outcome?: "delivered" | "missed";
  /** You've had the delivery on screen. */
  seen?: boolean;
  /** Why the last send didn't work. */
  problem?: string;
}

const questions = new Map<string, QuestionViews>();
/** By session and task; ids have no spaces, so no two share a key. */
const replies = new Map<string, Reply>();
let connected = true;

export const replyKey = (mindmapId: string, nodeId: string): string => `${mindmapId} ${nodeId}`;

/** The question on a task, if the server has told of one. */
function questionOn(mindmapId: string, nodeId: string): QuestionViews[string] | undefined {
  const views = questions.get(mindmapId);
  return views && Object.hasOwn(views, nodeId) ? views[nodeId] : undefined;
}

/** The server's word on one mindmap's questions, which also settles what became of answers sent to them. */
export function setQuestions(mindmapId: string, views: QuestionViews): void {
  connected = true;
  questions.set(mindmapId, views);
  for (const [key, reply] of replies) {
    const [mindmap, node = ""] = key.split(" ");
    if (mindmap !== mindmapId || reply.sent === undefined) continue;
    const view = questionOn(mindmapId, node);
    if (view?.id === reply.sent) {
      // A missed answer is kept, so the agent asking again can still collect it.
      reply.outcome = view.state === "delivered" || view.state === "missed" ? view.state : undefined;
    } else {
      if (view?.previous === reply.sent) reply.outcome = "delivered";
      reply.outcome ??= "missed";
      // A new question after a delivered answer starts from an empty box.
      if (reply.outcome === "delivered" && view?.state === "open") replies.delete(key);
    }
  }
}

/** The server is out of reach: nobody can be said to be waiting until it says so again. */
export function loseQuestions(): void {
  connected = false;
  questions.clear();
}

/** A (re)connection: the server tells every question again right after. */
export function resetQuestions(): void {
  connected = true;
  questions.clear();
}

export function answerStatus(mindmapId: string, nodeId: string): AnswerStatus {
  const reply = replies.get(replyKey(mindmapId, nodeId));
  const view = questionOn(mindmapId, nodeId);
  if (reply?.sending) return "sending";
  if (reply?.sent !== undefined) {
    if (reply.outcome === "missed" && view?.state === "open" && view.id !== reply.sent) return "resend";
    return reply.outcome ?? (connected ? "sent" : "unknown");
  }
  if (view?.state === "open") return "open";
  if (view?.state === "sent" || (view?.state === "delivered" && reply?.draft)) return "taken";
  return "idle";
}

/** The question an answer would go to, in the agent's words. What's on screen must be this one, which can reach the page before the session it's in does. */
export const askedOf = (mindmapId: string, nodeId: string): string | undefined => {
  const view = questionOn(mindmapId, nodeId);
  return view?.state === "open" ? view.text : undefined;
};

export const draftOf = (mindmapId: string, nodeId: string): string => replies.get(replyKey(mindmapId, nodeId))?.draft ?? "";

export const problemOf = (mindmapId: string, nodeId: string): string | undefined => replies.get(replyKey(mindmapId, nodeId))?.problem;

export function setDraft(mindmapId: string, nodeId: string, draft: string): void {
  const key = replyKey(mindmapId, nodeId);
  const reply = replies.get(key);
  if (!draft && reply?.sent === undefined) replies.delete(key);
  else if (reply) Object.assign(reply, { draft, problem: undefined });
  else replies.set(key, { draft });
}

export function discardReply(mindmapId: string, nodeId: string): void {
  replies.delete(replyKey(mindmapId, nodeId));
}

export const canSend = (status: AnswerStatus, draft: string): boolean => (status === "open" || status === "resend") && draft.trim() !== "";

/** Claims the send, so a second click finds nothing to do. Returns what to post, or null if there's nothing to. */
export function startSending(mindmapId: string, nodeId: string): { questionId: string; answer: string } | null {
  const reply = replies.get(replyKey(mindmapId, nodeId));
  const view = questionOn(mindmapId, nodeId);
  if (!reply || !view || !canSend(answerStatus(mindmapId, nodeId), reply.draft)) return null;
  Object.assign(reply, { sent: view.id, sending: true, outcome: undefined, seen: false, problem: undefined });
  return { questionId: view.id, answer: reply.draft };
}

/** The server's answer to a send: `problem` says why it didn't take it. */
export function doneSending(mindmapId: string, nodeId: string, problem?: string): void {
  const reply = replies.get(replyKey(mindmapId, nodeId));
  if (!reply) return;
  reply.sending = false;
  if (problem !== undefined) Object.assign(reply, { sent: undefined, outcome: undefined, problem });
}

export function sawDelivery(mindmapId: string, nodeId: string): void {
  const reply = replies.get(replyKey(mindmapId, nodeId));
  if (reply?.outcome === "delivered") reply.seen = true;
}

/** A delivery you've seen is forgotten, text and all, once you're on another card (`current` is this one's key). */
export function forgetDelivered(current: string): void {
  for (const [key, reply] of replies) if (key !== current && reply.seen) replies.delete(key);
}
