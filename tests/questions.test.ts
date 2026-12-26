import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MindmapId, NodeId, QuestionId } from "../src/model/schema.js";
import { NotATaskError, WAIT_MS, questionViews, readQuestions, sendAnswer, waitFor, waitForAnswer, type WaitContext } from "../src/questions.js";
import * as store from "../src/store.js";
import { addChild, emptyDoc } from "./fixtures.js";

const STEP = NodeId.parse("step");

describe("questions for the user", () => {
  let dir: string;
  let count = 0;
  const saved = process.env.SYNAPSE_DATA_DIR;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "synapse-questions-test-"));
    process.env.SYNAPSE_DATA_DIR = dir;
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.SYNAPSE_DATA_DIR;
    else process.env.SYNAPSE_DATA_DIR = saved;
    await rm(dir, { recursive: true, force: true });
  });

  async function session(): Promise<MindmapId> {
    const id = MindmapId.parse(`mm_q${count++}`);
    const doc = emptyDoc(id, "Questions");
    addChild(doc, { type: "task", label: "Step", status: "in_progress", id: "step" });
    addChild(doc, { type: "component", label: "Gateway", id: "gateway" });
    await store.save(doc);
    return id;
  }
  const task = async (id: MindmapId) => {
    const node = (await store.load(id))?.nodes[STEP];
    if (node?.type !== "task") throw new Error("no task");
    return node;
  };
  const wait = (id: MindmapId, timing: { waitMs?: number; graceMs?: number; progressMs?: number } = {}, context: WaitContext = {}, text = "Which key?") =>
    waitForAnswer(id, STEP, text, context, { waitMs: 5000, graceMs: 5000, ...timing });
  /** The open question's ID, once the call has asked it. */
  async function asked(id: MindmapId): Promise<QuestionId> {
    for (;;) {
      const view = questionViews(id).step;
      if (view?.state === "open") return QuestionId.parse(view.id);
      await Bun.sleep(10);
    }
  }
  const send = (id: MindmapId, question: QuestionId, answer = "staging") => sendAnswer(id, STEP, question, answer);

  it("blocks the task on the question, and returns the answer with the task in progress again", async () => {
    const id = await session();
    const call = wait(id);
    const question = await asked(id);
    expect(await task(id)).toMatchObject({ status: "blocked", notes: "Which key?" });
    const answer = "1. ステージング\n\n2. «ключ» עברית 🔑\n\tindented";
    expect(await send(id, question, answer)).toBe("sent");
    expect(await call).toEqual({ outcome: "answered", answer });
    expect((await task(id)).status).toBe("in_progress");
    expect(questionViews(id).step).toEqual({ id: question, text: "Which key?", state: "delivered" });
    expect((await store.load(id))?.activityLog[0]?.message).toContain("Your answer reached the agent");
  });

  it("takes one answer only, and only for the question that's waiting", async () => {
    const id = await session();
    const call = wait(id);
    const question = await asked(id);
    expect(await send(id, QuestionId.parse("q_other"))).toBe("gone");
    const results = await Promise.all([send(id, question, "one"), send(id, question, "two")]);
    expect(results.sort()).toEqual(["answered", "sent"]);
    await call;
    expect(await send(id, question)).toBe("gone");
  });

  it("keeps the question open between calls, without making the session look busy", async () => {
    const id = await session();
    expect(await wait(id, { waitMs: 50 })).toEqual({ outcome: "waiting" });
    const question = await asked(id);
    const { updatedAt } = (await store.load(id)) ?? {};
    await Bun.sleep(20);
    expect(await wait(id, { waitMs: 50 })).toEqual({ outcome: "waiting" });
    expect(questionViews(id).step).toEqual({ id: question, text: "Which key?", state: "open" });
    expect((await store.load(id))?.updatedAt).toBe(updatedAt);
    // Sent in the gap: the next call collects it.
    expect(await send(id, question)).toBe("sent");
    expect(questionViews(id).step?.state).toBe("sent");
    expect(await wait(id)).toEqual({ outcome: "answered", answer: "staging" });
  });

  it("stops waiting when the call is cancelled, and keeps the question for the grace period", async () => {
    const id = await session();
    const cancel = new AbortController();
    const call = wait(id, { graceMs: 100 }, { signal: cancel.signal });
    const question = await asked(id);
    cancel.abort();
    expect(await call).toEqual({ outcome: "cancelled" });
    expect(questionViews(id).step?.state).toBe("open");
    await Bun.sleep(150);
    expect(questionViews(id).step?.state).toBe("missed");
    expect(await send(id, question)).toBe("gone");
  });

  it("keeps an answer a cancelled call never collected for the next call", async () => {
    const id = await session();
    const cancel = new AbortController();
    const call = wait(id, { graceMs: 50 }, { signal: cancel.signal });
    const question = await asked(id);
    const sending = send(id, question);
    cancel.abort();
    expect(await sending).toBe("sent");
    expect(await call).toEqual({ outcome: "cancelled" });
    await Bun.sleep(100);
    expect(questionViews(id).step?.state).toBe("missed");
    expect((await task(id)).status).toBe("blocked");
    expect(await wait(id)).toEqual({ outcome: "answered", answer: "staging" });
    expect(questionViews(id).step).toEqual({ id: question, text: "Which key?", state: "delivered" });
  });

  it("doesn't give an answer kept for one question to another", async () => {
    const id = await session();
    await wait(id, { waitMs: 50, graceMs: 50 });
    const first = await asked(id);
    await send(id, first);
    await Bun.sleep(100);
    expect(await wait(id, { waitMs: 50 }, {}, "Delete the database?")).toEqual({ outcome: "waiting" });
    expect(questionViews(id).step?.id).not.toBe(first);
  });

  it("asks afresh after a delivery, and says which answer was delivered", async () => {
    const id = await session();
    const call = wait(id);
    const first = await asked(id);
    await send(id, first);
    await call;
    await wait(id, { waitMs: 50 });
    expect(questionViews(id).step).toMatchObject({ state: "open", previous: first });
    expect((await task(id)).status).toBe("blocked");
  });

  async function moveOn(change: (id: MindmapId) => Promise<unknown>) {
    const id = await session();
    const call = wait(id);
    const question = await asked(id);
    await change(id);
    expect(await call).toEqual({ outcome: "withdrawn" });
    expect(await send(id, question)).toBe("gone");
    return id;
  }

  it("stops when something else unblocks or removes the task, or deletes the mindmap", async () => {
    const unblocked = await moveOn((id) =>
      store.update(id, (doc) => {
        const node = doc.nodes[STEP];
        if (node?.type === "task") node.status = "completed";
      }),
    );
    expect(questionViews(unblocked).step?.state).toBe("missed");
    await moveOn((id) =>
      store.update(id, (doc) => {
        delete doc.nodes[STEP];
        const root = doc.nodes[NodeId.parse("root")];
        if (root) root.children = root.children.filter((child) => child !== STEP);
      }),
    );
    const deleted = await moveOn((id) => store.remove(id));
    expect(questionViews(deleted)).toEqual({});
  });

  it("doesn't block a task again that was unblocked between two calls", async () => {
    const id = await session();
    await wait(id, { waitMs: 50 });
    await store.update(id, (doc) => {
      const node = doc.nodes[STEP];
      if (node?.type === "task") node.status = "in_progress";
    });
    expect(await wait(id)).toEqual({ outcome: "withdrawn" });
    expect((await task(id)).status).toBe("in_progress");
  });

  it("drops a question at once when its server has been killed", async () => {
    const id = await session();
    await wait(id, { waitMs: 50 });
    const question = await asked(id);
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    const file = store.questionsFile(id);
    const questions = JSON.parse(await readFile(file, "utf-8"));
    questions.step.pid = dead;
    await writeFile(file, JSON.stringify(questions));
    expect(questionViews(id).step?.state).toBe("missed");
    expect(await send(id, question)).toBe("gone");
  });

  it("leaves no question open when a wait fails", async () => {
    const id = await session();
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      const call = wait(id);
      await asked(id);
      await writeFile(store.mindmapFile(id), "{ junk");
      await expect(call).rejects.toThrow("can't be read");
      expect(questionViews(id)).toEqual({});
    } finally {
      logged.mockRestore();
    }
  });

  it("reads a damaged questions file as nobody waiting", async () => {
    const id = await session();
    await writeFile(store.questionsFile(id), "{ junk");
    expect(readQuestions(id)).toEqual({});
  });

  it("refuses a node without a status, and a mindmap that doesn't exist", async () => {
    const id = await session();
    await expect(waitForAnswer(id, NodeId.parse("gateway"), "?")).rejects.toThrow(NotATaskError);
    expect(await waitForAnswer(MindmapId.parse("mm_none"), STEP, "?")).toBeNull();
  });

  it("reports progress while it waits", async () => {
    const id = await session();
    const reports: number[] = [];
    await wait(id, { waitMs: 800, progressMs: 100 }, { progress: (_, total) => reports.push(total) });
    expect(reports.length).toBeGreaterThan(0);
  });

  it("waits long only for the clients known to allow it", () => {
    expect(waitFor("claude-code")).toBe(25 * 60_000);
    for (const client of [undefined, "codex-mcp-client", "cursor", "toString"]) expect(waitFor(client)).toBe(WAIT_MS);
    expect(WAIT_MS).toBe(50_000);
  });
});
