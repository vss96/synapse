/**
 * Questions an agent is waiting for the user to answer. The MCP server asks and waits, the viewer stores
 * the answer, and they share only the data directory: one `<mindmapId>.questions` file per mindmap, not
 * part of the mindmap, so that renewing a wait doesn't make a quiet session look busy. Every change is
 * made under the mindmap's lock (`store.update`).
 */

import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { isTask } from "./model/kinds.js";
import { Questions, Timestamp, newQuestionId, now, type MindmapId, type NodeId, type Question, type QuestionId, type QuestionViews } from "./model/schema.js";
import * as store from "./store.js";

/** How long one tool call waits. Some clients cut calls off at 60 s and ignore progress, so it stays under that. */
export const WAIT_MS = 50_000;
/** Longer for clients known to let a call run, by the name they give at initialize. */
const CLIENT_WAIT_MS: Readonly<Record<string, number>> = {
  // https://code.claude.com/docs/en/mcp: calls may run for hours, and progress keeps a stdio server from
  // counting as idle (30 minutes). After 2 minutes the call moves to the background.
  "claude-code": 25 * 60_000,
};
export const waitFor = (client: string | undefined): number =>
  client !== undefined && Object.hasOwn(CLIENT_WAIT_MS, client) ? (CLIENT_WAIT_MS[client] ?? WAIT_MS) : WAIT_MS;
/** How long a question stays open between two calls, for the agent to call again. */
export const GRACE_MS = 20_000;
const POLL_MS = 300;
const PROGRESS_MS = 20_000;

const after = (ms: number): Timestamp => Timestamp.parse(new Date(Date.now() + ms).toISOString());

