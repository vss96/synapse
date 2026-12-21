import { describe, it, beforeAll, afterAll, expect, spyOn } from "bun:test";
import { execFile } from "node:child_process";
import { createServer, request, type Server } from "node:http";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import * as store from "../src/store.js";
import { CONCEPT_TYPES, TASK_STATUSES } from "../src/model/kinds.js";
import { MindmapId, type MindmapList } from "../src/model/schema.js";
import { missingAssets, startViewer, type RunningViewer } from "../src/viewer.js";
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

function occupy(port = 0): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
function portOf(server: Server): number {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server is not listening on a TCP port");
  return address.port;
}
const close = (server: Server) => new Promise((resolve) => server.close(resolve));

describe("viewer server", () => {
  let tmpDir: string;
  let viewer: RunningViewer;
  const savedDataDir = process.env.SYNAPSE_DATA_DIR;

  beforeAll(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "synapse-viewer-test-"));
    process.env.SYNAPSE_DATA_DIR = tmpDir;
    const doc = emptyDoc("mm_test", "Viewer test");
    addChild(doc, { type: "task", label: "Step", status: "in_progress" });
    addChild(doc, { type: "component", label: "Gateway" });
    await store.save(doc);
    const free = await occupy();
    const port = portOf(free);
    await close(free);
    viewer = await startViewer({ port, strictPort: true });
  });

  afterAll(async () => {
    await viewer.close();
    if (savedDataDir === undefined) delete process.env.SYNAPSE_DATA_DIR;
    else process.env.SYNAPSE_DATA_DIR = savedDataDir;
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("looks up the working tree of an old session, and sends paths only of sessions recent enough to compare", async () => {
    const workspacePath = path.join(tmpDir, "old-repo", "pkg");
    await mkdir(workspacePath, { recursive: true });
    await promisify(execFile)("git", ["init", "-q"], { cwd: path.dirname(workspacePath) });
    const save = async (id: string, updatedAt: string) => {
      const doc = { ...emptyDoc(id, id), workspacePath };
      const task = addChild(doc, { type: "task", label: "Edit" });
      task.files = [{ path: "a.ts", action: "modify", changes: [], timestamp: doc.createdAt }];
      await writeFile(path.join(tmpDir, `${id}.json`), JSON.stringify({ ...doc, updatedAt }));
    };
    await save("mm_recent", new Date().toISOString());
    await save("mm_dayold", new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString());

    const listed = async () => {
      const { mindmaps }: MindmapList = JSON.parse((await call(viewer.port, { path: "/api/mindmaps" })).body);
      return (id: string) => mindmaps.find((m) => m.id === id);
    };
    const item = await listed();
    const root = await realpath(path.dirname(workspacePath));
    expect(item("mm_recent")).toMatchObject({ changedPaths: ["a.ts"], checkout: { root, prefix: "pkg/" }, repoPath: root });
    expect(item("mm_dayold")).not.toHaveProperty("changedPaths");
    expect(item("mm_dayold")).not.toHaveProperty("checkout");
    // The store's cached summary keeps them, so a second listing answers the same.
    expect((await listed())("mm_recent")?.changedPaths).toEqual(["a.ts"]);
    expect(await store.summaryOf("mm_dayold")).toMatchObject({ changedPaths: ["a.ts"] });
    await Promise.all(["mm_recent", "mm_dayold"].map((id) => store.remove(MindmapId.parse(id))));
  });

  it("moves to the next free port when the requested one is taken, unless the port is strict", async () => {
    const taken = await occupy();
    const port = portOf(taken);
    try {
      const other = await startViewer({ port });
      expect(other.port).not.toBe(port);
      await other.close();
      await expect(startViewer({ port, strictPort: true })).rejects.toMatchObject({ code: "EADDRINUSE" });
    } finally {
      await close(taken);
    }
  });

  it("deletes an unreadable file, which a page can't open but can still clear away", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      await writeFile(path.join(tmpDir, "mm_junk.json"), "{ junk");
      expect(JSON.parse((await call(viewer.port, { path: "/api/mindmaps" })).body).unreadable).toMatchObject([{ id: "mm_junk" }]);
      expect((await call(viewer.port, { method: "DELETE", path: "/api/mindmaps/mm_junk" })).status).toBe(200);
      expect(JSON.parse((await call(viewer.port, { path: "/api/mindmaps" })).body).unreadable).toEqual([]);
    } finally {
      logged.mockRestore();
    }
  });

  it("serves the session list and single mindmaps", async () => {
    const list = await call(viewer.port, { path: "/api/mindmaps" });
    expect(list.status).toBe(200);
    expect(JSON.parse(list.body)).toMatchObject({ mindmaps: [{ id: "mm_test", totalTasks: 1, activeTask: "Step" }], unreadable: [] });

    const doc = await call(viewer.port, { path: "/api/mindmaps/mm_test" });
    expect(JSON.parse(doc.body).title).toBe("Viewer test");
    expect((await call(viewer.port, { path: "/api/mindmaps/..%2F..%2Fsecret" })).status).toBe(404);
  });

  it("looks up the repository of a mindmap saved without one, and keeps the one a mindmap has", async () => {
    const workspacePath = path.join(tmpDir, "repo", ".claude", "worktrees", "deleted");
    const old = { ...emptyDoc("mm_old", "Old"), workspacePath };
    const stored = { ...emptyDoc("mm_stored", "Stored"), workspacePath, repoPath: "/where/it/was/saved" };
    await Promise.all([store.save(old), store.save(stored)]);

    const { mindmaps } = JSON.parse((await call(viewer.port, { path: "/api/mindmaps" })).body);
    const repoOf = (id: string) => mindmaps.find((m: { id: string }) => m.id === id).repoPath;
    expect(repoOf("mm_old")).toBe(path.join(tmpDir, "repo"));
    expect(repoOf("mm_stored")).toBe("/where/it/was/saved");
    expect(repoOf("mm_test")).toBeUndefined(); // no workspace to look up
    await Promise.all([store.remove(old.id), store.remove(stored.id)]);
  });

  it("lists a damaged mindmap as unreadable and says why it can't be opened", async () => {
    const file = path.join(tmpDir, "mm_damaged.json");
    await writeFile(file, `${JSON.stringify(emptyDoc("mm_damaged", "Damaged"))}\n}`);
    const list = JSON.parse((await call(viewer.port, { path: "/api/mindmaps" })).body);
    expect(list.unreadable).toMatchObject([{ id: "mm_damaged" }]);

    const doc = await call(viewer.port, { path: "/api/mindmaps/mm_damaged" });
    expect(doc.status).toBe(500);
    expect(JSON.parse(doc.body).error).toContain("can't be read");
    await rm(file);
  });

  it("serves a page whose legend covers every task status and concept type", async () => {
    const page = await call(viewer.port, { path: "/" });
    for (const tone of [...TASK_STATUSES, ...CONCEPT_TYPES]) {
      expect(page.body).toContain(`<span class="legend-swatch tone-${tone}">`);
    }
  });

  it("rejects requests from other hosts and cross-site writes", async () => {
    const sync = (headers: Record<string, string>, body = JSON.stringify({ mindmapId: "mm_test" })) =>
      call(viewer.port, { method: "POST", path: "/api/sync-git", headers, body });

    expect((await call(viewer.port, { path: "/api/mindmaps", headers: { host: "attacker.example" } })).status).toBe(403);
    expect((await sync({ "content-type": "application/json", origin: "https://attacker.example" })).status).toBe(403);
    expect((await sync({ "content-type": "text/plain" })).status).toBe(415);
    expect((await sync({ "content-type": "application/json" }, JSON.stringify({ mindmapId: "../../x" }))).status).toBe(400);
    // No workspacePath on this mindmap, so a legitimate request is refused without touching git.
    expect((await sync({ "content-type": "application/json", origin: `http://localhost:${viewer.port}` })).status).toBe(400);
  });

  it("archives and restores sessions, refusing cross-site and invalid requests", async () => {
    const archive = (body: unknown, headers: Record<string, string> = { "content-type": "application/json" }) =>
      call(viewer.port, { method: "POST", path: "/api/archive", headers, body: JSON.stringify(body) });

    const res = await archive({ mindmapId: "mm_test", archived: true });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).archivedAt).toBeString();
    const list = JSON.parse((await call(viewer.port, { path: "/api/mindmaps" })).body);
    expect(list.mindmaps[0].archivedAt).toBeString();

    expect(JSON.parse((await archive({ mindmapId: "mm_test", archived: false })).body)).toEqual({ id: "mm_test", archivedAt: null });
    expect((await archive({ mindmapId: "mm_nope", archived: true })).status).toBe(404);
    expect((await archive({ mindmapId: "mm_test" })).status).toBe(400);
    expect((await archive({ mindmapId: "mm_test", archived: true }, { "content-type": "text/plain" })).status).toBe(415);
    const crossSite = { "content-type": "application/json", origin: "https://attacker.example" };
    expect((await archive({ mindmapId: "mm_test", archived: true }, crossSite)).status).toBe(403);
    expect((await store.load(MindmapId.parse("mm_test")))?.archivedAt).toBeUndefined();
  });

  it("announces what changed, so a page doesn't have to read every mindmap again", async () => {
    const events: Array<Record<string, unknown>> = [];
    const { body } = await fetch(`http://localhost:${viewer.port}/events`);
    if (!body) throw new Error("The event stream has no body");
    const reader = body.getReader();
    const decoder = new TextDecoder();
    const nextEvent = async () => {
      const { value } = await reader.read();
      for (const line of decoder.decode(value).split("\n")) {
        if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
      }
    };
    /** Reads the stream until an event of this type arrives for the mindmap. */
    const announced = async (type: string, id: string) => {
      for (;;) {
        const event = events.find((e) => e.type === type && e.id === id);
        if (event) return event;
        await nextEvent();
      }
    };

    try {
      const doc = emptyDoc("mm_live", "Live");
      addChild(doc, { type: "task", label: "Now", status: "in_progress" });
      await store.save(doc);
      expect(await announced("mindmap_updated", "mm_live")).toMatchObject({ item: { title: "Live", activeTask: "Now" } });

      const logged = spyOn(console, "error").mockImplementation(() => {});
      await writeFile(path.join(tmpDir, "mm_live.json"), "{ damaged");
      expect((await announced("mindmap_unreadable", "mm_live")).error).toBeString();
      logged.mockRestore();

      await rm(path.join(tmpDir, "mm_live.json"));
      await announced("mindmap_deleted", "mm_live");
    } finally {
      await reader.cancel();
    }
  });

  it("deletes sessions, refusing cross-site and invalid requests", async () => {
    await store.save(emptyDoc("mm_doomed", "Doomed"));
    const del = (id: string, headers: Record<string, string> = {}) => call(viewer.port, { method: "DELETE", path: `/api/mindmaps/${id}`, headers });

    expect((await del("mm_doomed", { origin: "https://attacker.example" })).status).toBe(403);
    expect(await store.load(MindmapId.parse("mm_doomed"))).not.toBeNull();
    expect((await del("..%2F..%2Fsecret")).status).toBe(404);
    expect((await del("mm_nope")).status).toBe(404);

    expect((await del("mm_doomed", { origin: `http://localhost:${viewer.port}` })).status).toBe(200);
    expect(await store.load(MindmapId.parse("mm_doomed"))).toBeNull();
  });

  it("logs requests that fail with a 500", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      const body = JSON.stringify({ mindmapId: "mm_test", workspacePath: path.join(tmpDir, "no-such-dir") });
      const res = await call(viewer.port, { method: "POST", path: "/api/sync-git", headers: { "content-type": "application/json" }, body });
      expect(res.status).toBe(500);
      expect(String(logged.mock.calls[0]?.[0])).toContain("POST /api/sync-git failed");
    } finally {
      logged.mockRestore();
    }
  });

  it("reports the files it serves that are missing", () => {
    expect(missingAssets(), "the test script builds the bundle first").toEqual([]);
    const fake = { "/app.js": { file: path.join(tmpDir, "dist", "web", "app.js") } };
    expect(missingAssets(fake)).toEqual([path.relative(path.resolve(import.meta.dir, ".."), fake["/app.js"].file)]);
  });
});
