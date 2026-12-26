import { describe, expect, it } from "bun:test";
import { handoffCounts, handoffOf } from "../src/model/handoff.js";
import { NodeId, ROOT_ID, Timestamp, type FileTouch, type Handoff } from "../src/model/schema.js";
import { changePrompt, settlePrompt } from "../viewer/handoff-prompt.js";
import { recordActivity } from "../src/store.js";
import { addChild, emptyDoc } from "./fixtures.js";

const at = (minute: number) => Timestamp.parse(`2026-12-26T10:${String(minute).padStart(2, "0")}:00.000Z`);
const edit = (path: string, changes: number, source?: "watcher"): FileTouch => ({
  path,
  action: "modify",
  changes: Array.from({ length: changes }, (_, i) => ({ kind: "fix" as const, symbol: `s${i}` })),
  timestamp: at(1),
  ...(source ? { source } : {}),
});

/** A finished session with one risk, one decision, one note under a step, and four changed files. */
function finished() {
  const doc = emptyDoc("mm_done", "Fix the double charge");
  const step = addChild(doc, { type: "task", label: "Send a key", id: "key", status: "completed", notes: "Same key on every retry" });
  step.files.push(edit("src/a.ts", 1), edit("src/b.ts", 3), edit("src/seen.ts", 9, "watcher"), { path: "src/read.ts", action: "read", timestamp: at(1) });
  addChild(doc, { type: "task", label: "Run the tests", id: "tests", status: "completed" }).files.push(edit("/work/shop/src/c.ts", 2), { path: "src/gone.ts", action: "delete", changes: [], timestamp: at(1) });
  addChild(doc, { type: "risk", label: "Keys expire", id: "risk", notes: "After a day" });
  addChild(doc, { type: "decision", label: "Key is the order id", id: "decision" });
  return doc;
}

const written: Handoff = {
  writtenAt: at(30),
  outcome: "It charges once.",
  toSettle: [{ text: "3 tests fail", nodeId: NodeId.parse("tests") }, { text: "Refund them?", nodeId: NodeId.parse("removed") }],
  choices: [{ text: "Key is the order id", insteadOf: "the cart id", detail: "Carts are reused." }],
  readFirst: [{ path: "src/c.ts", why: "The fix" }, { path: "docs/new.md" }],
};

describe("handoffOf", () => {
  it("falls back on what the agent noted, when it wrote no handoff", () => {
    const view = handoffOf(finished());
    expect(view.written).toBe(false);
    expect(view.settle.map((s) => [s.text, s.detail])).toEqual([["Keys expire", "After a day"]]);
    expect(view.choices.map((c) => c.text)).toEqual(["Key is the order id"]);
    expect(view.notes.map((n) => n.text)).toEqual(["Send a key"]);
    // The most changed first, and what the agent logged before what only the watcher saw. A deleted file has nothing to read.
    expect(view.readFirst.map((f) => f.path)).toEqual(["src/b.ts", "/work/shop/src/c.ts", "src/a.ts"]);
    expect(view.otherFiles).toEqual(["src/gone.ts", "src/seen.ts"]);
  });

  it("shows the written handoff, and keeps every other note where it can be found", () => {
    const view = handoffOf({ ...finished(), workspacePath: "/work/shop", handoff: written });
    expect(view.outcome).toBe("It charges once.");
    // A step removed since can't be opened, but what was said about it still counts.
    expect(view.settle.map((s) => s.nodeId)).toEqual([NodeId.parse("tests"), undefined]);
    expect(view.notes.map((n) => n.text)).toEqual(["Keys expire", "Key is the order id", "Send a key"]);
    // It names files as it likes: relative here, logged with an absolute path.
    expect(view.readFirst.map((f) => [f.path, f.file?.changes.length])).toEqual([["src/c.ts", 2], ["docs/new.md", undefined]]);
    expect(view.otherFiles).toHaveLength(4);
  });

  it("says which steps were started after it was written", () => {
    const doc = { ...finished(), handoff: { ...written } };
    recordActivity(doc, "Noted", { nodeId: NodeId.parse("key") });
    expect(handoffOf(doc).startedSince).toEqual([]);
    recordActivity(doc, "Started", { nodeId: NodeId.parse("tests"), status: "in_progress" });
    // The log keeps 100 entries, so this one is long gone.
    for (let i = 0; i < 120; i++) recordActivity(doc, "Noted", { nodeId: NodeId.parse("tests") });
    expect(handoffOf(doc).startedSince).toEqual(["Run the tests"]);
  });

  it("finds the very file a handoff names, on any card, though it was only read", () => {
    const doc = { ...finished(), workspacePath: "/work/shop", handoff: { ...written, readFirst: [{ path: "src/index.ts" }, { path: "src/read.ts" }] } };
    doc.nodes[ROOT_ID]?.files.push(edit("packages/api/src/index.ts", 4), edit("src/index.ts", 1));
    const view = handoffOf(doc);
    expect(view.readFirst.map((f) => [f.file?.touch.path, f.file?.touch.action])).toEqual([["src/index.ts", "modify"], ["src/read.ts", "read"]]);
    expect(view.otherFiles).toContain("packages/api/src/index.ts");
    expect(view.otherFiles).not.toContain("src/index.ts");
  });

  it("counts what's left for the session list", () => {
    expect(handoffCounts(finished())).toEqual({ written: false, settle: 1, notes: 1 });
    expect(handoffCounts({ ...finished(), handoff: written })).toEqual({ written: true, settle: 2, notes: 3 });
    expect(handoffCounts({ ...finished(), handoff: { ...written, toSettle: [] } })).toBeUndefined();
    expect(handoffCounts(emptyDoc())).toBeUndefined();
  });
});

describe("handoff prompts", () => {
  it("give another agent all it needs, and ask it to look before it changes anything", () => {
    const doc = { ...finished(), workspacePath: "/work/shop", handoff: written };
    const { settle, choices } = handoffOf(doc);
    const [tests, choice] = [settle[0], choices[0]];
    if (!tests || !choice) throw new Error("nothing to prompt about");
    const prompt = settlePrompt(tests, { doc, live: true, written: true });
    for (const part of ['"Fix the double charge" in /work/shop', "> 3 tests fail", 'the step "Run the tests"', "mm_done", "Don't change anything yet"]) expect(prompt).toContain(part);
    expect(settlePrompt(tests, { doc, live: false, written: true })).not.toContain("mm_done");
    // A recorded decision may well be one the user asked for.
    expect(changePrompt(choice, { doc, live: true, written: false })).not.toContain("without asking me");
    expect(changePrompt(choice, { doc, live: true, written: true })).toContain("> Key is the order id\n> Instead of: the cart id\n> Carts are reused.");
  });
});