/** The questions asked on a mindmap. None if the file is missing or damaged: then nobody is waiting. */
export function readQuestions(id: MindmapId): Questions {
  try {
    const parsed = Questions.safeParse(JSON.parse(readFileSync(store.questionsFile(id), "utf-8")));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/** Synchronous, so that it can be done inside `store.update`. */
function writeQuestions(id: MindmapId, questions: Questions): void {
  const file = store.questionsFile(id);
  if (Object.keys(questions).length === 0) {
    try {
      unlinkSync(file);
    } catch {
      // There was none.
    }
    return;
  }
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(Questions.parse(questions)), "utf-8");
  renameSync(tmp, file);
}

/**
 * Whether the agent is still there for an answer: the question hasn't run out, and if a call is waiting on
 * it, that call's server is running. A killed server takes its questions with it at once.
 */
const isWaiting = (question: Question): boolean => Date.now() < Date.parse(question.until) && (question.pid === undefined || store.isRunning(question.pid));

/** Where each question on a mindmap stands, as the viewer shows it. */
export function questionViews(id: MindmapId): QuestionViews {
  const views: QuestionViews = {};
  for (const [nodeId, question] of Object.entries(readQuestions(id))) {
    const { id: questionId, previous } = question;
    const state = question.deliveredAt ? "delivered" : !isWaiting(question) ? "missed" : question.answer !== undefined ? "sent" : "open";
    views[nodeId] = { id: questionId, text: question.text, state, ...(previous ? { previous } : {}) };
  }
  return views;
}

/** "gone": nobody is waiting for that question. "answered": another answer got there first. */
export type SendResult = "sent" | "gone" | "answered";

/** Store the user's answer for the waiting tool call to collect. */
export async function sendAnswer(mindmapId: MindmapId, nodeId: NodeId, questionId: QuestionId, answer: string): Promise<SendResult> {
  const result = await store.update(mindmapId, (doc): SendResult => {
    const questions = readQuestions(mindmapId);
    const question = questions[nodeId];
    const node = doc.nodes[nodeId];
    if (question?.id !== questionId || !node || !isTask(node) || node.status !== "blocked") return "gone";
    if (question.answer !== undefined || question.deliveredAt) return "answered";
    if (!isWaiting(question)) return "gone";
    writeQuestions(mindmapId, { ...questions, [nodeId]: { ...question, answer } });
    return "sent";
  });
  return result ?? "gone";
}

export type WaitOutcome =
  | { outcome: "answered"; answer: string }
  /** The wait ran out; the question stays open for `GRACE_MS`, and an answer sent to it is kept. */
  | { outcome: "waiting" }
  /** The task was unblocked or removed, the mindmap deleted, or another call took the question over. */
  | { outcome: "withdrawn" }
  | { outcome: "cancelled" };

export interface WaitContext {
  /** Aborted when the client cancels the call or goes away. */
  signal?: AbortSignal;
  /** Called now and then while waiting, with the seconds gone and in all. */
  progress?: (seconds: number, total: number) => void;
  /** The client's name, as it gave it at initialize. */
  client?: string;
}

/** The waits under way, so that a server shutting down can let them clean up. */
const waits = new Set<Promise<unknown>>();

export const waitsSettled = (): Promise<unknown> => Promise.allSettled([...waits]);

/** Why a question can't be asked of a node; the tool reports it to the agent. */
export class NotATaskError extends Error {}

/**
 * Block a task on a question for the user and wait for the answer. Calling again with the same question
 * goes on waiting for it, keeping an answer sent in between. Returns null if the mindmap doesn't exist.
 */
export function waitForAnswer(
  mindmapId: MindmapId,
  nodeId: NodeId,
  text: string,
  { signal, progress, client }: WaitContext = {},
  { waitMs = waitFor(client), graceMs = GRACE_MS, progressMs = PROGRESS_MS }: { waitMs?: number; graceMs?: number; progressMs?: number } = {},
): Promise<WaitOutcome | null> {
  const call = randomUUID();
  /**
   * A call that fails (the mindmap turned unreadable, say) must not leave its question open: its server is
   * still running, so the box would stay. Written without the lock, which may be what failed.
   */
  const abandon = (id: MindmapId, node: NodeId): void => {
    const questions = readQuestions(id);
    if (questions[node]?.call !== call) return;
    delete questions[node];
    writeQuestions(id, questions);
  };
  const run = async (): Promise<WaitOutcome | null> => {
    const questionId = await ask(mindmapId, nodeId, text, call, waitMs + graceMs);
    if (questionId === null) return null;
    if (questionId === "moved") return { outcome: "withdrawn" };

    const startedAt = Date.now();
    let reportedAt = startedAt;
    let seenMtime = 0;
    for (;;) {
      const question = readQuestions(mindmapId)[nodeId];
      if (question?.id !== questionId || question.call !== call) return { outcome: "withdrawn" };
      // The mindmap can be big, so it's only read again when it has changed.
      const mtime = statSync(store.mindmapFile(mindmapId), { throwIfNoEntry: false })?.mtimeMs;
      let moved = mtime === undefined;
      if (mtime !== undefined && mtime !== seenMtime) {
        seenMtime = mtime;
        const node = (await store.load(mindmapId))?.nodes[nodeId];
        moved = !node || !isTask(node) || node.status !== "blocked";
      }
      const done = moved || signal?.aborted || Date.now() - startedAt >= waitMs;
      if (done || question.answer !== undefined) {
        // A task that moved on is no longer asking. A cancelled agent may yet ask again.
        const grace = moved ? 0 : graceMs;
        const answer = await settle(mindmapId, nodeId, questionId, call, grace, signal);
        if (answer !== undefined) return { outcome: "answered", answer };
        if (signal?.aborted) return { outcome: "cancelled" };
        return { outcome: moved ? "withdrawn" : "waiting" };
      }
      if (progress && Date.now() - reportedAt >= progressMs) {
        reportedAt = Date.now();
        progress(Math.round((reportedAt - startedAt) / 1000), Math.round(waitMs / 1000));
      }
      await sleep(POLL_MS, undefined, { signal }).catch(() => {});
    }
  };
  const wait = run().catch((err: unknown) => {
    abandon(mindmapId, nodeId);
    throw err;
  });
  waits.add(wait);
  const forget = () => waits.delete(wait);
  wait.then(forget, forget);
  return wait;
}

/** Open the question, or carry on with it. "moved": it was open, but the task has been unblocked since. */
function ask(mindmapId: MindmapId, nodeId: NodeId, text: string, call: string, openMs: number): Promise<QuestionId | "moved" | null> {
  return store.update(mindmapId, (doc): QuestionId | "moved" => {
    const node = doc.nodes[nodeId];
    if (!node) throw new NotATaskError(`Node "${nodeId}" not found.`);
    if (!isTask(node)) throw new NotATaskError(`"${node.label}" is a ${node.type} node; only plan/task/code nodes can wait for an answer.`);
    const questions = readQuestions(mindmapId);
    const before = questions[nodeId];
    const asked = before !== undefined && before.text === text && !before.deliveredAt;
    if (asked && isWaiting(before) && node.status !== "blocked") {
      delete questions[nodeId];
      writeQuestions(mindmapId, questions);
      return "moved";
    }
    // Still the question this task is blocked on, however long ago the last call ended: an answer already
    // sent to it is the user's, and goes to this call.
    const continuing = asked && node.status === "blocked" && node.notes === text;
    const previous = before?.deliveredAt ? before.id : before?.previous;
    const opened = continuing ? before : { id: newQuestionId(), text, ...(previous ? { previous } : {}) };
    const question: Question = { ...opened, call, pid: process.pid, until: after(openMs) };
    writeQuestions(mindmapId, { ...questions, [nodeId]: question });
    // Carrying on changes nothing in the mindmap, so its "last updated" stays put.
    if (node.status !== "blocked" || node.notes !== text) {
      node.status = "blocked";
      node.notes = text;
      node.updatedAt = now();
      store.recordActivity(doc, `Task "${node.label}" is waiting for your answer`, { nodeId, status: "blocked" });
    }
    return question.id;
  });
}

/**
 * End a call: hand over the answer if there is one and it can still be delivered, putting the task back in
 * progress; otherwise leave the question, and any answer to it, open for `graceMs`, so not at all if that's 0.
 */
async function settle(mindmapId: MindmapId, nodeId: NodeId, questionId: QuestionId, call: string, graceMs: number, signal?: AbortSignal): Promise<string | undefined> {
  const result = await store.update(mindmapId, (doc) => {
    const questions = readQuestions(mindmapId);
    const question = questions[nodeId];
    if (question?.id !== questionId || question.call !== call) return undefined;
    const node = doc.nodes[nodeId];
    const { answer } = question;
    if (answer !== undefined && !signal?.aborted && node && isTask(node) && node.status === "blocked" && isWaiting(question)) {
      writeQuestions(mindmapId, { ...questions, [nodeId]: { ...question, deliveredAt: now() } });
      node.status = "in_progress";
      node.updatedAt = now();
      const preview = answer.length > 200 ? `${answer.slice(0, 199)}…` : answer;
      store.recordActivity(doc, `Your answer reached the agent for "${node.label}": ${preview}`, { nodeId, status: "in_progress" });
      return answer;
    }
    // No call is waiting now, so the grace period no longer depends on this process.
    const { pid: _, ...idle } = question;
    writeQuestions(mindmapId, { ...questions, [nodeId]: { ...idle, until: after(graceMs) } });
    return undefined;
  });
  return result ?? undefined;
}
