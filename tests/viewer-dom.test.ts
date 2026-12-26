/**
 * The viewer page, end to end: the built bundle running against a simulated DOM, with the server's
 * HTTP and live events stubbed. Pure logic has its own tests; these cover the state between the modules.
 */

import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Window } from "happy-dom";
import { z } from "zod";
import { boardSteps } from "../src/model/board-steps.js";
import { LinkId, MindmapId, NodeId, Timestamp, now, type MindmapDocument, type MindmapListItem } from "../src/model/schema.js";
import { addChild, emptyDoc } from "./fixtures.js";

const ROOT_DIR = path.resolve(import.meta.dir, "..");
const PAGE = readFileSync(path.join(ROOT_DIR, "viewer", "index.html"), "utf-8");
const BUNDLE = readFileSync(path.join(ROOT_DIR, "dist", "web", "app.js"), "utf-8");

function listItem(doc: MindmapDocument, fields: Partial<MindmapListItem> = {}): MindmapListItem {
  const { id, title, updatedAt, createdAt } = doc;
  const counts = { nodeCount: 1, completedTasks: 0, totalTasks: 0, blockedTasks: 0, fileCount: 0, loggedFileCount: 0, searchText: "" };
  return { id, title, updatedAt, createdAt, ...counts, ...fields };
}

/** A browser's notifications, as the page sees them: what it was allowed, and what it showed. */
interface Notifications {
  permission: NotificationPermission;
  /** What the browser answers when the page asks. */
  answer?: NotificationPermission;
  shown: { title: string; body?: string; tag?: string; click: () => void }[];
  /** The page may not make notifications itself, as on Chrome for Android. */
  refuse?: boolean;
}

interface Server {
  docs: MindmapDocument[];
  notifications?: Notifications;
  items?: MindmapListItem[];
  unreadable?: { id: string; error: string }[];
  hash?: string;
  /** The map is set to be drawn as cards rather than neurons. */
  cards?: boolean;
}

/** The names the bundle reads from its environment, supplied from the simulated window. */
const GLOBALS = [
  "window", "document", "location", "history", "localStorage", "matchMedia", "ResizeObserver", "getComputedStyle", "navigator", "CSS",
  "Node", "Element", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement", "HTMLDialogElement", "HTMLDetailsElement", "SVGElement", "SVGSVGElement", "InputEvent", "File", "setInterval", "HTMLSelectElement",
] as const;

const ArchiveBody = z.object({ mindmapId: z.string(), archived: z.boolean() });

const AnswerBody = z.object({ mindmapId: z.string(), nodeId: z.string(), questionId: z.string(), answer: z.string() });

const windows: Window[] = [];

afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.abort()));
});

function openViewer({ docs, items, unreadable = [], hash = "", cards = false, notifications }: Server) {
  const window = new Window({ url: `http://localhost:4040/${hash}` });
  windows.push(window);
  // Pages on one origin share storage, as in a browser: each test starts from a fresh browser.
  window.localStorage.clear();
  if (cards) window.localStorage.setItem("synapse.cards", "1");
  if (notifications) {
    class NotificationStub {
      static get permission() {
        return notifications?.permission ?? "default";
      }
      static async requestPermission() {
        if (notifications) notifications.permission = notifications.answer ?? "denied";
        return NotificationStub.permission;
      }
      onclick: (() => void) | null = null;
      constructor(title: string, options?: { body?: string; tag?: string }) {
        if (notifications?.refuse) throw new TypeError("Illegal constructor");
        notifications?.shown.push({ title, ...options, click: () => this.onclick?.() });
      }
      close() {}
    }
    Object.defineProperty(window, "Notification", { value: NotificationStub, configurable: true });
  }
  window.document.write(PAGE);

  const requests: string[] = [];
  const archivedCalls: [string, boolean][] = [];
  /** Requests to these URLs wait until `release()` is called. */
  const held = new Map<string, () => void>();
  const gates = new Map<string, Promise<void>>();
  const server = {
    items: items ?? docs.map((d) => listItem(d)),
    unreadable,
    docs,
    requests,
    archived: archivedCalls,
    answers: [] as z.infer<typeof AnswerBody>[],
    refuseAnswer: "",
    /** Sessions the server refuses to archive. */
    refuseArchive: new Set<string>(),
    hold: (url: string) => gates.set(url, new Promise((resolve) => held.set(url, resolve))),
    release: (url: string) => {
      gates.delete(url);
      held.get(url)?.();
    },
  };
  const fetchStub = async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    server.requests.push(`${method} ${url}`);
    const json = (body: unknown, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
    // The response is settled now, as the server would; the page just doesn't get it until the gate opens.
    const listed = { mindmaps: server.items, unreadable: server.unreadable };
    await gates.get(url);
    if (url === "/api/mindmaps") return json(listed);
    if (url === "/api/sync-git") return json({ synced: 1, mindmap: server.docs[0] });
    if (method === "DELETE") {
      server.items = server.items.filter((s) => url !== `/api/mindmaps/${s.id}`);
      return json({ deleted: true });
    }
    if (url === "/api/answer") {
      server.answers.push(AnswerBody.parse(JSON.parse(init?.body ?? "{}")));
      return server.refuseAnswer ? json({ error: server.refuseAnswer }, 409) : json({ sent: true });
    }
    if (url === "/api/archive") {
      const { mindmapId, archived } = ArchiveBody.parse(JSON.parse(init?.body ?? "{}"));
      if (server.refuseArchive.has(mindmapId)) return json({ error: "Nope" }, 500);
      server.archived.push([mindmapId, archived]);
      server.items = server.items.map((s) => (s.id === mindmapId ? { ...s, archivedAt: archived ? s.updatedAt : undefined } : s));
      return json({ id: mindmapId });
    }
    const doc = server.docs.find((d) => url === `/api/mindmaps/${d.id}`);
    return doc ? json(doc) : json({ error: "Mindmap not found" }, 404);
  };

  const streams: Array<{ onmessage?: (e: { data: string }) => void }> = [];
  class EventSourceStub {
    onopen?: () => void;
    onerror?: () => void;
    onmessage?: (e: { data: string }) => void;
    constructor() {
      streams.push(this);
    }
  }

  const values = [...GLOBALS.map((name) => (name === "window" ? window : Reflect.get(window, name))), fetchStub, EventSourceStub];
  new Function(...GLOBALS, "fetch", "EventSource", BUNDLE)(...values);

  const { document } = window;
  return {
    window,
    document,
    server,
    /** Clicks `selector` the way a mouse does: SVG elements have no click() method. */
    click: (selector: string) => document.querySelector(selector)?.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
    type(selector: string, value: string) {
      const box = document.querySelector(selector);
      if (!(box instanceof window.HTMLInputElement)) throw new Error(`${selector} is not an input`);
      box.value = value;
      box.dispatchEvent(new window.Event("input", { bubbles: true }));
    },
    press: (selector: string, key: string) => document.querySelector(selector)?.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true })),
    transform: () => document.querySelector(".scene")?.getAttribute("transform"),
    /** Lets the page's pending requests and renders finish. */
    settle: () => new Promise((resolve) => setTimeout(resolve, 20)),
    emit: (event: unknown) => streams[0]?.onmessage?.({ data: JSON.stringify(event) }),
    row: (id: string) => document.querySelector(`.session-item[data-session-id="${id}"]`),
  };
}

function plan(id: string) {
  const doc = emptyDoc(id, `Session ${id}`);
  const parent = addChild(doc, { type: "plan", label: "Phase", status: "in_progress", id: `${id}_phase` });
  addChild(doc, { type: "task", label: "First", id: `${id}_first`, parent: parent.id });
  addChild(doc, { type: "task", label: "Second", id: `${id}_second`, parent: parent.id });
  return doc;
}

/** The sessions listed, top to bottom. */
const order = (page: ReturnType<typeof openViewer>) => [...page.document.querySelectorAll(".session-item")].map((el) => el.getAttribute("data-session-id"));
const inRepo = (name: string) => ({ repoPath: `/code/${name}`, workspacePath: `/code/${name}` });

