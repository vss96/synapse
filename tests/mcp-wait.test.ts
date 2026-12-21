/**
 * wait_for_answer as a real MCP client sees it, over stdio against the server: the answer comes back,
 * a cancelled call keeps it for the next one, and a killed server takes its question with it.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { NodeId, QuestionId } from "../src/model/schema.js";
import { questionViews, sendAnswer } from "../src/questions.js";
import * as store from "../src/store.js";
import { addChild, emptyDoc } from "./fixtures.js";

const SERVER = path.resolve(import.meta.dir, "..", "src", "index.ts");
const STEP = NodeId.parse("step");
const Result = z.object({ content: z.array(z.object({ text: z.string() })).min(1) });
const Reply = z.object({ answered: z.boolean(), answer: z.string().optional(), summary: z.string() });

describe("wait_for_answer over stdio", () => {
  let dir: string;
  let count = 0;
  const saved = process.env.SYNAPSE_DATA_DIR;
  const clients: Client[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "synapse-wait-test-"));
    process.env.SYNAPSE_DATA_DIR = dir;
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close()));
    if (saved === undefined) delete process.env.SYNAPSE_DATA_DIR;
    else process.env.SYNAPSE_DATA_DIR = saved;
    await rm(dir, { recursive: true, force: true });
  });

  /** A new server, a client of it and a session with one task. */
  async function start() {
    const doc = emptyDoc(`mm_w${count++}`, "Wait");
    addChild(doc, { type: "task", label: "Step", status: "in_progress", id: "step" });
    await store.save(doc);
    const client = new Client({ name: "test-client", version: "1" });
    const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], env: { PATH: process.env.PATH ?? "", SYNAPSE_DATA_DIR: dir }, stderr: "ignore" });
    await client.connect(transport);
    clients.push(client);
    const call = async (options: { timeout?: number; signal?: AbortSignal } = {}) => {
      const args = { mindmapId: doc.id, nodeId: "step", question: "Which key?" };
      const result = await client.callTool({ name: "wait_for_answer", arguments: args }, undefined, options);
      return Reply.parse(JSON.parse(Result.parse(result).content[0]?.text ?? ""));
    };
    return { id: doc.id, client, transport, call };
  }

  async function until(check: () => boolean): Promise<void> {
    while (!check()) await Bun.sleep(20);
  }
  const state = (id: Parameters<typeof questionViews>[0]) => questionViews(id).step?.state;
  const question = (id: Parameters<typeof questionViews>[0]) => QuestionId.parse(questionViews(id).step?.id);

  it("returns the answer, with its line breaks and any script", async () => {
    const { id, call } = await start();
    const waiting = call();
    await until(() => state(id) === "open");
    const answer = "مرحبا\n\n日本語の鍵 🔑\n  - indented";
    expect(await sendAnswer(id, STEP, question(id), answer)).toBe("sent");
    expect(await waiting).toMatchObject({ answered: true, answer });
  });

  it("gives an answer sent around a cancelled call to the next one", async () => {
    const { id, call } = await start();
    const cancel = new AbortController();
    const waiting = call({ signal: cancel.signal }).catch(() => "cancelled");
    await until(() => state(id) === "open");
    cancel.abort();
    expect(await waiting).toBe("cancelled");
    expect(await sendAnswer(id, STEP, question(id), "staging")).toBe("sent");
    expect(await call()).toMatchObject({ answered: true, answer: "staging" });
  });

  it("stops waiting when the client gives up on a call", async () => {
    const { id, call } = await start();
    await expect(call({ timeout: 500 })).rejects.toThrow("timed out");
    expect((await store.load(id))?.nodes[STEP]).toMatchObject({ status: "blocked" });
    // Still open for the grace period, and no call is holding it.
    expect(state(id)).toBe("open");
  });

  it("drops the question as soon as the server is killed", async () => {
    const { id, transport, call } = await start();
    const waiting = call().catch(() => "closed");
    await until(() => state(id) === "open");
    const asked = question(id);
    const before = (await store.load(id))?.updatedAt;
    process.kill(transport.pid ?? 0, "SIGKILL");
    expect(await waiting).toBe("closed");
    await until(() => state(id) === "missed");
    expect(await sendAnswer(id, STEP, asked, "too late")).toBe("gone");
    expect((await store.load(id))?.updatedAt).toBe(before);
  });
});
