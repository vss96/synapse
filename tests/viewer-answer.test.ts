/** The viewer's side of a question an agent is waiting on: what it tells pages, and what it takes back. */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { request } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NodeId } from "../src/model/schema.js";
import { questionViews, waitForAnswer } from "../src/questions.js";
import * as store from "../src/store.js";
import { startViewer, type RunningViewer } from "../src/viewer.js";
import { addChild, emptyDoc } from "./fixtures.js";

/** Raw HTTP so tests can set Host/Origin like a browser on another site would. */
function call(
  port: number,
  { method = "GET", path: urlPath = "/", headers = {}, body }: { method?: string; path?: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, method, path: urlPath, headers: { host: `localhost:${port}`, ...headers } },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

describe("viewer server: answers to a waiting agent", () => {
  let tmpDir: string;
  let viewer: RunningViewer;
  const savedDataDir = process.env.SYNAPSE_DATA_DIR;

  beforeAll(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "synapse-answer-test-"));
    process.env.SYNAPSE_DATA_DIR = tmpDir;
    viewer = await startViewer({ port: 0 });
  });

  afterAll(async () => {
    await viewer.close();
    if (savedDataDir === undefined) delete process.env.SYNAPSE_DATA_DIR;
    else process.env.SYNAPSE_DATA_DIR = savedDataDir;
    await rm(tmpDir, { recursive: true, force: true });
  });

    const answerCall = (body: unknown, headers: Record<string, string> = {}) =>
      call(viewer.port, { method: "POST", path: "/api/answer", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    const until = async <T>(get: () => T | undefined): Promise<T> => {
      for (;;) {
        const value = get();
        if (value !== undefined) return value;
        await Bun.sleep(10);
      }
    };

    it("delivers one from this page, and refuses everyone else", async () => {
      const doc = emptyDoc("mm_ask", "Ask");
      addChild(doc, { type: "task", label: "Step", status: "in_progress", id: "step" });
      await store.save(doc);
      const waiting = waitForAnswer(doc.id, NodeId.parse("step"), "Which?", {}, { waitMs: 10_000 });
      const questionId = await until(() => questionViews(doc.id).step?.id);
      const body = { mindmapId: "mm_ask", nodeId: "step", questionId, answer: "  Ünïcode — línea 1\nline 2  " };

      const refused: Record<string, string>[] = [
        { origin: "https://evil.example" },
        { origin: "http://evil.example" },
        { origin: "null" },
        { host: "evil.example" },
        { host: `evil.example:${viewer.port}` },
        { host: "localhost:1" },
      ];
      for (const headers of refused) expect((await answerCall(body, headers)).status).toBe(403);
      // What another site's form can send without asking first.
      expect((await answerCall(body, { "content-type": "text/plain" })).status).toBe(415);
      expect((await answerCall({ ...body, answer: "   " })).status).toBe(400);
      expect((await answerCall({ ...body, answer: "x".repeat(10_001) })).status).toBe(400);
      expect((await answerCall({ ...body, answer: "x".repeat(200_000) })).status).toBe(413);
      expect((await answerCall({ ...body, questionId: "q_other" })).status).toBe(409);
      expect(questionViews(doc.id).step?.state).toBe("open");

      expect((await answerCall(body, { origin: `http://localhost:${viewer.port}` })).status).toBe(200);
      expect((await answerCall(body)).status).toBe(409);
      expect(await waiting).toEqual({ outcome: "answered", answer: "Ünïcode — línea 1\nline 2" });
    });

    it("tells pages who is waiting, on connecting and when a wait runs out", async () => {
      const doc = emptyDoc("mm_tell", "Tell");
      addChild(doc, { type: "task", label: "Step", status: "in_progress", id: "step" });
      await store.save(doc);
      await waitForAnswer(doc.id, NodeId.parse("step"), "Which?", {}, { waitMs: 20, graceMs: 1500 });
      await Bun.sleep(300);

      let received = "";
      const req = request({ host: "127.0.0.1", port: viewer.port, path: "/events", headers: { host: `localhost:${viewer.port}` } }, (res) =>
        res.on("data", (chunk) => (received += chunk)),
      );
      req.end();
      const said = (state: string) => () => (received.split("\n").some((line) => line.includes('"mm_tell"') && line.includes(`"state":"${state}"`)) ? true : undefined);
      await until(said("open"));
      await until(said("missed"));
      req.destroy();
    });
});