describe("viewer page", () => {
  describe("a finished session's handoff", () => {
    function finished(id: string) {
      const doc = emptyDoc(id, `Session ${id}`);
      const step = addChild(doc, { type: "task", label: "Run the tests", status: "completed", id: `${id}_step` });
      doc.handoff = { writtenAt: now(), outcome: "It <b>works</b>", toSettle: [{ text: "3 tests fail", nodeId: step.id }], choices: [{ text: "Keys last a day" }], readFirst: [{ path: "src/a.ts" }] };
      return doc;
    }
    const shown = (page: ReturnType<typeof openViewer>) => page.document.body.classList.contains("handoff-open");
    const text = (page: ReturnType<typeof openViewer>) => page.document.querySelector("#handoff")?.textContent ?? "";

    it("is what the session opens on, and leads to its steps on the map and back", async () => {
      const page = openViewer({ docs: [plan("mm_one"), finished("mm_done")] });
      await page.settle();
      expect(shown(page)).toBe(false);
      expect(page.document.querySelector("#handoff-btn")?.hasAttribute("hidden")).toBe(true);
      page.click('[data-session-id="mm_done"]');
      await page.settle();
      expect(shown(page)).toBe(true);
      for (const part of ["It <b>works</b>", "3 tests fail", "Keys last a day", "src/a.ts", "Synapse hasn't checked it"]) expect(text(page)).toContain(part);
      page.click("#handoff [data-show-node]");
      expect(shown(page)).toBe(false);
      expect(page.document.querySelector(".node-group.selected")?.getAttribute("data-node-id")).toBe("mm_done_step");
      page.click("#handoff-btn");
      expect(shown(page)).toBe(true);
      page.click("#overview-btn");
      expect(shown(page)).toBe(false);
      page.click('.agent-card[data-session-id="mm_done"]');
      await page.settle();
      expect(shown(page)).toBe(true);
    });

    it("stays on the map when a session finishes while you watch it, and leaves the handoff once work starts again", async () => {
      const done = finished("mm_one");
      const step = done.nodes[NodeId.parse("mm_one_step")];
      if (step?.type !== "task") throw new Error("no step");
      step.status = "in_progress";
      const page = openViewer({ docs: [done] });
      await page.settle();
      const update = async (status: "completed" | "in_progress") => {
        step.status = status;
        page.emit({ type: "mindmap_updated", id: done.id, item: listItem(done) });
        await page.settle();
      };
      await update("completed");
      expect(shown(page)).toBe(false);
      page.click("#handoff-btn");
      expect(shown(page)).toBe(true);
      await update("in_progress");
      expect(shown(page)).toBe(false);
    });

    it("says so when the agent wrote none, and never that all is well", async () => {
      const doc = finished("mm_one");
      delete doc.handoff;
      const page = openViewer({ docs: [doc] });
      await page.settle();
      expect(text(page)).toContain("The agent didn't write a handoff");
      expect(text(page)).toContain("The agent recorded no risks.");
    });

    it("goes to the find box and the changes on the map", async () => {
      const page = openViewer({ docs: [finished("mm_one")] });
      await page.settle();
      page.press("body", "/");
      expect(shown(page)).toBe(false);
      expect(page.document.activeElement?.id).toBe("map-search");
      page.click("#handoff-btn");
      page.click("#handoff [data-all-changes]");
      expect(shown(page)).toBe(false);
      expect(page.document.querySelector(".sidebar-tab.active")?.getAttribute("data-tab")).toBe("files");
    });

    it("lists the files when all of them were deleted", async () => {
      const doc = finished("mm_one");
      delete doc.handoff;
      doc.nodes[NodeId.parse("mm_one_step")]?.files.push({ path: "src/old.ts", action: "delete", changes: [], timestamp: now() });
      const page = openViewer({ docs: [doc] });
      await page.settle();
      expect(text(page)).toContain("1 file: old.ts");
      expect(text(page)).not.toContain("no changed files");
      expect(page.document.querySelector("#handoff [data-all-changes]")).not.toBeNull();
      page.click("#handoff [data-show-node]");
      expect(page.document.activeElement?.getAttribute("data-node-id")).toBe("mm_one_step");
    });

    it("copies a prompt for another agent", async () => {
      const page = openViewer({ docs: [finished("mm_one")] });
      let copied = "";
      Object.defineProperty(page.window.navigator, "clipboard", { value: { writeText: async (value: string) => void (copied = value) }, configurable: true });
      await page.settle();
      page.click('[data-prompt="settle-0"]');
      await page.settle();
      expect(copied).toContain("> 3 tests fail");
    });

    it("is counted on the session's row and on the board", async () => {
      const doc = finished("mm_one");
      const items = [listItem(doc, { totalTasks: 1, completedTasks: 1, steps: boardSteps(doc), handoff: { written: true, settle: 1, notes: 0 } })];
      const page = openViewer({ docs: [doc], items });
      await page.settle();
      expect(page.row("mm_one")?.textContent).toContain("1 thing to settle");
      page.click("#overview-btn");
      expect(page.document.querySelector(".agent-card")?.textContent).toContain("1 thing to settle");
    });
  });

  it("opens the first session and marks its cards up for the keyboard", async () => {
    const page = openViewer({ docs: [plan("mm_one")] });
    await page.settle();
    expect(page.window.location.hash).toBe("#mm_one");
    const cards = page.document.querySelectorAll(".node-group");
    expect(cards.length).toBe(4);
    expect(page.document.querySelectorAll('.node-group[tabindex="0"]').length).toBe(1);
    expect(page.document.querySelector("#svg")?.getAttribute("role")).toBe("tree");
    expect(page.document.querySelector(".node-group.selected")?.getAttribute("aria-selected")).toBe("true");
  });

  it("doesn't open a file it can't read, and opens the next session that can be", async () => {
    const page = openViewer({ docs: [] });
    await page.settle();
    page.emit({ type: "mindmap_unreadable", id: "mm_bad", error: "damaged" });
    await page.settle();
    expect(page.window.location.hash).toBe("");
    expect(page.document.querySelector("#sessions-unreadable")?.textContent).toContain("mm_bad");

    const doc = plan("mm_good");
    page.server.docs.push(doc);
    page.emit({ type: "mindmap_updated", id: "mm_good", item: listItem(doc) });
    await page.settle();
    expect(page.window.location.hash).toBe("#mm_good");
    expect(page.document.querySelector("#session-name")?.textContent).toBe("Session mm_good");
  });

  it("opens a mindmap file from an early version, whose file edits list no changes", async () => {
    const page = openViewer({ docs: [plan("mm_one")] });
    await page.settle();
    const old = plan("mm_old");
    const task = old.nodes[NodeId.parse("mm_old_first")];
    Reflect.set(task ?? {}, "files", [{ path: "src/old.ts", action: "modify", timestamp: now() }]);
    const input = page.document.querySelector("#file-upload");
    const file = new page.window.File([JSON.stringify(old)], "old.json");
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input?.dispatchEvent(new page.window.Event("change"));
    await page.settle();
    expect(page.document.querySelector("#session-name")?.textContent).toBe("Session mm_old");
    page.click('.node-group[data-node-id="mm_old_first"]');
    expect(page.document.querySelector("#sidebar-content .file-item")?.textContent).toContain("old.ts");
    page.click('.sidebar-tab[data-tab="files"]');
    expect(page.document.querySelector("#sidebar-content")?.textContent).toContain("old.ts");
  });

  it("updates one row from a live event without reading the whole list again", async () => {
    const [one, two] = [plan("mm_one"), plan("mm_two")];
    const page = openViewer({ docs: [one, two] });
    await page.settle();
    const listReads = () => page.server.requests.filter((r) => r === "GET /api/mindmaps").length;
    const before = listReads();

    page.emit({ type: "mindmap_updated", id: "mm_two", item: listItem(two, { title: "Renamed", blockedTasks: 2 }) });
    await page.settle();
    expect(page.row("mm_two")?.textContent).toContain("Renamed");
    expect(page.row("mm_two")?.textContent).toContain("2 blocked");
    expect(listReads()).toBe(before);

    page.emit({ type: "mindmap_deleted", id: "mm_two" });
    await page.settle();
    expect(page.row("mm_two")).toBeNull();
  });

  it("reads the list again after reconnecting, when events may have been missed", async () => {
    const page = openViewer({ docs: [plan("mm_one")] });
    await page.settle();
    page.emit({ type: "connected" });
    await page.settle();
    const reads = page.server.requests.filter((r) => r === "GET /api/mindmaps").length;
    page.emit({ type: "connected" });
    await page.settle();
    expect(page.server.requests.filter((r) => r === "GET /api/mindmaps").length).toBe(reads + 1);
  });

  it("follows a pasted link to a session the page hasn't heard of yet", async () => {
    const page = openViewer({ docs: [plan("mm_one")] });
    await page.settle();
    page.server.docs.push(plan("mm_new"));
    page.server.items.push(listItem(plan("mm_new")));
    page.window.location.hash = "#mm_new";
    page.window.dispatchEvent(new page.window.Event("hashchange"));
    await page.settle();
    expect(page.window.location.hash).toBe("#mm_new");
    expect(page.document.querySelector("#session-name")?.textContent).toBe("Session mm_new");
  });

  it("puts back the URL for a session that doesn't exist", async () => {
    const page = openViewer({ docs: [plan("mm_one")] });
    await page.settle();
    page.window.location.hash = "#mm_nope";
    page.window.dispatchEvent(new page.window.Event("hashchange"));
    await page.settle();
    expect(page.window.location.hash).toBe("#mm_one");
  });

  it("moves to the neighbour after archiving the open session, and Undo comes back", async () => {
    const page = openViewer({ docs: [plan("mm_one"), plan("mm_two")] });
    await page.settle();
    page.click('.session-item[data-session-id="mm_one"] [data-action="archive"]');
    await page.settle();
    expect(page.window.location.hash).toBe("#mm_two");
    expect(page.server.archived).toEqual([["mm_one", true]]);
    expect(page.document.querySelector("#archived-toggle")?.textContent).toBe("Archived 1");

    page.click(".toast button");
    await page.settle();
    expect(page.server.archived).toEqual([["mm_one", true], ["mm_one", false]]);
    expect(page.window.location.hash).toBe("#mm_one");
  });

  it("archives a group's finished sessions together", async () => {
    const [one, two, three] = [plan("mm_one"), plan("mm_two"), plan("mm_three")];
    const items = [listItem(one, { totalTasks: 1, completedTasks: 1 }), listItem(two, { totalTasks: 1, completedTasks: 1 }), listItem(three)];
    const page = openViewer({ docs: [one, two, three], items });
    await page.settle();
    page.click("[data-archive-finished]");
    await page.settle();
    expect(page.server.archived.map(([id]) => id).sort()).toEqual(["mm_one", "mm_two"]);
    expect(page.document.querySelector(".toast")?.textContent).toContain("Archived 2 sessions");
  });

  it("shows the count while filtering, and finds a session by what's inside it", async () => {
    const [one, two] = [plan("mm_one"), plan("mm_two")];
    const page = openViewer({ docs: [one, two], items: [listItem(one, { searchText: "shedlock contention" }), listItem(two)] });
    await page.settle();
    page.type("#session-search", "shedlock");
    expect(page.document.querySelector("#sessions-count")?.textContent).toBe("Sessions (1 of 2)");
    expect(page.row("mm_two")).toBeNull();
  });

  describe("opening a session with the keyboard", () => {
    const titleLink = (page: ReturnType<typeof openViewer>, id: string) => {
      const link = page.row(id)?.querySelector("a.session-title-text");
      if (!(link instanceof page.window.HTMLElement)) throw new Error(`No title link on ${id}`);
      return link;
    };

    it("makes each title a link to the session, and keeps focus on it after opening", async () => {
      const page = openViewer({ docs: [plan("mm_one"), plan("mm_two")] });
      await page.settle();
      expect(titleLink(page, "mm_two").getAttribute("href")).toBe("#mm_two");
      expect(titleLink(page, "mm_one").getAttribute("aria-current")).toBe("true");
      expect(titleLink(page, "mm_two").hasAttribute("aria-current")).toBe(false);

      titleLink(page, "mm_two").focus();
      titleLink(page, "mm_two").click(); // what Enter does on a link
      await page.settle();
      expect(page.window.location.hash).toBe("#mm_two");
      expect(page.document.querySelector("#session-name")?.textContent).toBe("Session mm_two");
      expect(page.document.activeElement?.getAttribute("data-focus")).toBe("open:mm_two");
      expect(titleLink(page, "mm_two").getAttribute("aria-current")).toBe("true");
    });

    it("leaves a new-tab click on a title to the browser", async () => {
      const page = openViewer({ docs: [plan("mm_one"), plan("mm_two")] });
      await page.settle();
      const opened: string[] = [];
      // happy-dom follows an unhandled link click with window.open, where a browser would open the tab.
      Reflect.set(page.window, "open", (url: string) => opened.push(url));
      const event = new page.window.MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true });
      titleLink(page, "mm_two").dispatchEvent(event);
      await page.settle();
      expect(opened).toEqual(["http://localhost:4040/#mm_two"]);
      expect(page.document.querySelector("#session-name")?.textContent).toBe("Session mm_one");
    });

    it("hands focus to the sessions button when a keyboard pick closes the drawer", async () => {
      const page = openViewer({ docs: [plan("mm_one"), plan("mm_two")] });
      await page.settle();
      page.document.body.classList.add("sessions-open");
      titleLink(page, "mm_two").focus();
      titleLink(page, "mm_two").click();
      await page.settle();
      expect(page.document.body.classList.contains("sessions-open")).toBe(false);
      expect(page.document.activeElement?.id).toBe("sessions-toggle");
    });
  });

  describe("flat session lists", () => {

    /** Newest first across two repositories, so grouping pulls mm_c up beside mm_a, above the newer mm_b. */
    function twoRepos() {
      const [a, b, c] = [plan("mm_a"), plan("mm_b"), plan("mm_c")];
      return openViewer({ docs: [a, b, c], items: [listItem(a, inRepo("one")), listItem(b, { ...inRepo("two"), blockedTasks: 1 }), listItem(c, { ...inRepo("one"), blockedTasks: 1 })] });
    }

    it("shows every session newest first in the Recent view, says which repository each is from, and remembers the choice", async () => {
      const page = twoRepos();
      await page.settle();
      expect(order(page)).toEqual(["mm_a", "mm_c", "mm_b"]);

      page.click("#recent-toggle");
      expect(order(page)).toEqual(["mm_a", "mm_b", "mm_c"]);
      expect(page.document.querySelector(".session-group")).toBeNull();
      expect(page.row("mm_b")?.querySelector(".session-sub")?.textContent).toContain("two");
      expect(page.document.querySelector("#recent-toggle")?.getAttribute("aria-pressed")).toBe("true");
      expect(page.window.localStorage.getItem("synapse.sessionsRecent")).toBe("1");

      page.click("#recent-toggle");
      expect(order(page)).toEqual(["mm_a", "mm_c", "mm_b"]);
      expect(page.window.localStorage.getItem("synapse.sessionsRecent")).toBe("0");
    });

    it("lists text matches flat, newest first", async () => {
      const page = twoRepos();
      await page.settle();
      page.type("#session-search", "session");
      expect(order(page)).toEqual(["mm_a", "mm_b", "mm_c"]);
      expect(page.document.querySelector(".session-group")).toBeNull();
      page.type("#session-search", "");
      expect(page.document.querySelectorAll(".session-group").length).toBe(2);
    });

    it("lists status matches flat, newest first", async () => {
      const page = twoRepos();
      await page.settle();
      page.click('#session-status [data-status="blocked"]');
      expect(order(page)).toEqual(["mm_b", "mm_c"]);
      expect(page.document.querySelector(".session-group")).toBeNull();
    });

    it("says so when a flat list includes an archived session", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two], items: [listItem(one), listItem(two, { archivedAt: two.updatedAt })] });
      await page.settle();
      page.type("#session-search", "mm_two");
      expect(page.row("mm_two")?.classList.contains("archived")).toBe(true);
      expect(page.row("mm_two")?.querySelector(".session-sub")?.textContent).toContain("archived");
      expect(page.row("mm_two")?.querySelector('[data-action="restore"]')).not.toBeNull();
    });
  });

  describe("holding the list still", () => {
    const list = (page: ReturnType<typeof openViewer>) => {
      const el = page.document.querySelector("#session-list");
      if (!el) throw new Error("No list");
      return el;
    };
    const point = (page: ReturnType<typeof openViewer>, type: "pointerenter" | "pointerleave") => list(page).dispatchEvent(new page.window.Event(type));
    /** An update that makes `id` the newest session, under a new title. */
    /** Sessions updated at the same moment, so the list keeps the server's order for them however fast they were made. */
    function tie<T extends MindmapDocument[]>(...docs: T): T {
      const at = now();
      for (const doc of docs) doc.updatedAt = at;
      return docs;
    }
    const touch = (page: ReturnType<typeof openViewer>, doc: MindmapDocument) =>
      page.emit({ type: "mindmap_updated", id: doc.id, item: listItem(doc, { title: "Touched", updatedAt: new Date(Date.now() + 60_000).toISOString() }) });

    it("keeps rows where they are while the pointer is over the list, then applies the order", async () => {
      const [one, two, three] = tie(plan("mm_one"), plan("mm_two"), plan("mm_three"));
      const page = openViewer({ docs: [one, two, three] });
      await page.settle();
      point(page, "pointerenter");
      touch(page, three);
      await page.settle();
      expect(order(page)).toEqual(["mm_one", "mm_two", "mm_three"]);
      expect(page.row("mm_three")?.textContent).toContain("Touched");

      point(page, "pointerleave");
      expect(order(page)).toEqual(["mm_three", "mm_one", "mm_two"]);
    });

    it("keeps groups in place too", async () => {
      const [one, two] = tie(plan("mm_one"), plan("mm_two"));
      const page = openViewer({ docs: [one, two], items: [listItem(one, inRepo("a")), listItem(two, inRepo("b"))] });
      await page.settle();
      point(page, "pointerenter");
      page.emit({ type: "mindmap_updated", id: "mm_two", item: listItem(two, { ...inRepo("b"), updatedAt: new Date(Date.now() + 60_000).toISOString() }) });
      await page.settle();
      expect(order(page)).toEqual(["mm_one", "mm_two"]);
      point(page, "pointerleave");
      expect(order(page)).toEqual(["mm_two", "mm_one"]);
    });

    it("holds the Recent view and adds a new session at the end", async () => {
      const [one, two] = tie(plan("mm_one"), plan("mm_two"));
      const page = openViewer({ docs: [one, two] });
      await page.settle();
      page.click("#recent-toggle");
      point(page, "pointerenter");
      const added = plan("mm_new");
      page.server.docs.push(added);
      touch(page, two);
      page.emit({ type: "mindmap_updated", id: "mm_new", item: listItem(added, { updatedAt: new Date(Date.now() + 120_000).toISOString() }) });
      await page.settle();
      expect(order(page)).toEqual(["mm_one", "mm_two", "mm_new"]);

      point(page, "pointerleave");
      expect(order(page)).toEqual(["mm_new", "mm_two", "mm_one"]);
    });

    it("keeps holding after the sessions are read again, as they are after archiving a row", async () => {
      const [one, two, three] = tie(plan("mm_one"), plan("mm_two"), plan("mm_three"));
      const page = openViewer({ docs: [one, two, three] });
      await page.settle();
      point(page, "pointerenter");
      page.server.items = [listItem(three), listItem(one), listItem(two)];
      page.click("#refresh-btn");
      await page.settle();
      expect(order(page)).toEqual(["mm_one", "mm_two", "mm_three"]);
    });

    it("holds while a row has keyboard focus, through redraws, until focus leaves the list", async () => {
      const [one, two, three] = tie(plan("mm_one"), plan("mm_two"), plan("mm_three"));
      const page = openViewer({ docs: [one, two, three] });
      await page.settle();
      const link = page.row("mm_two")?.querySelector("a");
      if (!(link instanceof page.window.HTMLElement)) throw new Error("No link");
      link.focus();
      touch(page, three);
      await page.settle();
      touch(page, three);
      await page.settle();
      expect(order(page)).toEqual(["mm_one", "mm_two", "mm_three"]);

      const search = page.document.querySelector("#session-search");
      if (!(search instanceof page.window.HTMLElement)) throw new Error("No search box");
      search.focus();
      await page.settle();
      expect(order(page)).toEqual(["mm_three", "mm_one", "mm_two"]);
    });
  });

  describe("pinned sessions", () => {
    function threeSessions(hash = "", fields: Partial<MindmapListItem> = {}) {
      const [a, b, c] = [plan("mm_a"), plan("mm_b"), plan("mm_c")];
      return openViewer({ docs: [a, b, c], items: [listItem(a, inRepo("one")), listItem(b, inRepo("two")), listItem(c, { ...inRepo("one"), ...fields })], hash });
    }
    const pin = (page: ReturnType<typeof openViewer>, id: string) => page.click(`.session-item[data-session-id="${id}"] [data-action="pin"]`);
    const groupNames = (page: ReturnType<typeof openViewer>) => [...page.document.querySelectorAll(".session-group-name")].map((el) => el.textContent);
    const marked = (page: ReturnType<typeof openViewer>) => [...page.document.querySelectorAll(".session-item:has(.pin-mark)")].map((el) => el.getAttribute("data-session-id"));
    const stored = (page: ReturnType<typeof openViewer>) => page.window.localStorage.getItem("synapse.pins");

    it("shows them first, in the order pinned, and takes them out of their repository's group", async () => {
      const page = threeSessions();
      await page.settle();
      pin(page, "mm_b");
      pin(page, "mm_c");
      expect(groupNames(page)).toEqual(["Pinned", "one"]);
      expect(order(page)).toEqual(["mm_b", "mm_c", "mm_a"]);
      expect(page.row("mm_b")?.querySelector(".session-sub")?.textContent).toContain("two");
      expect(page.row("mm_b")?.querySelector('[data-action="pin"]')?.textContent).toBe("Unpin");
      expect(marked(page)).toEqual([]);
      expect(stored(page)).toBe(JSON.stringify(["mm_b", "mm_c"]));

      page.click("#recent-toggle");
      expect(order(page)).toEqual(["mm_b", "mm_c", "mm_a"]);
      expect(marked(page)).toEqual(["mm_b", "mm_c"]);

      // Filter results keep their own order.
      page.type("#session-search", "session");
      expect(order(page)).toEqual(["mm_a", "mm_b", "mm_c"]);
      expect(marked(page)).toEqual(["mm_b", "mm_c"]);
      page.type("#session-search", "");
      page.click("#recent-toggle");

      pin(page, "mm_b");
      pin(page, "mm_c");
      expect(groupNames(page)).toEqual(["one", "two"]);
    });

    it("puts them first in their overview lane, marked and without a pin button", async () => {
      const page = threeSessions("#overview");
      await page.settle();
      pin(page, "mm_c");
      const cards = [...page.document.querySelectorAll(".agent-card")];
      expect(cards.map((el) => el.getAttribute("data-session-id"))).toEqual(["mm_c", "mm_a", "mm_b"]);
      expect(cards.map((el) => el.querySelector(".pin-mark") !== null)).toEqual([true, false, false]);
      expect(page.document.querySelector("#overview [data-action]")).toBeNull();
    });

    it("moves a row as soon as it's pinned, even while the list is held", async () => {
      const page = threeSessions();
      await page.settle();
      page.document.querySelector("#session-list")?.dispatchEvent(new page.window.Event("pointerenter"));
      pin(page, "mm_b");
      expect(order(page)).toEqual(["mm_b", "mm_a", "mm_c"]);
    });

    it("steps through the list as shown with Alt and the arrows", async () => {
      const page = threeSessions();
      await page.settle();
      pin(page, "mm_b");
      page.document.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
      await page.settle();
      expect(page.window.location.hash).toBe("#mm_b");
    });

    it("picks up pins from another tab, but not under the pointer", async () => {
      const page = threeSessions();
      await page.settle();
      const list = page.document.querySelector("#session-list");
      const elsewhere = () => {
        page.window.localStorage.setItem("synapse.pins", JSON.stringify(["mm_b"]));
        page.window.dispatchEvent(new page.window.StorageEvent("storage", { key: "synapse.pins" }));
      };
      list?.dispatchEvent(new page.window.Event("pointerenter"));
      elsewhere();
      expect(order(page)).toEqual(["mm_a", "mm_c", "mm_b"]);
      list?.dispatchEvent(new page.window.Event("pointerleave"));
      expect(order(page)).toEqual(["mm_b", "mm_a", "mm_c"]);
    });

    it("leaves them out of a group's Archive done", async () => {
      const [a, b] = [plan("mm_a"), plan("mm_b")];
      const done = { ...inRepo("one"), totalTasks: 1, completedTasks: 1 };
      const page = openViewer({ docs: [a, b], items: [listItem(a, done), listItem(b, done)] });
      await page.settle();
      pin(page, "mm_a");
      page.click("[data-archive-finished]");
      await page.settle();
      expect(page.server.archived).toEqual([["mm_b", true]]);
    });

    it("leaves out one pinned in another tab, even while the list is held", async () => {
      const [a, b] = [plan("mm_a"), plan("mm_b")];
      const done = { ...inRepo("one"), totalTasks: 1, completedTasks: 1 };
      const page = openViewer({ docs: [a, b], items: [listItem(a, done), listItem(b, done)] });
      await page.settle();
      page.document.querySelector("#session-list")?.dispatchEvent(new page.window.Event("pointerenter"));
      page.window.localStorage.setItem("synapse.pins", JSON.stringify(["mm_a"]));
      page.window.dispatchEvent(new page.window.StorageEvent("storage", { key: "synapse.pins" }));
      expect(page.document.querySelector("[data-archive-finished]")?.textContent).toBe("Archive 1 done");
      page.click("[data-archive-finished]");
      await page.settle();
      expect(page.server.archived).toEqual([["mm_b", true]]);
    });

    it("gives an archived session its place back when restored, and drops the pin of a deleted one", async () => {
      const page = threeSessions();
      await page.settle();
      pin(page, "mm_b");
      pin(page, "mm_c");
      page.click('.session-item[data-session-id="mm_b"] [data-action="archive"]');
      await page.settle();
      expect(order(page)).toEqual(["mm_c", "mm_a"]);
      page.click(".toast button");
      await page.settle();
      expect(order(page)).toEqual(["mm_b", "mm_c", "mm_a"]);

      page.emit({ type: "mindmap_deleted", id: "mm_b" });
      await page.settle();
      expect(stored(page)).toBe(JSON.stringify(["mm_c"]));
    });
  });

  describe("the Activity tab", () => {
    const entries = (page: ReturnType<typeof openViewer>) => [...page.document.querySelectorAll(".activity-item")].map((el) => el.textContent ?? "");
    const toggle = "[data-toggle-file-events]";

    function busyDoc() {
      const doc = plan("mm_one");
      const timestamp = now();
      doc.activityLog = [
        { timestamp, message: "File modify: src/a.ts", nodeId: NodeId.parse("mm_one_first"), file: "src/a.ts" },
        { timestamp, message: 'Task "First" marked completed', nodeId: NodeId.parse("mm_one_first") },
        { timestamp, message: "[MODIFY] src/b.ts — logged by the agent", nodeId: NodeId.parse("mm_one_second"), file: "src/b.ts" },
        { timestamp, message: "File delete: src/c.ts", nodeId: NodeId.parse("mm_one_second"), file: "src/c.ts" },
      ];
      return doc;
    }

    it("shows task history first, and what the agent logged, with file events a click away", async () => {
      const page = openViewer({ docs: [busyDoc()] });
      await page.settle();
      page.click('.sidebar-tab[data-tab="activity"]');
      expect(entries(page).some((e) => e.includes("File "))).toBe(false);
      expect(entries(page).some((e) => e.includes("marked completed"))).toBe(true);
      expect(entries(page).some((e) => e.includes("logged by the agent"))).toBe(true);
      expect(page.document.querySelector(toggle)?.textContent).toContain("(2)");
      expect(page.document.querySelector(toggle)?.getAttribute("aria-expanded")).toBe("false");

      page.click(toggle);
      expect(entries(page).length).toBe(4);
      expect(page.document.querySelector(toggle)?.getAttribute("aria-expanded")).toBe("true");
    });

    it("keeps file events showing while stepping through them", async () => {
      const page = openViewer({ docs: [busyDoc()] });
      await page.settle();
      page.click('.sidebar-tab[data-tab="activity"]');
      page.click(toggle);
      page.click(".activity-item");
      expect(page.document.querySelector(".node-group.selected")?.getAttribute("data-node-id")).toBe("mm_one_first");
      expect(entries(page).length).toBe(4);
    });

    it("explains a log that holds only file events", async () => {
      const doc = plan("mm_one");
      doc.activityLog = [{ timestamp: now(), message: "File create: src/a.ts", file: "src/a.ts" }];
      const page = openViewer({ docs: [doc] });
      await page.settle();
      page.click('.sidebar-tab[data-tab="activity"]');
      expect(entries(page)).toEqual([]);
      expect(page.document.querySelector("#sidebar-content")?.textContent).toContain("Only auto-detected file changes so far");
    });

    it("shows a logged file's action as a badge, with its card below, and a status change's icon", async () => {
      const doc = plan("mm_one");
      const nodeId = NodeId.parse("mm_one_first");
      doc.activityLog = [
        { timestamp: now(), message: 'Task "First" marked blocked', nodeId, status: "blocked" },
        { timestamp: now(), message: `[CREATE] src/a.ts (1 add) (on "${doc.nodes[nodeId]?.label}")`, nodeId, file: "src/a.ts" },
      ];
      const page = openViewer({ docs: [doc] });
      await page.settle();
      page.click('.sidebar-tab[data-tab="activity"]');
      expect(page.document.querySelector(".activity-item .status-icon")?.getAttribute("aria-label")).toBe("Blocked");
      expect(page.document.querySelector(".activity-item .action-badge")?.textContent).toBe("create");
      expect(page.document.querySelector(".activity-on")?.textContent).toBe(`on ${doc.nodes[nodeId]?.label}`);
      expect(entries(page).join()).not.toContain("[CREATE]");
    });

    it("marks each child task with its status's icon in the Inspector", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      const icons = [...page.document.querySelectorAll(".child-item .status-icon")];
      expect(icons.length).toBe(1);
      expect(icons.every((el) => el.getAttribute("role") === "img" && el.getAttribute("aria-label"))).toBe(true);
    });

    it("has no toggle without file events", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      page.click('.sidebar-tab[data-tab="activity"]');
      expect(page.document.querySelector(toggle)).toBeNull();
    });
  });

  it("clears a file highlight when another card is picked", async () => {
    const doc = plan("mm_one");
    const worked = addChild(doc, { type: "task", label: "With a file", id: "mm_one_file" });
    worked.files.push({ path: "a.ts", action: "modify", changes: [], timestamp: doc.updatedAt });
    const page = openViewer({ docs: [doc] });
    await page.settle();
    const card = (id: string) => `.node-group[data-node-id="${id}"]`;
    page.click(card("mm_one_file"));
    page.click(".file-path");
    expect(page.document.querySelector(card("mm_one_file"))?.classList.contains("file-highlighted")).toBe(true);

    page.click(card("mm_one_phase"));
    expect(page.document.querySelector(".node-group.file-highlighted")).toBeNull();
  });

  it("draws the session's timeline, and a status mark shows its task", async () => {
    const doc = plan("mm_one");
    const start = Date.parse(doc.updatedAt) - 30 * 60_000;
    const minute = (m: number) => Timestamp.parse(new Date(start + m * 60_000).toISOString());
    doc.createdAt = minute(0);
    doc.activityLog = [
      { timestamp: minute(20), message: 'Task "First" marked blocked', nodeId: NodeId.parse("mm_one_first"), status: "blocked" },
      { timestamp: minute(1), message: 'Started task "First"', nodeId: NodeId.parse("mm_one_first"), status: "in_progress" },
      { timestamp: minute(0), message: 'Created mindmap "Session mm_one"' },
    ];
    const page = openViewer({ docs: [doc] });
    await page.settle();
    const bar = page.document.querySelector("#timeline");
    expect(bar?.hasAttribute("hidden")).toBe(false);
    expect(bar?.querySelectorAll(".tl-mark").length).toBe(2);
    expect(bar?.querySelectorAll(".tl-tick").length).toBe(1);
    expect(bar?.querySelectorAll(".tl-blocked").length).toBe(1);
    expect(bar?.querySelectorAll(".tl-quiet").length).toBe(2);

    page.click(".tl-mark-blocked");
    expect(page.document.querySelector(".node-group.selected")?.getAttribute("data-node-id")).toBe("mm_one_first");

    page.click("#overview-btn");
    await page.settle();
    expect(bar?.hasAttribute("hidden")).toBe(true);
  });

  it("shows what a blocked task is waiting on, on its card", async () => {
    const doc = plan("mm_one");
    const waiting = "Waiting on the staging API key from the platform team before the smoke tests can run against real billing";
    const first = doc.nodes[NodeId.parse("mm_one_first")];
    const second = doc.nodes[NodeId.parse("mm_one_second")];
    if (first?.type !== "task" || second?.type !== "task") throw new Error("plan() has two tasks");
    first.status = "blocked";
    first.notes = waiting;
    second.notes = waiting;
    const page = openViewer({ cards: true, docs: [doc] });
    await page.settle();
    const card = (id: string) => page.document.querySelector(`.node-group[data-node-id="${id}"]`);
    const blockedLines = [...(card("mm_one_first")?.querySelectorAll(".node-blocked-note") ?? [])].map((el) => el.textContent ?? "");
    expect(blockedLines.length).toBe(2);
    expect(blockedLines[0]).toStartWith("⚠ Waiting on the staging");
    expect(blockedLines[1]).toEndWith("…");
    // A note on a task that isn't blocked stays one muted line.
    expect(card("mm_one_second")?.querySelectorAll(".node-blocked-note").length).toBe(0);
    expect(card("mm_one_second")?.querySelector(".node-meta-text")?.textContent).toStartWith("💬 ");
    // The card grows to fit the second line.
    const height = (id: string) => Number(card(id)?.querySelector(".node-rect")?.getAttribute("height"));
    expect(height("mm_one_first")).toBe(height("mm_one_second") + 13);
  });

  describe("command menu", () => {
    type Page = ReturnType<typeof openViewer>;
    const isOpen = (page: Page) => page.document.querySelector("#command-menu")?.hasAttribute("open");
    const labels = (page: Page) => [...page.document.querySelectorAll(".command-label")].map((el) => el.textContent);
    const key = (page: Page, selector: string, init: { key: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }) =>
      page.document.querySelector(selector)?.dispatchEvent(new page.window.KeyboardEvent("keydown", { bubbles: true, ...init }));
    const type = (page: Page, text: string) => {
      const input = page.document.querySelector("#command-input");
      if (!(input instanceof page.window.HTMLInputElement)) throw new Error("No command box");
      input.value = text;
      input.dispatchEvent(new page.window.Event("input", { bubbles: true }));
    };

    it("opens a session by part of its title, and closes", async () => {
      const page = openViewer({ docs: [plan("mm_one"), plan("mm_two")] });
      await page.settle();
      key(page, "body", { key: "k", metaKey: true });
      expect(isOpen(page)).toBe(true);
      expect(labels(page)[0]).toBe("Session mm_two"); // the open session isn't somewhere to go
      type(page, "two");
      key(page, "#command-input", { key: "Enter" });
      await page.settle();
      expect(isOpen(page)).toBe(false);
      expect(page.window.location.hash).toBe("#mm_two");
    });

    it("runs an action picked with the arrows, wrapping around, and offers only what's possible", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      key(page, "body", { key: "k", ctrlKey: true });
      expect(labels(page)).toContain("Fit the whole map");
      expect(labels(page)).not.toContain("Catch up on the next changed card"); // nothing to catch up on
      key(page, "#command-input", { key: "ArrowUp" });
      expect(page.document.querySelector('.command[aria-selected="true"] .command-label')?.textContent).toBe(labels(page).at(-1) ?? "");
      type(page, "overview");
      key(page, "#command-input", { key: "Enter" });
      expect(page.document.body.classList.contains("overview-open")).toBe(true);
      key(page, "body", { key: "k", metaKey: true });
      expect(labels(page)).not.toContain("Fit the whole map");
    });

    it("stays shut over another dialog, and leaves Ctrl+K alone in a text box on macOS only", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      const on = (platform: string) => Object.defineProperty(page.window.navigator, "platform", { value: platform, configurable: true });
      on("Win32");
      key(page, "#map-search", { key: "k", ctrlKey: true });
      expect(isOpen(page)).toBe(true);
      key(page, "#command-input", { key: "k", ctrlKey: true });
      expect(isOpen(page)).toBe(false);
      on("MacIntel");
      key(page, "body", { key: "k", metaKey: true });
      key(page, "#command-input", { key: "k", ctrlKey: true });
      expect(isOpen(page)).toBe(true);
      key(page, "#command-input", { key: "k", metaKey: true });
      key(page, "#map-search", { key: "k", ctrlKey: true });
      expect(isOpen(page)).toBe(false);
      page.press("body", "?");
      key(page, "body", { key: "k", metaKey: true });
      expect(isOpen(page)).toBe(false);
    });

    it("escapes a session's title and leaves archived sessions out", async () => {
      const [one, two, three] = [plan("mm_one"), plan("mm_two"), plan("mm_three")];
      const items = [listItem(one), listItem(two, { title: "<img src=x>" }), listItem(three, { archivedAt: three.updatedAt })];
      const page = openViewer({ docs: [one, two, three], items });
      await page.settle();
      key(page, "body", { key: "k", metaKey: true });
      expect(labels(page)).toContain("<img src=x>");
      expect(page.document.querySelector("#command-list img")).toBeNull();
      expect(labels(page)).not.toContain("Session mm_three");
    });

    it("fits the map with Shift+1 and zooms to the selected branch with Shift+2, but not while typing", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      page.click("#zoom-in");
      const zoomed = page.transform();
      key(page, "#map-search", { key: "!", code: "Digit1", shiftKey: true });
      expect(page.transform()).toBe(zoomed);
      key(page, "body", { key: "!", code: "Digit1", shiftKey: true });
      const fitted = page.transform();
      expect(fitted).not.toBe(zoomed);
      page.click("#zoom-in");
      key(page, "body", { key: '"', code: "Digit2", shiftKey: true });
      expect(page.transform()).not.toBe(zoomed);
    });

    it("keeps focus in the box when something else in the menu is clicked", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      key(page, "body", { key: "k", metaKey: true });
      type(page, "zzzz");
      const press = (selector: string) => {
        const e = new page.window.MouseEvent("mousedown", { bubbles: true, cancelable: true });
        page.document.querySelector(selector)?.dispatchEvent(e);
        return e.defaultPrevented; // the browser moves focus unless the page prevents it
      };
      expect(press(".command-none")).toBe(true);
      expect(press("#command-input")).toBe(false);
    });

    it("brings the selected card back before zooming to it with Shift+2", async () => {
      const doc = plan("mm_one");
      const page = openViewer({ docs: [doc] });
      await page.settle();
      const card = () => page.document.querySelector('.node-group[data-node-id="mm_one_first"]');
      page.click('.node-group[data-node-id="mm_one_first"]');
      page.click('#view-switcher [data-mode="hld"]');
      expect(card()).toBeNull();
      key(page, "body", { key: "@", code: "Digit2", shiftKey: true });
      expect(card()).not.toBeNull();
    });
  });

  describe("answering a waiting agent", () => {
    function blockedPlan(id: string) {
      const doc = plan(id);
      const task = doc.nodes[NodeId.parse(`${id}_first`)];
      if (task?.type !== "task") throw new Error("plan() has two tasks");
      task.status = "blocked";
      task.notes = "Which key?";
      return { doc, task };
    }

    /** The first task of mm_one open in the Inspector, with an agent waiting on it unless `waiting` is false. */
    async function openTask(docs: MindmapDocument[], { waiting = true } = {}) {
      const page = openViewer({ docs });
      await page.settle();
      /** What the server says about one session's questions. */
      const tell = async (questions: Record<string, { id: string; state: string; previous?: string }>, id = "mm_one") => {
        page.emit({ type: "questions", id, questions });
        await page.settle();
      };
      const ask = (state = "open", question = "q_1", previous?: string) => tell({ mm_one_first: { id: question, state, previous } });
      if (waiting) await ask();
      page.click('.node-group[data-node-id="mm_one_first"]');
      const box = () => {
        const el = page.document.querySelector("#reply-text");
        return el instanceof page.window.HTMLTextAreaElement ? el : null;
      };
      const type = (value: string) => {
        const el = box();
        if (!el) throw new Error("No answer box");
        el.focus();
        el.value = value;
        el.dispatchEvent(new page.window.Event("input", { bubbles: true }));
      };
      const button = () => page.document.querySelector("[data-send-answer]");
      const note = () => page.document.querySelector(".reply-note")?.textContent ?? "";
      const send = async () => {
        page.click("[data-send-answer]");
        await page.settle();
      };
      /** A live update to the open session. */
      const update = async (doc: MindmapDocument) => {
        page.server.docs = page.server.docs.map((d) => (d.id === doc.id ? doc : d));
        page.emit({ type: "mindmap_updated", id: doc.id, item: listItem(doc, { updatedAt: Timestamp.parse(new Date(Date.now() + 1000).toISOString()) }) });
        await page.settle();
      };
      return { page, box, type, button, note, send, tell, ask, update };
    }

    /** Presses a key wherever the focus is. */
    const pressFocused = (page: ReturnType<typeof openViewer>, key: string, init: { metaKey?: boolean; ctrlKey?: boolean } = {}) =>
      page.document.activeElement?.dispatchEvent(new page.window.KeyboardEvent("keydown", { key, bubbles: true, ...init }));
    const overviewOpen = (page: ReturnType<typeof openViewer>) => page.document.body.classList.contains("overview-open");

    it("has a box only while an agent is waiting", async () => {
      const { box, ask, tell } = await openTask([blockedPlan("mm_one").doc], { waiting: false });
      expect(box()).toBeNull();
      await ask();
      expect(box()).not.toBeNull();
      await tell({});
      expect(box()).toBeNull();
    });

    it("has none for a blocked task nobody is waiting on, or in a file opened from disk", async () => {
      const { page, box, tell } = await openTask([blockedPlan("mm_one").doc]);
      const file = new page.window.File([JSON.stringify(blockedPlan("mm_disk").doc)], "disk.json");
      const input = page.document.querySelector("#file-upload");
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input?.dispatchEvent(new page.window.Event("change"));
      await page.settle();
      await tell({ mm_disk_first: { id: "q_9", state: "open" } }, "mm_disk");
      page.click('.node-group[data-node-id="mm_disk_first"]');
      expect(page.document.querySelector("#sidebar-content .notes-box")?.textContent).toContain("Which key?");
      expect(box()).toBeNull();
    });

    it("sends the answer once, and says delivered only when the server does", async () => {
      const { page, box, type, button, note, send, ask } = await openTask([blockedPlan("mm_one").doc]);
      expect(button()?.textContent).toBe("Send");
      expect(button()?.hasAttribute("disabled")).toBe(true);
      type("  \n ");
      expect(button()?.hasAttribute("disabled")).toBe(true);
      type("Staging,\nплюс ключ 🔑");
      page.click("[data-send-answer]");
      await send();
      expect(page.server.answers).toEqual([{ mindmapId: "mm_one", nodeId: "mm_one_first", questionId: "q_1", answer: "Staging,\nплюс ключ 🔑" }]);
      expect(note()).toContain("Waiting for the agent to collect it");
      expect(box()?.hasAttribute("readonly")).toBe(true);
      await ask("sent");
      expect(note()).not.toContain("Delivered");
      await ask("delivered");
      expect(note()).toBe("Delivered to the agent.");
      expect(button()).toBeNull();
      page.click('.node-group[data-node-id="mm_one_second"]');
      page.click('.node-group[data-node-id="mm_one_first"]');
      expect(box()).toBeNull();
    });

    it("clears the kept box when a new question opens on the same task after delivery", async () => {
      const { box, type, button, send, ask } = await openTask([blockedPlan("mm_one").doc]);
      type("Use staging");
      await send();
      await ask("delivered");
      await ask("open", "q_2", "q_1");
      expect(box()?.value).toBe("");
      expect(box()?.hasAttribute("readonly")).toBe(false);
      expect(button()?.hasAttribute("disabled")).toBe(true);
    });

    it("sends with ⌘↵ or Ctrl+Enter, and not with Enter alone", async () => {
      for (const key of [{ metaKey: true }, { ctrlKey: true }]) {
        const { page, type } = await openTask([blockedPlan("mm_one").doc]);
        type("yes");
        pressFocused(page, "Enter");
        await page.settle();
        expect(page.server.answers).toEqual([]);
        pressFocused(page, "Enter", key);
        pressFocused(page, "Enter", key);
        await page.settle();
        expect(page.server.answers.length).toBe(1);
      }
    });

    it("says why when the server refuses it", async () => {
      const { page, type, note, send } = await openTask([blockedPlan("mm_one").doc]);
      page.server.refuseAnswer = "No agent is waiting for that answer any more";
      type("yes");
      await send();
      expect(note()).toBe("Not sent: No agent is waiting for that answer any more.");
    });

    it("says plainly when the agent stopped waiting before collecting, and keeps the text", async () => {
      const { box, type, note, send, ask } = await openTask([blockedPlan("mm_one").doc]);
      type("Use staging");
      await send();
      await ask("missed");
      expect(note()).toContain("did not reach the agent");
      expect(note()).not.toContain("Delivered");
      expect(box()?.value).toBe("Use staging");
      await ask("open", "q_2");
      expect(note()).toContain("did not reach the agent");
      expect(box()?.hasAttribute("readonly")).toBe(false);
    });

    it("doesn't offer to send what another page already answered", async () => {
      const { type, button, note, ask } = await openTask([blockedPlan("mm_one").doc]);
      type("Mine");
      await ask("sent");
      expect(note()).toContain("already been sent");
      expect(button()).toBeNull();
    });

    it("keeps the box, button and typing through redraws and the agent giving up", async () => {
      const { doc, task } = blockedPlan("mm_one");
      const { page, box, type, button, note, tell, update } = await openTask([doc]);
      type("yes, but d");
      box()?.setSelectionRange(2, 4);
      const [before, send] = [box(), button()];
      before?.dispatchEvent(new page.window.Event("compositionstart", { bubbles: true }));
      task.notes = "Changed";
      await update(doc);
      expect(page.document.querySelector("#sidebar-content .notes-box")?.textContent).toBe("Changed");
      expect(box() === before).toBe(true);
      expect(button() === send).toBe(true);
      expect([box()?.selectionStart, box()?.selectionEnd]).toEqual([2, 4]);
      task.status = "in_progress";
      await update(doc);
      await tell({});
      expect(box() === before).toBe(true);
      expect(page.document.activeElement === before).toBe(true);
      expect(note()).toContain("can't be sent");
      pressFocused(page, "o");
      expect(overviewOpen(page)).toBe(false);
      page.click("[data-discard-reply]");
      expect(box()).toBeNull();
    });

    it("keeps taking your keys when the task is removed as you type", async () => {
      const { doc, task } = blockedPlan("mm_one");
      const { page, box, type, update, button, note } = await openTask([doc]);
      type("yes, but d");
      const before = box();
      Reflect.deleteProperty(doc.nodes, task.id);
      for (const node of Object.values(doc.nodes)) node.children = node.children.filter((id) => id !== task.id);
      await update(doc);
      await update(doc);
      expect(box() === before).toBe(true);
      expect(page.document.activeElement === before).toBe(true);
      expect(box()?.value).toBe("yes, but d");
      expect(note()).toContain("removed");
      expect(button()).toBeNull();
      pressFocused(page, "o");
      expect(overviewOpen(page)).toBe(false);
      page.click('.node-group[data-node-id="mm_one_second"]');
      box()?.blur();
      page.click('.node-group[data-node-id="mm_one_phase"]');
      expect(box()).toBeNull();
    });

    it("keeps taking your keys when the session is deleted as you type", async () => {
      const { doc } = blockedPlan("mm_one");
      const { page, box, type } = await openTask([doc, plan("mm_two")]);
      type("yes, but d");
      const before = box();
      page.server.docs = page.server.docs.filter((d) => d.id !== doc.id);
      page.server.items = page.server.items.filter((s) => s.id !== doc.id);
      page.emit({ type: "mindmap_deleted", id: doc.id });
      await page.settle();
      expect(page.window.location.hash).toBe("#mm_two");
      expect(box() === before).toBe(true);
      expect(page.document.activeElement === before).toBe(true);
      pressFocused(page, "o");
      expect(overviewOpen(page)).toBe(false);
      page.click("[data-discard-reply]");
      expect(box()).toBeNull();
    });

    it("keeps each task's and session's answer to itself", async () => {
      // Both sessions use the same node ids, as copies of one plan would.
      const { doc } = blockedPlan("mm_one");
      const other = { ...structuredClone(doc), id: blockedPlan("mm_two").doc.id, title: "Session mm_two" };
      const { page, box, type, tell } = await openTask([doc, other]);
      await tell({ mm_one_first: { id: "q_2", state: "open" } }, "mm_two");
      type("For the first");
      page.click('.session-item[data-session-id="mm_two"] .session-title-text');
      await page.settle();
      page.click('.node-group[data-node-id="mm_one_first"]');
      expect(box()?.value).toBe("");
      page.click('.session-item[data-session-id="mm_one"] .session-title-text');
      await page.settle();
      page.click('.node-group[data-node-id="mm_one_first"]');
      expect(box()?.value).toBe("For the first");
    });

    it("leaves keys typed in the box alone", async () => {
      const { page, box, type } = await openTask([blockedPlan("mm_one").doc, plan("mm_two")]);
      type("o");
      for (const key of ["o", "n", "/", "?", "]"]) page.press("#reply-text", key);
      box()?.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
      await page.settle();
      expect(page.window.location.hash).toBe("#mm_one");
      expect(page.document.querySelector("#shortcuts")?.hasAttribute("open")).toBe(false);
      expect(page.document.activeElement === box()).toBe(true);
    });
  });

  describe("keyboard shortcuts", () => {
    const dialog = (page: ReturnType<typeof openViewer>) => page.document.querySelector("#shortcuts");
    const isOpen = (page: ReturnType<typeof openViewer>) => dialog(page)?.hasAttribute("open");

    it("shows and hides the list with ?", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      expect(isOpen(page)).toBe(false);

      page.press("body", "?");
      expect(isOpen(page)).toBe(true);
      expect(dialog(page)?.querySelectorAll("tr").length).toBeGreaterThan(5);
      expect(dialog(page)?.textContent).toContain("Go to the find box");

      page.press("#shortcuts-close", "?");
      expect(isOpen(page)).toBe(false);
    });

    it("opens from the legend and closes with its button", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      page.click("#shortcuts-btn");
      expect(isOpen(page)).toBe(true);
      page.click("#shortcuts-close");
      expect(isOpen(page)).toBe(false);
    });

    it("opens from the ? button in the controls, which no longer hides the legend", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      const legendClosed = () => page.document.body.classList.contains("legend-closed");
      const before = legendClosed();
      page.click("#help-btn");
      expect(page.document.querySelector("#shortcuts")?.hasAttribute("open")).toBe(true);
      expect(legendClosed()).toBe(before);
      page.click("#shortcuts-close");
      page.click("#legend-toggle");
      expect(legendClosed()).toBe(!before);
    });

    it("leaves the legend closed until it's opened when the window is too narrow for it", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      expect(page.window.innerWidth).toBeLessThanOrEqual(1600);
      expect(page.document.body.classList.contains("legend-closed")).toBe(true);
      expect(page.document.querySelector("#legend-toggle")?.getAttribute("aria-expanded")).toBe("false");
    });

    it("closes with Esc without clearing a highlight behind it", async () => {
      const doc = plan("mm_one");
      const worked = addChild(doc, { type: "task", label: "With a file", id: "mm_one_file" });
      worked.files.push({ path: "a.ts", action: "modify", changes: [], timestamp: doc.updatedAt });
      const page = openViewer({ docs: [doc] });
      await page.settle();
      page.click('.node-group[data-node-id="mm_one_file"]');
      page.click(".file-path");
      page.press("body", "?");
      // The browser closes the dialog on Escape itself; the simulated DOM doesn't, so this checks the
      // page doesn't act on the Escape too.
      expect(isOpen(page)).toBe(true);
      page.press("#shortcuts-close", "Escape");
      expect(page.document.querySelector(".node-group.file-highlighted")).not.toBeNull();
    });

    it("closes on a click on the backdrop, not on one on its own padding", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      page.press("body", "?");
      const box = dialog(page);
      if (!box) throw new Error("no dialog");
      const rect = { left: 100, right: 300, top: 100, bottom: 300, x: 100, y: 100, width: 200, height: 200 };
      Object.defineProperty(box, "getBoundingClientRect", { value: () => ({ ...rect, toJSON: () => rect }) });
      const clickAt = (clientX: number, clientY: number) => box.dispatchEvent(new page.window.MouseEvent("click", { bubbles: true, clientX, clientY }));
      clickAt(105, 105); // the dialog's padding
      expect(isOpen(page)).toBe(true);
      clickAt(20, 20); // the backdrop
      expect(isOpen(page)).toBe(false);
    });

    it("lists every key the guide's Keyboard table does", async () => {
      const guide = readFileSync(path.join(ROOT_DIR, "docs", "guide", "viewer.md"), "utf-8");
      const table = guide.slice(guide.indexOf("## Keyboard"), guide.indexOf("\n## ", guide.indexOf("## Keyboard") + 1));
      const documented = new Set([...table.matchAll(/<kbd>(.*?)<\/kbd>/g)].map((m) => m[1] ?? ""));
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      const listed = new Set([...(dialog(page)?.querySelectorAll("kbd") ?? [])].map((el) => el.textContent));
      // Tab is described below the table, not a shortcut of its own.
      expect([...documented].filter((k) => k !== "Tab" && !listed.has(k))).toEqual([]);
      expect(listed.has("o") && listed.has("n")).toBe(true);
    });

    it("keeps the page's shortcuts off while the list is open", async () => {
      const one = plan("mm_one");
      const page = openViewer({ docs: [one, plan("mm_two")] });
      await page.settle();
      // A card changed since it was seen, so n would have something to go to.
      const later = Timestamp.parse(new Date(Date.parse(one.updatedAt) + 60_000).toISOString());
      const changed: MindmapDocument = structuredClone(one);
      const first = changed.nodes[NodeId.parse("mm_one_first")];
      if (first) first.updatedAt = later;
      changed.updatedAt = later;
      page.server.docs[0] = changed;
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(changed) });
      await page.settle();
      const catchUp = () => page.document.querySelector("#catch-up-btn")?.textContent;
      const selected = () => page.document.querySelector(".node-group.selected")?.getAttribute("data-node-id");
      expect(catchUp()).toBe("Catch up 1");
      const before = selected();
      const hash = page.window.location.hash;
      const sidebarCollapsed = page.document.body.classList.contains("sidebar-collapsed");
      page.press("body", "?");
      for (const target of ["body", "#shortcuts-close"]) {
        for (const key of ["/", "o", "n", "]"]) page.press(target, key);
        page.document.querySelector(target)?.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
      }
      await page.settle();
      expect(isOpen(page)).toBe(true);
      expect(page.document.activeElement?.id).not.toBe("map-search");
      expect(page.document.body.classList.contains("overview-open")).toBe(false);
      expect(page.document.body.classList.contains("sidebar-collapsed")).toBe(sidebarCollapsed);
      expect(page.window.location.hash).toBe(hash);
      expect(selected()).toBe(before);
      expect(catchUp()).toBe("Catch up 1");
    });

    it("leaves ? alone while you type", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      page.press("#map-search", "?");
      expect(isOpen(page)).toBe(false);
    });
  });

  describe("opening files in an editor", () => {
    function withFiles() {
      const doc = { ...plan("mm_one"), workspacePath: "/code/my app" };
      const worked = addChild(doc, { type: "task", label: "With files", id: "mm_one_file" });
      worked.files.push(
        { path: "src/a.ts", action: "modify", lines: "42-50", changes: [], timestamp: doc.updatedAt },
        { path: "old.ts", action: "delete", changes: [], timestamp: doc.updatedAt },
      );
      return doc;
    }
    const link = (page: ReturnType<typeof openViewer>) => page.document.querySelector(".open-file");

    it("links each file to its line in the chosen editor", async () => {
      const page = openViewer({ docs: [withFiles()] });
      await page.settle();
      page.click('.node-group[data-node-id="mm_one_file"]');
      expect(link(page)?.getAttribute("href")).toBe("vscode://file/code/my%20app/src/a.ts:42");
      expect(link(page)?.getAttribute("title")).toBe("Open in VS Code at line 42");
      // A deleted file has nothing to open.
      expect(page.document.querySelectorAll(".open-file").length).toBe(1);

      page.click(".open-file");
      expect(page.document.querySelector(".node-group.file-highlighted")).toBeNull();
    });

    it("remembers the editor picked", async () => {
      const page = openViewer({ docs: [withFiles()] });
      await page.settle();
      page.click('.node-group[data-node-id="mm_one_file"]');
      const picker = page.document.querySelector("[data-editor]");
      if (!(picker instanceof page.window.HTMLSelectElement)) throw new Error("no editor picker");
      picker.value = "zed";
      picker.dispatchEvent(new page.window.Event("change", { bubbles: true }));

      expect(link(page)?.getAttribute("href")).toBe("zed://file/code/my%20app/src/a.ts:42");
      expect(page.window.localStorage.getItem("synapse.editor")).toBe("zed");
    });

    it("offers no link for a relative path without a workspace", async () => {
      const doc = plan("mm_one");
      const worked = addChild(doc, { type: "task", label: "With a file", id: "mm_one_file" });
      worked.files.push({ path: "a.ts", action: "modify", changes: [], timestamp: doc.updatedAt });
      const page = openViewer({ docs: [doc] });
      await page.settle();
      page.click('.node-group[data-node-id="mm_one_file"]');
      expect(link(page)).toBeNull();
    });
  });

  it("walks the map with the arrow keys", async () => {
    const page = openViewer({ cards: true, docs: [plan("mm_one")] });
    await page.settle();
    const press = (key: string) => page.document.activeElement?.dispatchEvent(new page.window.KeyboardEvent("keydown", { key, bubbles: true }));
    const selected = () => page.document.querySelector(".node-group.selected")?.getAttribute("data-node-id");

    const start = page.document.querySelector('.node-group[tabindex="0"]');
    if (!(start instanceof page.window.SVGElement)) throw new Error("No card to start from");
    start.focus();
    press("ArrowRight");
    expect(selected()).toBe("mm_one_phase");
    press("ArrowRight");
    expect(selected()).toBe("mm_one_first");
    press("ArrowDown");
    expect(selected()).toBe("mm_one_second");
    press("ArrowLeft");
    expect(selected()).toBe("mm_one_phase");
    press("-");
    expect(page.document.querySelectorAll(".node-group").length).toBe(2);
    press("+");
    expect(page.document.querySelectorAll(".node-group").length).toBe(4);
  });

  describe("the map as neurons", () => {
    const cell = (id: string) => `.node-group[data-node-id="${id}"]`;
    const selected = (page: ReturnType<typeof openViewer>) => page.document.querySelector(".node-group.selected")?.getAttribute("data-node-id");

    it("is the default, and switches to cards and back, remembering it", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      expect(page.document.querySelector(`${cell("mm_one_phase")} .cell-current`)?.textContent).toBe("Phase");
      expect(page.document.querySelector("#layout-btn")?.hasAttribute("hidden")).toBe(true);
      page.click("#style-btn");
      expect(page.document.querySelector(".neurons")).toBeNull();
      expect(page.document.querySelector(`${cell("mm_one_phase")} .node-rect`)).not.toBeNull();
      expect(page.window.localStorage.getItem("synapse.cards")).toBe("1");
      page.click("#style-btn");
      expect(page.document.querySelector(".neurons")).not.toBeNull();
    });

    it("walks from cell to cell with the arrow keys, and folds with - and +", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      const press = (key: string) => page.document.activeElement?.dispatchEvent(new page.window.KeyboardEvent("keydown", { key, bubbles: true }));
      const start = page.document.querySelector('.node-group[tabindex="0"]');
      if (!(start instanceof page.window.SVGElement)) throw new Error("No cell to start from");
      start.focus();
      press("ArrowDown");
      expect(selected(page)).toBe("mm_one_phase");
      press("ArrowDown");
      expect(selected(page)).toBe("mm_one_first");
      press("ArrowDown");
      expect(selected(page)).toBe("mm_one_second");
      press("ArrowUp");
      press("ArrowUp");
      expect(selected(page)).toBe("mm_one_phase");
      press("-");
      expect(page.document.querySelectorAll(".node-group").length).toBe(2);
      press("+");
      expect(page.document.querySelectorAll(".node-group").length).toBe(4);
    });

    it("opens the branches it folded by itself along with yours, on Unfold", async () => {
      const doc = plan("mm_one");
      for (const id of ["api", "store"]) {
        const part = addChild(doc, { type: "component", label: id, id });
        for (let i = 0; i < 8; i++) addChild(doc, { type: "component", label: `${id} ${i}`, id: `${id}_${i}`, parent: part.id });
      }
      const page = openViewer({ docs: [doc] });
      await page.settle();
      const drawn = (id: string) => page.document.querySelector(`.node-group[data-node-id="${id}"]`) !== null;
      expect([drawn("api_0"), drawn("store_0")]).toEqual([false, false]);
      page.press('.node-group[data-node-id="mm_one_phase"]', "-");
      expect(drawn("mm_one_first")).toBe(false);
      page.click("#fold-btn");
      expect([drawn("mm_one_first"), drawn("api_0"), drawn("store_0")]).toEqual([true, true, true]);
    });

    it("folds a long plan's finished steps, and opens them by a click or when one is picked", async () => {
      const long = (id: string) => {
        const doc = emptyDoc(id, "Long");
        for (let i = 0; i < 12; i++) addChild(doc, { type: "task", label: `Step ${i}`, status: i < 8 ? "completed" : "planned", id: `${id}_${i}` });
        return doc;
      };
      const page = openViewer({ docs: [long("mm_long")] });
      await page.settle();
      expect(page.document.querySelector(cell("mm_long_2"))).toBeNull();
      expect(page.document.querySelector('[data-run="run:done"] .run-count')?.textContent).toBe("7");
      const run = page.document.querySelector('[data-run="run:done"]');
      if (!(run instanceof page.window.SVGElement)) throw new Error("no folded steps");
      run.focus();
      page.press('[data-run="run:done"]', "Enter");
      expect(page.document.querySelector(cell("mm_long_2"))).not.toBeNull();
      // The keyboard stays on the map, at the first step that was folded.
      expect(page.document.activeElement?.getAttribute("data-node-id")).toBe("mm_long_0");

      const other = openViewer({ docs: [long("mm_long")] });
      await other.settle();
      other.type("#map-search", "Step 3");
      expect(selected(other)).toBe("mm_long_3");
    });

    it("traces a link from its line or its name", async () => {
      const doc = emptyDoc("mm_one", "Links");
      const [from, to] = ["api", "store"].map((id) => addChild(doc, { type: "component", label: id, id }).id);
      if (!from || !to) throw new Error("two parts were added");
      doc.links.push({ id: LinkId.parse("l_1"), from, to, label: "saves to", style: "solid" });
      const page = openViewer({ docs: [doc] });
      await page.settle();
      const traced = () => [...page.document.querySelectorAll(".node-group.traced")].map((el) => el.getAttribute("data-node-id")).sort();
      const pointAt = (selector: string) => page.document.querySelector(selector)?.dispatchEvent(new page.window.MouseEvent("mouseover", { bubbles: true }));
      for (const part of [".axon-link .n-axon", ".flow-label .cell-hit"]) {
        pointAt(part);
        expect(traced()).toEqual(["api", "store"]);
        pointAt(cell("root"));
        expect(traced()).toEqual([]);
      }
    });

    it("unfolds a branch folded by hand in one go, even one it would fold by itself", async () => {
      const doc = emptyDoc("mm_one", "Big");
      for (const part of ["a", "b"]) {
        const { id } = addChild(doc, { type: "component", label: part, id: part });
        for (let i = 0; i < 8; i++) addChild(doc, { type: "component", label: `${part}${i}`, id: `${part}${i}`, parent: id });
      }
      const page = openViewer({ docs: [doc, plan("mm_two")] });
      await page.settle();
      const pill = `${cell("a")} .fold-pill`;
      const shown = () => page.document.querySelector(cell("a0")) !== null;
      expect(shown()).toBe(false);
      page.click(pill);
      expect(shown()).toBe(true);
      page.click(pill); // folded by hand now, which is saved
      for (const id of ["mm_two", "mm_one"]) {
        page.click(`.session-item[data-session-id="${id}"]`);
        await page.settle();
      }
      expect(shown()).toBe(false);
      page.click(pill);
      expect(shown()).toBe(true);
    });

    it("escapes names, and shows what a blocked step is waiting on", async () => {
      const doc = emptyDoc("mm_one", "<b>Title</b>");
      addChild(doc, { type: "task", label: "<img src=x>", status: "blocked", notes: "Which <region>?", id: "mm_one_ask" });
      const page = openViewer({ docs: [doc] });
      await page.settle();
      expect(page.document.querySelector("#svg img, #svg b")).toBeNull();
      expect(page.document.querySelector(`${cell("mm_one_ask")} .node-blocked-note`)?.textContent).toBe("Which <region>?");
      expect(page.document.querySelector(cell("mm_one_ask"))?.classList.contains("hot")).toBe(true);
    });
  });

  it("unfolds the branch hiding a card picked from the sidebar", async () => {
    const page = openViewer({ docs: [plan("mm_one")] });
    await page.settle();
    page.click('.node-group[data-node-id="mm_one_phase"] .fold-pill');
    expect(page.document.querySelector('.node-group[data-node-id="mm_one_first"]')).toBeNull();

    page.type("#map-search", "First");
    expect(page.document.querySelector('.node-group[data-node-id="mm_one_first"].selected')).not.toBeNull();
  });

  it("explains an empty view, and hides the canvas tools with no session open", async () => {
    const page = openViewer({ docs: [] });
    await page.settle();
    expect(page.document.body.classList.contains("no-session")).toBe(true);
    expect(page.document.querySelector("#sync-git-btn")?.hasAttribute("disabled")).toBe(true);

    const doc = plan("mm_one");
    page.server.docs.push(doc);
    page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(doc) });
    await page.settle();
    expect(page.document.body.classList.contains("no-session")).toBe(false);
    page.click('#view-switcher [data-mode="hld"]');
    expect(page.document.querySelector("#view-empty")?.textContent).toBe("No code mental model in this session");
    expect(page.document.querySelector("#view-empty")?.hasAttribute("hidden")).toBe(false);
  });

  describe("edge cases", () => {
    const card = (id: string) => `.node-group[data-node-id="${id}"]`;

    it("keeps a hostile node type from breaking out of its attribute", async () => {
      const doc = plan("mm_one");
      const hostile = addChild(doc, { type: "note", label: "Hostile", id: "mm_one_x" });
      Reflect.set(hostile, "type", 'x"><image href="x" onerror="alert(1)"/><g class="');
      const page = openViewer({ docs: [doc] });
      await page.settle();
      expect(page.document.querySelector("#svg image")).toBeNull();
      expect(page.document.querySelector(card("mm_one_x"))).not.toBeNull();
    });

    it("leaves a session that was deleted while the stream was down", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two] });
      await page.settle();
      page.emit({ type: "connected" });
      await page.settle();
      page.server.items = page.server.items.filter((s) => s.id !== "mm_one");
      page.server.docs = [two];
      page.emit({ type: "connected" });
      await page.settle();
      expect(page.window.location.hash).toBe("#mm_two");
      expect(page.document.querySelector("#session-name")?.textContent).toBe("Session mm_two");
    });

    it("doesn't let a list that was already on its way undo a live event", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two] });
      await page.settle();
      page.server.hold("/api/mindmaps");
      page.click("#refresh-btn");
      await page.settle();
      page.emit({ type: "mindmap_deleted", id: "mm_two" });
      await page.settle();
      expect(page.row("mm_two")).toBeNull();

      page.server.release("/api/mindmaps");
      await page.settle();
      expect(page.row("mm_two")).toBeNull();
    });

    it("ignores a Sync Git reply for a session the page has moved on from", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two] });
      await page.settle();
      page.server.hold("/api/sync-git");
      page.click("#sync-git-btn");
      page.click('.session-item[data-session-id="mm_two"]');
      await page.settle();
      page.server.release("/api/sync-git");
      await page.settle();
      expect(page.document.querySelector("#session-name")?.textContent).toBe("Session mm_two");
      expect(page.window.location.hash).toBe("#mm_two");
    });

    it("keeps the camera where it is when folding the branch with the active task", async () => {
      const doc = plan("mm_one");
      const phase = doc.nodes[NodeId.parse("mm_one_phase")];
      if (phase?.type !== "plan") throw new Error("No phase");
      const page = openViewer({ docs: [doc] });
      await page.settle();
      page.click("#zoom-in");
      const zoomed = page.transform();
      page.click(`${card("mm_one_phase")} .fold-pill`);
      expect(page.transform()).toBe(zoomed);
      page.click(`${card("mm_one_phase")} .fold-pill`);
      expect(page.transform()).toBe(zoomed);
    });

    it("remembers a fold around the active task when coming back to a session", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two] });
      await page.settle();
      page.click(`${card("mm_one_phase")} .fold-pill`);
      expect(page.document.querySelectorAll(".node-group").length).toBe(2);

      page.click('.session-item[data-session-id="mm_two"]');
      await page.settle();
      page.click('.session-item[data-session-id="mm_one"]');
      await page.settle();
      expect(page.document.querySelectorAll(".node-group").length).toBe(2);
    });

    it("unfolds when the agent starts a task in a folded branch, and says so on the fold button", async () => {
      const doc = plan("mm_one");
      const page = openViewer({ docs: [doc] });
      await page.settle();
      page.click(`${card("mm_one_phase")} .fold-pill`);
      expect(page.document.querySelector("#fold-btn")?.textContent).toBe("Unfold");

      const task = doc.nodes[NodeId.parse("mm_one_first")];
      if (task?.type !== "task") throw new Error("No task");
      task.status = "in_progress";
      task.updatedAt = now();
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(doc) });
      await page.settle();
      expect(page.document.querySelector(card("mm_one_first"))).not.toBeNull();
      expect(page.document.querySelector("#fold-btn")?.textContent).toBe("Fold done");
    });

    it("doesn't fold a card with nothing below it", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      page.press(card("mm_one_first"), "-");
      expect(page.document.querySelector("#fold-btn")?.textContent).toBe("Fold done");
      page.press(card("root"), "-");
      expect(page.document.querySelectorAll(".node-group").length).toBe(4);
    });

    it("moves with the arrow keys in the order cards are drawn", async () => {
      const doc = emptyDoc("mm_one", "Order");
      addChild(doc, { type: "component", label: "Below", id: "mm_one_hld" });
      addChild(doc, { type: "task", label: "Above", id: "mm_one_task" });
      const page = openViewer({ docs: [doc] });
      await page.settle();
      page.press(card("root"), "ArrowRight");
      expect(page.document.querySelector(".node-group.selected")?.getAttribute("data-node-id")).toBe("mm_one_task");
    });

    it("doesn't let a double-click delete a session for good", async () => {
      const doc = plan("mm_one");
      const page = openViewer({ docs: [doc], items: [listItem(doc, { archivedAt: doc.updatedAt })], hash: "#mm_one" });
      await page.settle();
      page.click("#archived-toggle");
      const del = '.session-item [data-action="delete"]';
      page.click(del);
      page.click(del);
      await page.settle();
      expect(page.server.requests.filter((r) => r.startsWith("DELETE"))).toEqual([]);
      expect(page.document.querySelector(del)?.textContent).toBe("Confirm");

      await new Promise((resolve) => setTimeout(resolve, 520));
      page.click(del);
      await page.settle();
      expect(page.server.requests.filter((r) => r.startsWith("DELETE"))).toEqual(["DELETE /api/mindmaps/mm_one"]);
    });

    it("only offers Delete on an unreadable file the server can delete", async () => {
      const unreadable = [{ id: "mm_bad", error: "damaged" }, { id: "backup.old", error: "damaged" }];
      const page = openViewer({ docs: [plan("mm_one")], unreadable });
      await page.settle();
      expect(page.document.querySelector('[data-session-id="mm_bad"] [data-action="delete"]')).not.toBeNull();
      expect(page.document.querySelector('[data-session-id="backup.old"] [data-action="delete"]')).toBeNull();
    });

    it("offers Undo for the sessions that did archive when others failed", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const finished = { totalTasks: 1, completedTasks: 1 };
      const page = openViewer({ docs: [one, two], items: [listItem(one, finished), listItem(two, finished)] });
      await page.settle();
      page.server.refuseArchive.add("mm_one");
      page.click("[data-archive-finished]");
      await page.settle();
      const messages = [...page.document.querySelectorAll(".toast")].map((t) => t.textContent);
      expect(messages.some((m) => m.includes("Could not archive"))).toBe(true);
      expect(messages.some((m) => m.includes("Archived 1 of 2 sessions"))).toBe(true);

      page.click(".toast button");
      await page.settle();
      expect(page.server.archived).toEqual([["mm_two", true], ["mm_two", false]]);
    });

    it("closes the drawer with Esc from the filter box", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      page.document.body.classList.add("sessions-open");
      page.press("#session-search", "Escape");
      expect(page.document.body.classList.contains("sessions-open")).toBe(false);
    });

    it("keeps the path filter box in place while typing, and turns the auto-detected toggle off", async () => {
      const doc = plan("mm_one");
      const task = addChild(doc, { type: "task", label: "Busy", id: "mm_one_busy" });
      for (let i = 0; i < 12; i++) {
        task.files.push({ path: `gen/file-${i}.js`, action: "modify", changes: [], summary: "Auto-detected file modify", timestamp: doc.updatedAt });
      }
      const page = openViewer({ docs: [doc] });
      await page.settle();
      page.click(card("mm_one_busy"));
      const box = page.document.querySelector("#file-filter");
      expect(page.document.querySelectorAll(".file-item").length).toBe(0);

      page.type("#file-filter", "file-1");
      expect(page.document.querySelector("#file-filter")).toBe(box);
      expect(page.document.querySelectorAll(".file-item").length).toBe(3);
      expect(page.document.querySelector("[data-toggle-auto]")?.hasAttribute("disabled")).toBe(true);
    });
  });

  it("lays the map out around the root when asked, and remembers it", async () => {
    const doc = plan("mm_one");
    addChild(doc, { type: "component", label: "API", id: "mm_one_api" });
    const page = openViewer({ cards: true, docs: [doc] });
    await page.settle();
    const x = (id: string) => Number(page.document.querySelector(`.node-group[data-node-id="${id}"] .node-rect`)?.getAttribute("x"));
    expect(x("mm_one_api")).toBeGreaterThan(x("root"));

    page.click("#layout-btn");
    await page.settle();
    expect(page.document.querySelector("#layout-btn")?.getAttribute("aria-pressed")).toBe("true");
    expect(x("mm_one_api")).toBeLessThan(x("root"));
    expect(x("mm_one_phase")).toBeGreaterThan(x("root"));
    expect(page.window.localStorage.getItem("synapse.centered")).toBe("1");
  });

  describe("minimap", () => {
    /** happy-dom does no layout: say how big the canvas is. */
    function sized(page: ReturnType<typeof openViewer>, w: number, h: number) {
      const svg = page.document.querySelector("#svg");
      const canvas = page.document.querySelector("#viewport");
      if (!svg || !canvas) throw new Error("no canvas");
      Object.defineProperty(svg, "getBoundingClientRect", { value: () => ({ left: 0, top: 0, width: w, height: h }), configurable: true });
      Object.defineProperty(canvas, "clientWidth", { value: w, configurable: true });
      Object.defineProperty(canvas, "clientHeight", { value: h, configurable: true });
    }
    const hidden = (page: ReturnType<typeof openViewer>, selector: string) => page.document.querySelector(selector)?.hasAttribute("hidden");
    const zoomIn = (page: ReturnType<typeof openViewer>) => {
      for (let i = 0; i < 8; i++) page.click("#zoom-in");
    };
    function pointer(page: ReturnType<typeof openViewer>, selector: string, type: string, x: number, y: number) {
      const event = new page.window.PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: x, clientY: y });
      page.document.querySelector(selector)?.dispatchEvent(event);
    }

    it("shows only while part of the map is out of view, and draws each card in its tone", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      sized(page, 1200, 800);
      await page.settle();
      expect(hidden(page, "#minimap")).toBe(true);
      zoomIn(page);
      expect(hidden(page, "#minimap")).toBe(false);
      expect(page.document.querySelectorAll(".minimap-card").length).toBe(4);
      expect(page.document.querySelectorAll(".minimap-card.tone-in_progress").length).toBe(1);
      page.click("#zoom-fit");
      expect(hidden(page, "#minimap")).toBe(true);
    });

    it("moves the view where you click and drag, keeping the zoom", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      sized(page, 1200, 800);
      await page.settle();
      zoomIn(page);
      const scale = () => page.transform()?.match(/scale\(.*\)/)?.[0];
      const zoomed = scale();
      const cards = page.document.querySelector(".minimap-card");
      pointer(page, "#minimap", "pointerdown", 0, 0);
      const corner = page.transform();
      expect(corner).toBe(`translate(600 400) ${zoomed}`);
      pointer(page, "#minimap", "pointermove", 30, 20);
      expect(page.transform()).not.toBe(corner);
      expect(scale()).toBe(zoomed);
      // Moving the camera leaves the drawn cards alone.
      expect(page.document.querySelector(".minimap-card")).toBe(cards);

      pointer(page, "#minimap", "pointerup", 30, 20);
      const dropped = page.transform();
      pointer(page, "#minimap", "pointermove", 90, 60);
      expect(page.transform()).toBe(dropped);
    });

    it("can be hidden and brought back, and remembers it", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      sized(page, 1200, 800);
      await page.settle();
      zoomIn(page);
      expect(hidden(page, "#minimap-btn")).toBe(true);
      page.click("#minimap-close");
      expect(hidden(page, "#minimap")).toBe(true);
      expect(hidden(page, "#minimap-btn")).toBe(false);
      expect(page.window.localStorage.getItem("synapse.minimapClosed")).toBe("1");
      page.click("#minimap-btn");
      expect(hidden(page, "#minimap")).toBe(false);
      expect(hidden(page, "#minimap-btn")).toBe(true);
    });

    /** Where a card is drawn on screen. */
    function onScreen(page: ReturnType<typeof openViewer>, id: string) {
      const [tx = 0, ty = 0, scale = 1] = page.transform()?.match(/-?[\d.]+/g)?.map(Number) ?? [];
      const rect = page.document.querySelector(`.node-group[data-node-id="${id}"] .node-rect`);
      const at = (name: string) => Number(rect?.getAttribute(name));
      return { x: at("x") * scale + tx, y: at("y") * scale + ty, w: at("width") * scale, h: at("height") * scale };
    }
    /** Drags the canvas. */
    function pan(page: ReturnType<typeof openViewer>, dx: number, dy: number) {
      const canvas = page.document.querySelector("#viewport");
      if (canvas) Object.defineProperty(canvas, "setPointerCapture", { value: () => {}, configurable: true });
      pointer(page, "#viewport", "pointerdown", 0, 0);
      pointer(page, "#viewport", "pointermove", dx, dy);
      pointer(page, "#viewport", "pointerup", dx, dy);
    }

    it("counts a card under it as hidden, and brings a found card clear of it", async () => {
      const page = openViewer({ cards: true, docs: [plan("mm_one")] });
      sized(page, 800, 600);
      await page.settle();
      page.click("#zoom-focus"); // full size, so the card is smaller than the canvas
      page.type("#map-search", "Second");
      // Park the card at the top right, well inside the margin that alone would leave it there.
      const card = onScreen(page, "mm_one_second");
      pan(page, 800 - 41 - (card.x + card.w), 44 - card.y);
      expect(hidden(page, "#minimap")).toBe(false);
      /** Whether the card is under the panel, by its size on screen. */
      const covered = () => {
        const at = onScreen(page, "mm_one_second");
        const width = Number(page.document.querySelector("#minimap-svg")?.getAttribute("width")) + 2;
        const height = Number(page.document.querySelector("#minimap-svg")?.getAttribute("height")) + 2;
        return at.x + at.w > 800 - 12 - width && at.y < 12 + height;
      };
      expect(covered()).toBe(true);
      page.type("#map-search", "Second");
      expect(covered()).toBe(false);
    });

    it("says why pressing its button showed nothing, and keeps the keyboard on the controls", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      sized(page, 1200, 800);
      await page.settle();
      zoomIn(page);
      page.click("#minimap-close");
      page.click("#zoom-fit");
      const button = page.document.querySelector("#minimap-btn");
      if (!(button instanceof page.window.HTMLElement)) throw new Error("no button");
      button.focus();
      page.click("#minimap-btn");
      expect(hidden(page, "#minimap-btn")).toBe(true);
      expect(page.document.activeElement?.id).toBe("zoom-in");
      expect(page.document.querySelector("#toasts")?.textContent).toContain("The minimap shows when part of the map is out of view");
    });

    it("says nothing when the button brings it up", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      sized(page, 1200, 800);
      await page.settle();
      zoomIn(page);
      page.click("#minimap-close");
      page.click("#minimap-btn");
      expect(page.document.querySelector("#toasts")?.textContent).toBe("");
    });

    it("is left out of a small canvas", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      sized(page, 390, 500);
      await page.settle();
      zoomIn(page);
      expect(hidden(page, "#minimap")).toBe(true);
    });
  });

  describe("marking changed files as viewed", () => {
    function reviewed(id = "mm_one") {
      const doc = plan(id);
      const task = addChild(doc, { type: "task", label: "Edit", id: `${id}_edit` });
      for (const [i, file] of ["src/a.ts", "src/b.ts"].entries()) {
        const timestamp = Timestamp.parse(`2026-01-01T00:00:0${9 - i}.000Z`);
        task.files.push({ path: file, action: "modify", changes: [{ kind: "fix", symbol: "go" }], timestamp });
      }
      return { doc, task };
    }
    const box = (file: string) => `input[data-viewed="${file}"]`;
    async function openChanges(doc: MindmapDocument) {
      const page = openViewer({ docs: [doc] });
      await page.settle();
      page.click('.sidebar-tab[data-tab="files"]');
      const tick = (file: string) => {
        const el = page.document.querySelector(box(file));
        if (!(el instanceof page.window.HTMLInputElement)) throw new Error(`No checkbox for ${file}`);
        el.focus();
        el.click();
      };
      const rows = () => [...page.document.querySelectorAll(".file-item")].map((el) => el.getAttribute("data-file-path"));
      const title = () => page.document.querySelector(".changed-head .section-title")?.textContent;
      return { ...page, tick, rows, title };
    }

    it("collapses the file and counts it, without highlighting it", async () => {
      const page = await openChanges(reviewed().doc);
      expect(page.document.querySelector(box("src/a.ts"))?.getAttribute("aria-label")).toBe("Viewed src/a.ts");
      page.tick("src/a.ts");
      const row = page.document.querySelector('.file-item[data-file-path="src/a.ts"]');
      expect(row?.classList.contains("viewed")).toBe(true);
      expect(row?.querySelector(".change-list")).toBeNull();
      expect(row?.classList.contains("active-highlight")).toBe(false);
      expect(page.title()).toBe("Changed Files (2) · 1 viewed · newest first");
      expect(page.document.activeElement?.getAttribute("data-viewed")).toBe("src/a.ts");

      page.click(".viewed-mark");
      expect(page.document.querySelector(".file-item.active-highlight")).toBeNull();
    });

    it("hides viewed files, moving focus on, and says when none are left", async () => {
      const page = await openChanges(reviewed().doc);
      page.tick("src/a.ts");
      page.click("[data-hide-viewed]");
      expect(page.rows()).toEqual(["src/b.ts"]);
      page.tick("src/b.ts");
      expect(page.rows()).toEqual([]);
      expect(page.document.querySelector("#file-list")?.textContent).toContain("All 2 changed files are viewed.");
      expect(page.document.activeElement?.getAttribute("data-focus")).toBe("hide-viewed");
    });

    it("moves focus on to the file that takes the hidden one's place, past the first page", async () => {
      const { doc, task } = reviewed();
      task.files.length = 0;
      for (let i = 10; i < 70; i++) {
        const timestamp = Timestamp.parse(`2026-01-01T00:00:${89 - i < 60 ? String(89 - i).padStart(2, "0") : "59"}.000Z`);
        task.files.push({ path: `src/f${i}.ts`, action: "modify", changes: [], timestamp });
      }
      const page = await openChanges(doc);
      const shown = () => page.rows();
      page.tick(`${shown()[0]}`);
      page.click("[data-hide-viewed]");
      const last = `${shown()[49]}`;
      page.tick(last);
      expect(shown()).not.toContain(last);
      expect(page.document.activeElement?.getAttribute("data-viewed")).toBe(`${shown()[49]}`);
    });

    it("keeps a highlighted file's row while its cards are highlighted, though it's viewed and hidden", async () => {
      const page = await openChanges(reviewed().doc);
      const row = '.file-item[data-file-path="src/a.ts"]';
      page.click(row);
      page.tick("src/a.ts");
      page.click("[data-hide-viewed]");
      expect(page.rows()).toEqual(["src/a.ts", "src/b.ts"]);
      expect(page.document.querySelector(`${row}.viewed.active-highlight`)).not.toBeNull();

      const button = page.document.querySelector('[data-focus="file:src/a.ts"]');
      if (button instanceof page.window.HTMLButtonElement) button.focus();
      page.click(row);
      expect(page.rows()).toEqual(["src/b.ts"]);
      expect(page.document.querySelector(".node-group.file-highlighted")).toBeNull();
      expect(page.document.activeElement?.getAttribute("data-viewed")).toBe("src/b.ts");
    });

    it("clears the mark when the file changes again, keeping focus through the live update", async () => {
      const { doc, task } = reviewed();
      const page = await openChanges(doc);
      page.tick("src/a.ts");
      page.tick("src/b.ts");
      const first = task.files[0];
      if (first) first.timestamp = now();
      doc.updatedAt = now();
      page.emit({ type: "mindmap_updated", id: doc.id, item: listItem(doc) });
      await page.settle();
      const row = page.document.querySelector('.file-item[data-file-path="src/a.ts"]');
      expect(row?.textContent).toContain("Changed since viewed");
      expect(row?.querySelector("input")?.hasAttribute("checked")).toBe(false);
      expect(page.title()).toBe("Changed Files (2) · 1 viewed · newest first");
      expect(page.document.activeElement?.getAttribute("data-viewed")).toBe("src/b.ts");
      expect(page.window.localStorage.getItem("synapse.viewed")).toContain("src/a.ts");
    });

    it("keeps the marks on a file from disk apart from the session's", async () => {
      const { doc } = reviewed();
      const page = await openChanges(doc);
      page.tick("src/a.ts");
      const saved = page.window.localStorage.getItem("synapse.viewed");
      const input = page.document.querySelector("#file-upload");
      if (!(input instanceof page.window.HTMLInputElement)) throw new Error("No file input");
      Object.defineProperty(input, "files", { value: [new page.window.File([JSON.stringify(doc)], "copy.json")], configurable: true });
      input.dispatchEvent(new page.window.Event("change"));
      await page.settle();
      page.click('.sidebar-tab[data-tab="files"]');
      expect(page.document.querySelector(".file-item.viewed")).toBeNull();
      page.tick("src/b.ts");
      expect(page.title()).toBe("Changed Files (2) · 1 viewed · newest first");
      expect(page.window.localStorage.getItem("synapse.viewed")).toBe(saved);
    });
  });

  describe("overview board", () => {
    const lane = (page: ReturnType<typeof openViewer>, name: string) =>
      [...page.document.querySelectorAll(`.lane-${name} .agent-card`)].map((el) => el.getAttribute("data-session-id"));

    it("opens from a link without opening a session, and a card opens its session", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const task = two.nodes[NodeId.parse("mm_two_second")];
      if (task?.type !== "task") throw new Error("plan() has two tasks");
      task.status = "blocked";
      const items = [listItem(one, { activeTask: "First" }), listItem(two, { blockedTasks: 1, blockedTask: "Second", blockedNote: "Needs a key", steps: boardSteps(two) })];
      const page = openViewer({ docs: [one, two], items, hash: "#overview" });
      await page.settle();
      expect(page.document.body.classList.contains("overview-open")).toBe(true);
      expect(page.server.requests.some((r) => r.startsWith("GET /api/mindmaps/"))).toBe(false);
      expect(lane(page, "blocked")).toEqual(["mm_two"]);
      expect(lane(page, "working")).toEqual(["mm_one"]);
      expect(page.document.querySelector(".lane-blocked")?.textContent).toContain("Needs a key");

      page.click('.agent-card[data-session-id="mm_two"]');
      await page.settle();
      expect(page.window.location.hash).toBe("#mm_two");
      expect(page.document.body.classList.contains("overview-open")).toBe(false);
      expect(page.document.querySelector("#session-name")?.textContent).toBe("Session mm_two");
    });

    describe("a question on the board", () => {
      async function asked(status: "open" | "none" = "open") {
        const [one, two] = [plan("mm_one"), plan("mm_two")];
        const task = one.nodes[NodeId.parse("mm_one_first")];
        if (task?.type !== "task") throw new Error("plan() has two tasks");
        task.status = "blocked";
        const items = [listItem(one, { blockedTasks: 1, blockedTask: "First", blockedNote: "Redis or Postgres?", steps: boardSteps(one) }), listItem(two)];
        const page = openViewer({ docs: [one, two], items, hash: "#overview" });
        await page.settle();
        const tell = (questions: unknown) => page.emit({ type: "questions", id: "mm_one", questions });
        if (status === "open") tell({ mm_one_first: { id: "q_1", state: "open" } });
        await page.settle();
        const box = () => {
          const el = page.document.querySelector("[data-board-reply]");
          return el instanceof page.window.HTMLTextAreaElement ? el : null;
        };
        const write = (text: string) => {
          const el = box();
          if (!el) throw new Error("no answer box");
          el.focus();
          el.value = text;
          el.dispatchEvent(new page.window.Event("input", { bubbles: true }));
        };
        const lane = () => page.document.querySelector(".lane-blocked")?.textContent;
        return { page, two, tell, box, write, lane };
      }

      it("is answered from there, without opening the session", async () => {
        const { page, tell, box, write, lane } = await asked();
        expect(lane()).toContain("Redis or Postgres?");
        expect(page.document.querySelector("[data-board-send]")?.hasAttribute("disabled")).toBe(true);
        write("Postgres");
        expect(page.document.querySelector("[data-board-send]")?.hasAttribute("disabled")).toBe(false);
        page.press("[data-board-reply]", "Enter");
        await page.settle();
        expect(page.server.answers).toEqual([{ mindmapId: "mm_one", nodeId: "mm_one_first", questionId: "q_1", answer: "Postgres" }]);
        expect(box()).toBeNull();
        expect(lane()).toContain("Waiting for the agent to collect it");
        tell({ mm_one_first: { id: "q_1", state: "delivered" } });
        await page.settle();
        expect(lane()).toContain("Delivered to the agent.");
        expect(page.document.body.classList.contains("overview-open")).toBe(true);
      });

      it("shows the question an answer would go to, even before the session's own update arrives", async () => {
        const { tell, box, lane } = await asked();
        tell({ mm_one_first: { id: "q_2", text: "Drop the old table?", state: "open" } });
        expect(lane()).toContain("Drop the old table?");
        expect(lane()).not.toContain("Redis or Postgres?");
        expect(box()).not.toBeNull();
      });

      it("keeps the box you're typing in through other sessions' updates", async () => {
        const { page, two, box, write } = await asked();
        write("Post");
        const before = box();
        page.emit({ type: "mindmap_updated", id: "mm_two", item: listItem(two, { activeTask: "Second" }) });
        await page.settle();
        expect(box()).toBe(before);
        expect(page.document.activeElement === before).toBe(true);
        expect(before?.value).toBe("Post");
      });

      it("shows why it wasn't sent in the Inspector too, if you've gone there meanwhile", async () => {
        const { page, write } = await asked();
        page.server.refuseAnswer = "Too late";
        page.server.hold("/api/answer");
        write("Postgres");
        page.click("[data-board-send]");
        page.click('.agent-card[data-session-id="mm_one"]');
        await page.settle();
        page.click('.node-group[data-node-id="mm_one_first"]');
        page.server.release("/api/answer");
        await page.settle();
        expect(page.document.querySelector("#sidebar-content")?.textContent).toContain("Not sent: Too late.");
      });

      it("keeps the caret when its session moves up the lane", async () => {
        const [one, two] = [plan("mm_one"), plan("mm_two")];
        const items = [one, two].map((doc) => {
          for (const node of Object.values(doc.nodes)) if (node.label === "First" && node.type === "task") node.status = "blocked";
          return listItem(doc, { blockedTasks: 1, blockedTask: "First", blockedNote: "Which?", steps: boardSteps(doc) });
        });
        const page = openViewer({ docs: [one, two], items, hash: "#overview" });
        await page.settle();
        page.emit({ type: "questions", id: "mm_two", questions: { mm_two_first: { id: "q_2", state: "open" } } });
        await page.settle();
        const box = page.document.querySelector("[data-board-reply]");
        if (!(box instanceof page.window.HTMLTextAreaElement)) throw new Error("no answer box");
        box.focus();
        box.value = "Postgres";
        box.dispatchEvent(new page.window.Event("input", { bubbles: true }));
        box.setSelectionRange(2, 4);
        const later = Timestamp.parse(new Date(Date.now() + 5000).toISOString());
        page.emit({ type: "mindmap_updated", id: "mm_two", item: { ...listItem(two), ...items[1], updatedAt: later } });
        await page.settle();
        expect(lane(page, "blocked")).toEqual(["mm_two", "mm_one"]);
        const now = page.document.activeElement;
        if (!(now instanceof page.window.HTMLTextAreaElement)) throw new Error("focus left the answer box");
        expect([now.value, now.selectionStart, now.selectionEnd]).toEqual(["Postgres", 2, 4]);
      });

      it("says why when the server refuses, and offers no box when no agent is waiting", async () => {
        const { page, write, lane } = await asked();
        page.server.refuseAnswer = "Too late";
        write("Postgres");
        page.click("[data-board-send]");
        await page.settle();
        expect(lane()).toContain("Not sent: Too late.");

        const quiet = await asked("none");
        expect(quiet.box()).toBeNull();
        expect(quiet.lane()).toContain("No agent is waiting for an answer here");
      });
    });

    it("joins two sessions changing the same file, wherever the list had them", async () => {
      const docs = [plan("mm_one"), plan("mm_two"), plan("mm_three")];
      const inWorktree = (id: string) => ({ repoPath: "/code/app", workspacePath: `/code/app/.worktrees/${id}` });
      const items = docs.map((d) => listItem(d, { ...inWorktree(d.id), activeTask: "First", steps: boardSteps(d), changedPaths: d.id === "mm_two" ? ["src/b.ts"] : ["src/a.ts"] }));
      const page = openViewer({ docs, items, hash: "#overview" });
      await page.settle();
      expect(lane(page, "working")).toEqual(["mm_one", "mm_three", "mm_two"]);
      expect(page.document.querySelectorAll(".board-synapse").length).toBe(1);
      expect(page.document.querySelector(".board-synapse")?.textContent).toContain("a.ts");
    });

    it("still warns about files shared with a session it isn't joined to", async () => {
      const docs = ["mm_a", "mm_b", "mm_c", "mm_d"].map((id) => plan(id));
      const paths: Record<string, string[]> = { mm_a: ["x.ts", "y.ts"], mm_b: ["x.ts"], mm_c: ["z.ts", "y.ts"], mm_d: ["z.ts"] };
      const items = docs.map((d) => listItem(d, { repoPath: "/code/app", workspacePath: `/code/app/.worktrees/${d.id}`, activeTask: "First", steps: boardSteps(d), changedPaths: paths[d.id] }));
      const page = openViewer({ docs, items, hash: "#overview" });
      await page.settle();
      const warnings = (id: string) => [...page.document.querySelectorAll(`[data-session-id="${id}"].agent-card .overlap-line`)].filter((el) => !el.closest(".sr-only")).map((el) => el.textContent);
      expect(page.document.querySelectorAll(".board-synapse").length).toBe(2);
      expect(docs.map((d) => warnings(d.id).length)).toEqual([1, 0, 1, 0]);
      expect(warnings("mm_a")[0]).toContain("1 file also changed in “Session mm_c”");
    });

    it("counts a session's other blocked tasks, and says how long a working agent has been quiet", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const quietSince = Timestamp.parse(new Date(Date.now() - 45 * 60_000).toISOString());
      const items = [listItem(one, { activeTask: "First", updatedAt: quietSince }), listItem(two, { blockedTasks: 3, blockedTask: "Second" })];
      const page = openViewer({ docs: [one, two], items, hash: "#overview" });
      await page.settle();
      expect(page.document.querySelector(".lane-blocked .agent-more")?.textContent).toBe("+2 more");
      expect(page.document.querySelector(".lane-working .agent-stalled")?.textContent).toContain("Quiet for 45m");
      expect(page.document.querySelectorAll(".agent-stalled").length).toBe(1);
    });

    it("filters by repository and by what needs you, and remembers it", async () => {
      const [one, two, three] = [plan("mm_one"), plan("mm_two"), plan("mm_three")];
      const items = [
        listItem(one, { ...inRepo("app"), activeTask: "First" }),
        listItem(two, { ...inRepo("app"), blockedTasks: 1, blockedTask: "Second" }),
        listItem(three, { ...inRepo("lib"), activeTask: "Third" }),
      ];
      const page = openViewer({ docs: [one, two, three], items, hash: "#overview" });
      await page.settle();
      const shown = () => [...page.document.querySelectorAll(".agent-card")].map((el) => el.getAttribute("data-session-id")).sort();
      expect(shown()).toEqual(["mm_one", "mm_three", "mm_two"]);
      expect(page.document.querySelector("[data-overview-needs-me]")?.textContent).toBe("Blocked or unseen (1)");

      const picker = page.document.querySelector("[data-overview-repo]");
      if (!(picker instanceof page.window.HTMLSelectElement)) throw new Error("no repository picker");
      picker.value = "repo:/code/app";
      picker.dispatchEvent(new page.window.Event("change", { bubbles: true }));
      expect(shown()).toEqual(["mm_one", "mm_two"]);
      expect(page.document.querySelector(".overview-shown")?.textContent).toBe("2 of 3 sessions");

      page.click("[data-overview-needs-me]");
      expect(shown()).toEqual(["mm_two"]);
      expect(page.window.localStorage.getItem("synapse.overviewFilter")).toBe(JSON.stringify({ repo: "/code/app", needsMe: true }));
    });

    it("says when nothing needs you, and shows everything again", async () => {
      const page = openViewer({ docs: [plan("mm_one")], items: [listItem(plan("mm_one"), { activeTask: "First" })], hash: "#overview" });
      await page.settle();
      page.click("[data-overview-needs-me]");
      expect(page.document.querySelector(".overview-empty")?.textContent).toContain("Nothing needs you right now.");
      page.click("[data-overview-all]");
      expect(page.document.querySelectorAll(".agent-card").length).toBe(1);
      expect(page.document.querySelector("[data-overview-needs-me]")?.getAttribute("aria-pressed")).toBe("false");
    });

    it("toggles with its button and the o key, and comes back to the session that was open", async () => {
      const page = openViewer({ docs: [plan("mm_one"), plan("mm_two")] });
      await page.settle();
      page.click("#overview-btn");
      await page.settle();
      expect(page.window.location.hash).toBe("#overview");
      expect(page.document.querySelector("#overview-btn")?.getAttribute("aria-pressed")).toBe("true");

      page.press("body", "o");
      await page.settle();
      expect(page.window.location.hash).toBe("#mm_one");
      expect(page.document.body.classList.contains("overview-open")).toBe(false);

      page.window.location.hash = "#overview";
      page.window.dispatchEvent(new page.window.Event("hashchange"));
      await page.settle();
      expect(page.document.body.classList.contains("overview-open")).toBe(true);
      page.window.location.hash = "#mm_one";
      page.window.dispatchEvent(new page.window.Event("hashchange"));
      await page.settle();
      expect(page.document.body.classList.contains("overview-open")).toBe(false);
    });

    it("opens a session when the link to the overview is cleared", async () => {
      const page = openViewer({ docs: [plan("mm_one")], hash: "#overview" });
      await page.settle();
      page.window.location.hash = "";
      page.window.dispatchEvent(new page.window.Event("hashchange"));
      await page.settle();
      expect(page.document.body.classList.contains("overview-open")).toBe(false);
      expect(page.window.location.hash).toBe("#mm_one");
      expect(page.document.querySelector("#session-name")?.textContent).toBe("Session mm_one");
    });

    it("drops #overview from the link when it closes with no session to go to", async () => {
      const page = openViewer({ docs: [], hash: "#overview" });
      await page.settle();
      page.click("#overview-btn");
      await page.settle();
      expect(page.document.body.classList.contains("overview-open")).toBe(false);
      expect(page.window.location.hash).not.toBe("#overview");
    });

    it("stays on the board when the session it remembers is deleted from the list", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      // Only archived sessions offer Delete.
      const page = openViewer({ docs: [one, two], items: [listItem(one, { archivedAt: one.updatedAt }), listItem(two)], hash: "#mm_one" });
      await page.settle();
      page.click("#overview-btn");
      await page.settle();
      page.click("#archived-toggle");
      const del = '.session-item[data-session-id="mm_one"] [data-action="delete"]';
      page.click(del);
      await new Promise((resolve) => setTimeout(resolve, 520)); // a second click this soon would be a double-click
      page.click(del);
      await page.settle();
      expect(page.server.items.map((s): string => s.id)).toEqual(["mm_two"]);
      expect(page.document.body.classList.contains("overview-open")).toBe(true);
      expect(page.window.location.hash).toBe("#overview");
    });

    it("doesn't leave the board when a session updates", async () => {
      const page = openViewer({ docs: [], hash: "#overview" });
      await page.settle();
      expect(page.document.querySelector("#overview")?.textContent).toContain("No sessions yet");
      const doc = plan("mm_new");
      page.server.docs.push(doc);
      page.emit({ type: "mindmap_updated", id: "mm_new", item: listItem(doc, { activeTask: "First" }) });
      await page.settle();
      expect(page.window.location.hash).toBe("#overview");
      expect(lane(page, "working")).toEqual(["mm_new"]);
    });
  });

  describe("peek on the overview", () => {
    const card = (id: string) => `.agent-card[data-session-id="${id}"]`;

    async function board(hash = "#overview") {
      const [one, two, three] = [plan("mm_one"), plan("mm_two"), plan("mm_three")];
      const blocked = addChild(one, { type: "task", label: "Get a key", status: "blocked", id: "mm_one_key" });
      blocked.notes = `Waiting on <ops>. ${"long ".repeat(60)}end`;
      one.activityLog = [
        { timestamp: now(), message: "File modify: a.ts" },
        ...[1, 2, 3, 4, 5, 6].map((n) => ({ timestamp: now(), message: `Step ${n}` })),
      ];
      const items = [listItem(one, { activeTask: "First" }), listItem(two, { activeTask: "First" }), listItem(three, { blockedTasks: 1, blockedTask: "Key" })];
      const page = openViewer({ docs: [one, two, three], items, hash });
      await page.settle();
      const peek = () => page.document.querySelector("#peek");
      const title = () => peek()?.querySelector(".peek-title")?.textContent;
      const focused = () => page.document.activeElement?.getAttribute("data-focus");
      /** A key press where the focus is, as the keyboard does it. */
      const key = async (name: string) => {
        page.document.activeElement?.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
        await page.settle();
      };
      const focus = (selector: string) => {
        const el = page.document.querySelector(selector);
        if (el instanceof page.window.HTMLElement) el.focus();
      };
      return { page, one, two, three, peek, title, focused, key, focus };
    }

    it("shows where a session stands without opening or seeing it", async () => {
      const { page, peek, title, focus, key, focused } = await board();
      const before = JSON.stringify(page.window.localStorage);
      focus(card("mm_one"));
      await key(" ");
      expect(peek()?.hasAttribute("hidden")).toBe(false);
      expect(peek()?.getAttribute("aria-label")).toBe("Peek at “Session mm_one”");
      expect(title()).toBe("Session mm_one");
      expect(peek()?.textContent).toContain("Waiting on <ops>.");
      expect(peek()?.querySelector(".link-item-notes")?.textContent).toEndWith("end");
      expect([...(peek()?.querySelectorAll(".activity-item") ?? [])].map((el) => el.lastElementChild?.textContent)).toEqual(["Step 1", "Step 2", "Step 3", "Step 4", "Step 5"]);
      expect(focused()).toBe("card:mm_one");
      expect(page.window.location.hash).toBe("#overview");
      expect(page.document.body.classList.contains("overview-open")).toBe(true);
      expect(JSON.stringify(page.window.localStorage)).toBe(before);

      await key(" ");
      expect(peek()?.hasAttribute("hidden")).toBe(true);
      expect(focused()).toBe("card:mm_one");
    });

    it("moves between cards with the arrows, with or without the panel", async () => {
      const { title, focus, key, focused } = await board();
      focus(card("mm_one"));
      await key("ArrowDown");
      expect(focused()).toBe("card:mm_two");
      expect(title()).toBeUndefined();
      await key(" ");
      await key("ArrowUp");
      expect(title()).toBe("Session mm_one");
      await key("ArrowLeft");
      expect(title()).toBe("Session mm_three");
      expect(focused()).toBe("card:mm_three");
    });

    it("opens from the card's button, and follows the arrows from inside the panel", async () => {
      const { page, peek, title, key, focused } = await board();
      page.click('[data-peek="mm_one"]');
      await page.settle();
      expect(focused()).toBeNull();
      expect(page.document.activeElement?.id).toBe("peek");
      expect(page.document.querySelector('[data-peek="mm_one"]')?.getAttribute("aria-expanded")).toBe("true");
      await key("ArrowDown");
      expect(title()).toBe("Session mm_two");
      expect(focused()).toBeNull();
      expect(page.document.activeElement?.id).toBe("peek");
      await key("Escape");
      expect(focused()).toBe("card:mm_two");
    });

    it("closes with Esc without clearing the open session's file highlight", async () => {
      const { page, one, peek, key, focus } = await board("#mm_one");
      const task = one.nodes[NodeId.parse("mm_one_first")];
      task?.files.push({ path: "src/a.ts", action: "modify", changes: [], timestamp: now() });
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(one, { activeTask: "First" }) });
      await page.settle();
      page.click('.sidebar-tab[data-tab="files"]');
      page.click(".file-item .file-path");
      const highlighted = () => page.document.querySelectorAll(".node-group.file-highlighted").length;
      expect(highlighted()).toBe(1);
      page.press("body", "o");
      await page.settle();
      focus(card("mm_two"));
      await key(" ");
      await key("Escape");
      expect(peek()?.hasAttribute("hidden")).toBe(true);
      expect(highlighted()).toBe(1);
    });

    it("opens the session with Enter or the button", async () => {
      const { page, peek, key } = await board();
      page.click('[data-peek="mm_two"]');
      await page.settle();
      await key("Enter");
      expect(page.window.location.hash).toBe("#mm_two");
      expect(peek()?.hasAttribute("hidden")).toBe(true);
    });

    it("updates live, and says when the session is deleted", async () => {
      const { page, one, peek, title } = await board();
      page.click('[data-peek="mm_one"]');
      await page.settle();
      const next = { ...one, updatedAt: Timestamp.parse(new Date(Date.parse(one.updatedAt) + 1000).toISOString()), activityLog: [{ timestamp: now(), message: "Fresh news" }] };
      page.server.docs[0] = next;
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(next) });
      await page.settle();
      expect(peek()?.textContent).toContain("Fresh news");

      page.emit({ type: "mindmap_deleted", id: "mm_one" });
      await page.settle();
      expect(peek()?.textContent).toContain("This session was deleted.");
      expect(title()).toBe("Session mm_one");
      expect(peek()?.querySelector("[data-peek-open]")).toBeNull();
    });

    /** Focus as a mouse or finger gives it: the pointer goes down, then the element takes focus. */
    const pointAt = (page: ReturnType<typeof openViewer>, selector: string) => {
      const el = page.document.querySelector(selector);
      el?.dispatchEvent(new page.window.Event("pointerdown", { bubbles: true }));
      if (el instanceof page.window.HTMLElement) el.focus();
    };

    it("leaves a click on another card to open it", async () => {
      const { page, title } = await board();
      page.click('[data-peek="mm_one"]');
      await page.settle();
      pointAt(page, card("mm_two"));
      expect(title()).toBe("Session mm_one"); // moving the panel now would scroll the card from under the pointer
      page.click(card("mm_two"));
      await page.settle();
      expect(page.window.location.hash).toBe("#mm_two");
    });

    it("goes down to the card that took a deleted one's place", async () => {
      const { page, title, key } = await board();
      page.click('[data-peek="mm_one"]');
      await page.settle();
      page.emit({ type: "mindmap_deleted", id: "mm_one" });
      await page.settle();
      await key("ArrowDown");
      expect(title()).toBe("Session mm_two");
    });

    it("stays with a session that changes lane or is archived", async () => {
      const { page, one, peek, title, key, focus, focused } = await board();
      focus(card("mm_one"));
      await key(" ");
      const later = (ms: number) => Timestamp.parse(new Date(Date.parse(one.updatedAt) + ms).toISOString());
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem({ ...one, updatedAt: later(1000) }, { blockedTasks: 1, blockedTask: "Get a key" }) });
      await page.settle();
      expect(page.document.querySelector(".lane-blocked")?.textContent).toContain("Session mm_one");
      expect(focused()).toBe("card:mm_one");
      expect(page.document.querySelector('[data-peek="mm_one"]')?.getAttribute("aria-expanded")).toBe("true");
      await key("ArrowDown"); // from its new place, at the top of that lane
      expect(title()).toBe("Session mm_three");
      await key("ArrowUp");
      await key("ArrowRight");
      expect(title()).toBe("Session mm_two");

      page.emit({ type: "mindmap_updated", id: "mm_two", item: listItem(one, { id: MindmapId.parse("mm_two"), title: "Session mm_two", archivedAt: later(2000) }) });
      await page.settle();
      expect(page.document.querySelector(card("mm_two"))).toBeNull();
      expect(title()).toBe("Session mm_two");
      expect(peek()?.querySelector(".peek-meta")?.textContent).toContain("archived");
      expect(peek()?.querySelector("[data-peek-open]")).not.toBeNull();
    });

    it("announces through one live region, only when there's something new to say", async () => {
      const { page, one, two, peek, key, focus } = await board();
      const status = () => page.document.querySelector("#peek-status");
      expect(status()?.getAttribute("role")).toBe("status");
      focus(card("mm_one"));
      await key(" ");
      expect(status()?.textContent).toBe("Peeking at “Session mm_one”. Press Tab to read it.");
      const said = status()?.firstChild;
      page.emit({ type: "mindmap_updated", id: "mm_two", item: listItem(two, { activeTask: "Second" }) });
      await page.settle();
      expect(status()?.firstChild).toBe(said ?? null);
      expect(peek()?.querySelector("[role]")).toBeNull();

      page.emit({ type: "mindmap_deleted", id: one.id });
      await page.settle();
      expect(status()?.textContent).toBe("This session was deleted.");
      await key("Escape");
      expect(status()?.textContent).toBe("");
    });

    it("can be tabbed into from the peeked card, and out to carry on along the board", async () => {
      const { page, key, focus, focused } = await board();
      const tab = async (shiftKey = false) => {
        page.document.activeElement?.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }));
        await page.settle();
      };
      focus(card("mm_one"));
      await key(" ");
      await tab();
      expect(page.document.activeElement?.id).toBe("peek");
      await tab(true);
      expect(focused()).toBe("card:mm_one");
      await tab();
      focus("[data-peek-open]"); // the panel's last control
      await tab();
      expect(focused()).toBe("peek:mm_one");
    });

    it("drops an answer that arrives after you moved on", async () => {
      const { page, peek, title, key, focus } = await board();
      page.server.hold("/api/mindmaps/mm_one");
      focus(card("mm_one"));
      await key(" ");
      expect(peek()?.textContent).toContain("Loading…");
      await key("ArrowDown");
      page.server.release("/api/mindmaps/mm_one");
      await page.settle();
      expect(title()).toBe("Session mm_two");
      expect(peek()?.textContent).not.toContain("Get a key");
    });

    it("says when a session can't be loaded, and tries again", async () => {
      const { page, two, peek } = await board();
      page.server.docs.splice(1, 1);
      page.click('[data-peek="mm_two"]');
      await page.settle();
      expect(peek()?.querySelector(".peek-message")?.textContent).toContain("Couldn't load this session");
      page.server.docs.push(two);
      const retry = page.document.querySelector("[data-peek-retry]");
      if (retry instanceof page.window.HTMLElement) retry.focus();
      page.click("[data-peek-retry]");
      await page.settle();
      expect(page.document.activeElement?.id).toBe("peek");
      expect(peek()?.querySelector(".peek-message")).toBeNull();
      expect(peek()?.textContent).toContain("Now and next");
    });
  });

  describe("sessions that need you", () => {
    it("says when another session gets blocked, with a way to open it, and counts it on the tab", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two] });
      await page.settle();
      page.emit({ type: "mindmap_updated", id: "mm_two", item: listItem(two, { blockedTasks: 1, blockedTask: "Second" }) });
      await page.settle();
      expect(page.document.querySelector(".toast")?.textContent).toContain("“Session mm_two” is blocked: Second");
      expect(page.document.title).toStartWith("(1 blocked) ");
      expect(page.row("mm_two")?.querySelector(".session-task.blocked")?.textContent).toContain("Second");

      page.click(".toast button");
      await page.settle();
      expect(page.window.location.hash).toBe("#mm_two");
    });

    it("stays quiet about the session on screen", async () => {
      const one = plan("mm_one");
      const page = openViewer({ docs: [one] });
      await page.settle();
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(one, { blockedTasks: 1 }) });
      await page.settle();
      expect(page.document.querySelector(".toast")).toBeNull();
    });
  });

  describe("what changed since you last looked", () => {
    /** `doc` as the agent left it a minute later, with `nodeId` changed. */
    function changed(doc: MindmapDocument, nodeId: string): MindmapDocument {
      const later = new Date(Date.parse(doc.updatedAt) + 60_000).toISOString();
      const next: MindmapDocument = structuredClone(doc);
      const node = next.nodes[NodeId.parse(nodeId)];
      if (node) node.updatedAt = Timestamp.parse(later);
      next.updatedAt = Timestamp.parse(later);
      return next;
    }

    it("has nothing to catch up on in a session opened for the first time", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      expect(page.document.querySelector("#catch-up-btn")?.hasAttribute("hidden")).toBe(true);
      expect(page.document.querySelectorAll(".node-group.unseen").length).toBe(0);
    });

    it("marks cards the agent changed, and catch up goes to each in turn", async () => {
      const one = plan("mm_one");
      const page = openViewer({ cards: true, docs: [one] });
      await page.settle();
      const next = changed(changed(one, "mm_one_first"), "mm_one_second");
      page.server.docs[0] = next;
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(next) });
      await page.settle();
      expect(page.document.querySelector("#catch-up-btn")?.textContent).toBe("Catch up 2");
      expect([...page.document.querySelectorAll(".node-group.unseen")].map((el) => el.getAttribute("data-node-id")).sort()).toEqual(["mm_one_first", "mm_one_second"]);
      expect(page.document.querySelector(".node-group.unseen .node-age")?.textContent).toContain("just now");

      page.press("body", "n");
      await page.settle();
      expect(page.document.querySelector(".node-group.selected")?.getAttribute("data-node-id")).toBe("mm_one_first");
      expect(page.document.querySelector("#catch-up-btn")?.textContent).toBe("Catch up 1");

      page.click("#mark-seen-btn");
      await page.settle();
      expect(page.document.querySelector("#catch-up-btn")?.hasAttribute("hidden")).toBe(true);
      expect(page.document.querySelectorAll(".node-group.unseen").length).toBe(0);
    });

    it("marks a session that changed after you left it, in the list and on the overview", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two] });
      await page.settle();
      page.click('.session-item[data-session-id="mm_two"] .session-title-text');
      await page.settle();
      expect(page.row("mm_one")?.classList.contains("unseen")).toBe(false);

      const next = changed(one, "mm_one_first");
      page.server.docs[0] = next;
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(next) });
      await page.settle();
      expect(page.row("mm_one")?.classList.contains("unseen")).toBe(true);
      expect(page.row("mm_two")?.classList.contains("unseen")).toBe(false);
      page.click("#overview-btn");
      await page.settle();
      expect(page.document.querySelector('.agent-card[data-session-id="mm_one"]')?.classList.contains("unseen")).toBe(true);

      page.click('.agent-card[data-session-id="mm_one"]');
      await page.settle();
      expect(page.document.querySelector(".node-group.unseen")?.getAttribute("data-node-id")).toBe("mm_one_first");
    });

    it("marks the activity logged since you last looked", async () => {
      const one = plan("mm_one");
      one.activityLog.push({ timestamp: one.updatedAt, message: "Planned the work" });
      const page = openViewer({ docs: [one] });
      await page.settle();
      const next = changed(one, "mm_one_first");
      next.activityLog.unshift({ timestamp: next.updatedAt, message: "Finished the first step", nodeId: NodeId.parse("mm_one_first") });
      page.server.docs[0] = next;
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(next) });
      await page.settle();
      const tab = () => page.document.querySelector('.sidebar-tab[data-tab="activity"]');
      expect(tab()?.textContent).toBe("Activity (1 new)");

      page.click('.sidebar-tab[data-tab="activity"]');
      await page.settle();
      expect(page.document.querySelector(".activity-new-summary")?.textContent).toContain("1 new since you last looked");
      expect(page.document.querySelectorAll(".activity-item.unseen").length).toBe(1);
      // The entry you'd already seen sits below a divider.
      expect(page.document.querySelector(".activity-seen-divider + .section-title + .activity-item")?.textContent).toContain("Planned the work");

      page.click("[data-mark-seen]");
      await page.settle();
      expect(tab()?.textContent).toBe("Activity");
      expect(page.document.querySelector(".activity-new-summary")).toBeNull();
      expect(page.document.querySelectorAll(".activity-item.unseen").length).toBe(0);
      expect(page.document.querySelectorAll(".node-group.unseen").length).toBe(0);
    });

    it("keeps the seen divider below every new entry after you open one of them", async () => {
      const one = plan("mm_one");
      one.activityLog.push({ timestamp: one.updatedAt, message: "Planned the work" });
      const page = openViewer({ docs: [one] });
      await page.settle();
      const first = changed(one, "mm_one_first");
      const next = changed(first, "mm_one_second");
      next.activityLog.unshift(
        { timestamp: next.updatedAt, message: "Finished the second step", nodeId: NodeId.parse("mm_one_second") },
        { timestamp: first.updatedAt, message: "Finished the first step", nodeId: NodeId.parse("mm_one_first") },
      );
      page.server.docs[0] = next;
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(next) });
      await page.settle();
      page.click('.sidebar-tab[data-tab="activity"]');
      await page.settle();

      // Opening the newest entry marks only its card seen: the older new entry stays new, under it.
      page.click('.activity-item[data-jump-node="mm_one_second"]');
      await page.settle();
      page.click('.sidebar-tab[data-tab="activity"]');
      await page.settle();
      const unseen = [...page.document.querySelectorAll(".activity-item.unseen")];
      expect(unseen.map((el) => el.textContent?.includes("Finished the first step"))).toEqual([true]);
      const dividers = page.document.querySelectorAll(".activity-seen-divider");
      expect(dividers.length).toBe(1);
      const divider = dividers[0];
      if (!divider) throw new Error("no divider");
      for (const item of unseen) expect(item.compareDocumentPosition(divider) & page.window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(page.document.querySelector(".activity-seen-divider + .section-title + .activity-item")?.textContent).toContain("Planned the work");
    });

    it("keeps changes that arrived behind the overview unseen when you go elsewhere", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two] });
      await page.settle();
      page.click("#overview-btn");
      await page.settle();
      const next = changed(one, "mm_one_first");
      page.server.docs[0] = next;
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(next) });
      await page.settle();

      page.click('.agent-card[data-session-id="mm_two"]');
      await page.settle();
      page.window.dispatchEvent(new page.window.Event("pagehide"));
      expect(page.row("mm_one")?.classList.contains("unseen")).toBe(true);
      page.click('.session-item[data-session-id="mm_one"] .session-title-text');
      await page.settle();
      expect(page.document.querySelector(".node-group.unseen")?.getAttribute("data-node-id")).toBe("mm_one_first");
    });

    it("clears the marks when another tab catches up", async () => {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two] });
      await page.settle();
      page.click('.session-item[data-session-id="mm_two"] .session-title-text');
      await page.settle();
      const next = changed(one, "mm_one_first");
      page.server.docs[0] = next;
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(next) });
      await page.settle();
      expect(page.row("mm_one")?.classList.contains("unseen")).toBe(true);

      // Another tab saw it all, which this one hears about as a storage event.
      const key = "synapse.seen.mm_one";
      page.window.localStorage.setItem(key, JSON.stringify({ at: next.updatedAt, nodes: {} }));
      page.window.dispatchEvent(new page.window.StorageEvent("storage", { key }));
      await page.settle();
      expect(page.row("mm_one")?.classList.contains("unseen")).toBe(false);
    });

    it("doesn't take back what another tab has seen when this one saves", async () => {
      const one = plan("mm_one");
      const page = openViewer({ docs: [one] });
      await page.settle();
      const later = new Date(Date.parse(one.updatedAt) + 3_600_000).toISOString();
      // Another tab saw a newer copy without this one hearing of it.
      page.window.localStorage.setItem("synapse.seen.mm_one", JSON.stringify({ at: later, nodes: {} }));
      page.click("#mark-seen-btn");
      page.window.dispatchEvent(new page.window.Event("pagehide"));
      expect(JSON.parse(page.window.localStorage.getItem("synapse.seen.mm_one") ?? "{}")).toEqual({ at: later, nodes: {} });
    });
  });

  describe("files two sessions changed", () => {
    const worktree = (name: string) => ({ repoPath: "/code/app", workspacePath: `/code/app/.worktrees/${name}`, totalTasks: 2 });

    function twoSessions() {
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      one.workspacePath = "/code/app/.worktrees/one";
      const task = one.nodes[NodeId.parse("mm_one_first")];
      task?.files.push({ path: "/code/app/.worktrees/one/src/a.ts", action: "modify", changes: [], timestamp: now() });
      const mine = listItem(one, { ...worktree("one"), changedPaths: ["src/a.ts"] });
      const theirs = (changedPaths: string[]) => listItem(two, { ...worktree("two"), title: "Speed up <search>", changedPaths });
      return { one, two, mine, theirs };
    }

    it("warns on the row and the changed file, and a live update adds and removes the warning", async () => {
      const { one, two, mine, theirs } = twoSessions();
      const page = openViewer({ docs: [one, two], items: [mine, theirs([])], hash: "#mm_one" });
      await page.settle();
      page.click('.sidebar-tab[data-tab="files"]');
      const note = () => page.document.querySelector("#sidebar-content .overlap-note");
      expect(page.document.querySelector(".overlap-line")).toBeNull();
      expect(note()).toBeNull();

      page.emit({ type: "mindmap_updated", id: "mm_two", item: theirs(["src/a.ts"]) });
      expect(page.row("mm_one")?.querySelector(".overlap-line")?.textContent).toBe("⚠ 1 file also changed in “Speed up <search>”");
      expect(page.row("mm_one")?.querySelector(".overlap-line")?.getAttribute("title")).toContain("src/a.ts");
      expect(page.row("mm_two")?.querySelector(".overlap-line")?.textContent).toContain("Session mm_one");
      expect(note()?.textContent).toBe("⚠ Also changed in Speed up <search>");
      expect(note()?.querySelector("a")?.getAttribute("href")).toBe("#mm_two");
      // It isn't counted as blocked.
      expect(page.row("mm_one")?.querySelector(".session-badge")).toBeNull();

      page.emit({ type: "mindmap_updated", id: "mm_two", item: theirs(["src/b.ts"]) });
      expect(page.document.querySelector(".overlap-line")).toBeNull();
      expect(note()).toBeNull();
    });

    it("warns on the overview cards, and stops when the other session is deleted", async () => {
      const { one, two, mine, theirs } = twoSessions();
      const page = openViewer({ docs: [one, two], items: [mine, theirs(["src/a.ts"])], hash: "#overview" });
      await page.settle();
      const line = () => page.document.querySelector('.agent-card[data-session-id="mm_one"] .overlap-line');
      expect(line()?.textContent).toBe("⚠ 1 file also changed in “Speed up <search>”");

      page.emit({ type: "mindmap_deleted", id: "mm_two" });
      expect(line()).toBeNull();
    });
  });

  describe("now / next", () => {
    it("says on the session's Inspector what's happening and what's next, and goes there", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      const rows = [...page.document.querySelectorAll(".now-next-item")].map((el) => [el.getAttribute("data-jump-node"), el.querySelector(".now-next-label")?.textContent]);
      expect(rows).toEqual([["mm_one_phase", "Now:"], ["mm_one_first", "Next:"]]);

      page.click('.now-next-item[data-jump-node="mm_one_first"]');
      await page.settle();
      expect(page.document.querySelector(".node-group.selected")?.getAttribute("data-node-id")).toBe("mm_one_first");
      expect(page.document.querySelector(".now-next-item")).toBeNull(); // only the session's own card has it
    });
  });

  describe("desktop notifications", () => {
    const hide = (page: ReturnType<typeof openViewer>) => Object.defineProperty(page.document, "visibilityState", { value: "hidden", configurable: true });
    const bell = (page: ReturnType<typeof openViewer>) => page.document.querySelector("#notify-btn");

    it("has no bell where the browser can't notify", async () => {
      const page = openViewer({ docs: [plan("mm_one")] });
      await page.settle();
      expect(bell(page)?.hasAttribute("hidden")).toBe(true);
    });

    it("asks once turned on, then tells the desktop about any session while the tab is in the background", async () => {
      const notifications: Notifications = { permission: "default", answer: "granted", shown: [] };
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two], notifications });
      await page.settle();
      expect(bell(page)?.hasAttribute("hidden")).toBe(false);
      page.click("#notify-btn");
      await page.settle();
      expect(bell(page)?.getAttribute("aria-pressed")).toBe("true");

      // In front, the page says it.
      page.emit({ type: "mindmap_updated", id: "mm_two", item: listItem(two, { blockedTasks: 1, blockedTask: "Second" }) });
      await page.settle();
      expect(notifications.shown).toEqual([]);

      // In the background, the desktop does, even for the open session.
      hide(page);
      page.emit({ type: "mindmap_updated", id: "mm_one", item: listItem(one, { blockedTasks: 1, blockedTask: "First" }) });
      page.emit({ type: "mindmap_updated", id: "mm_two", item: listItem(two, { blockedTasks: 1, totalTasks: 1, completedTasks: 1 }) });
      await page.settle();
      expect(notifications.shown.map(({ title, body, tag }) => ({ title, body, tag }))).toEqual([
        { title: "Session mm_one", body: "Blocked: First", tag: "synapse:mm_one" },
        { title: "Session mm_two", body: "Finished every task", tag: "synapse:mm_two" },
      ]);

      notifications.shown[1]?.click();
      await page.settle();
      expect(page.window.location.hash).toBe("#mm_two");
    });

    it("says how to allow them when the browser says no", async () => {
      const notifications: Notifications = { permission: "denied", shown: [] };
      const page = openViewer({ docs: [plan("mm_one")], notifications });
      await page.settle();
      page.click("#notify-btn");
      await page.settle();
      expect(bell(page)?.getAttribute("aria-pressed")).toBe("false");
      expect(page.document.querySelector(".toast.error")?.textContent).toContain("site settings");
    });

    it("stays off without a complaint when the prompt is dismissed, and the bell turns them off again", async () => {
      const notifications: Notifications = { permission: "default", answer: "default", shown: [] };
      const page = openViewer({ docs: [plan("mm_one")], notifications });
      await page.settle();
      page.click("#notify-btn");
      await page.settle();
      expect(bell(page)?.getAttribute("aria-pressed")).toBe("false");
      expect(page.document.querySelector(".toast")).toBeNull();

      notifications.answer = "granted";
      page.click("#notify-btn");
      await page.settle();
      expect(bell(page)?.getAttribute("aria-pressed")).toBe("true");
      page.click("#notify-btn");
      await page.settle();
      expect(bell(page)?.getAttribute("aria-pressed")).toBe("false");
      expect(page.window.localStorage.getItem("synapse.notify")).toBe("0");
    });

    it("turns off when the browser takes permission back", async () => {
      const notifications: Notifications = { permission: "default", answer: "granted", shown: [] };
      const two = plan("mm_two");
      const page = openViewer({ docs: [plan("mm_one"), two], notifications });
      await page.settle();
      page.click("#notify-btn");
      await page.settle();
      notifications.permission = "denied";
      page.window.dispatchEvent(new page.window.Event("focus"));
      expect(bell(page)?.getAttribute("aria-pressed")).toBe("false");
    });

    it("still shows the update when the browser won't make a notification", async () => {
      const notifications: Notifications = { permission: "granted", shown: [], refuse: true };
      const [one, two] = [plan("mm_one"), plan("mm_two")];
      const page = openViewer({ docs: [one, two], notifications });
      await page.settle();
      page.click("#notify-btn");
      await page.settle();
      expect(bell(page)?.getAttribute("aria-pressed")).toBe("true");
      hide(page);
      page.emit({ type: "mindmap_updated", id: "mm_two", item: listItem(two, { blockedTasks: 1, blockedTask: "Second" }) });
      await page.settle();
      expect(page.row("mm_two")?.querySelector(".session-task.blocked")?.textContent).toContain("Second");
      // Turning them on said so first; the update's message comes after it.
      expect([...page.document.querySelectorAll(".toast")].map((el) => el.textContent).join("\n")).toContain("is blocked: Second");
    });
  });
});
