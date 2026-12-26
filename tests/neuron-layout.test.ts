import { describe, expect, it } from "bun:test";
import { LinkId, NodeId, ROOT_ID, now, type MindmapDocument } from "../src/model/schema.js";
import type { Box } from "../viewer/camera.js";
import { cellByArrow, doneRun, laterRun, layoutNeurons, type NeuronLayout, type NeuronOptions } from "../viewer/neuron-layout.js";
import { axon, cellSvg, freeAngles } from "../viewer/neuron-shape.js";
import { wrapLines } from "../viewer/text-fit.js";
import { addChild, emptyDoc } from "./fixtures.js";

const options: NeuronOptions = { fit: (text, width, max) => wrapLines(text, width, max, (t) => t.length * 8), detailOf: () => "Detail", titleWidth: 200 };

function lay(doc: MindmapDocument, more: Partial<NeuronOptions> = {}, mode: "all" | "plan" | "hld" = "all"): NeuronLayout {
  const layout = layoutNeurons(doc, mode, { ...options, ...more });
  if (!layout) throw new Error("no layout");
  return layout;
}
const cell = (layout: NeuronLayout, id: string) => {
  const found = layout.cells.get(NodeId.parse(id));
  if (!found) throw new Error(`no cell ${id}`);
  return found;
};
const touch = (path: string) => ({ path, action: "modify" as const, changes: [], timestamp: now() });
const steps = (doc: MindmapDocument, done: number, active: number, planned: number) => {
  for (let i = 0; i < done + active + planned; i++) {
    addChild(doc, { type: "task", label: `Step ${i}`, id: `s${i}`, status: i < done ? "completed" : i < done + active ? "in_progress" : "planned" });
  }
  return doc;
};

describe("layoutNeurons", () => {
  it("puts the plan's steps on one line, left to right, with the code under it", () => {
    const doc = steps(emptyDoc(), 1, 1, 1);
    addChild(doc, { type: "component", label: "API", id: "api" });
    const layout = lay(doc);
    const [a, b, c, api] = [cell(layout, "s0"), cell(layout, "s1"), cell(layout, "s2"), cell(layout, "api")];
    expect([a.y, b.y, c.y]).toEqual([a.y, a.y, a.y]);
    expect(a.x < b.x && b.x < c.x).toBe(true);
    expect(b.r).toBeGreaterThan(a.r);
    expect([a.look, b.look, c.look]).toEqual(["done", "now", "next"]);
    expect(api.y).toBeGreaterThan(b.box.y + b.box.h);
    expect(layout.connections.map((x) => [x.kind, x.pending])).toEqual([["next", false], ["next", true]]);
  });

  it("joins a step to the code it's changing, by the files they share", () => {
    const doc = steps(emptyDoc(), 1, 1, 0);
    addChild(doc, { type: "component", label: "Unrelated", id: "other" });
    addChild(doc, { type: "component", label: "API", id: "api" }).files.push(touch("src/api.ts"));
    doc.nodes[NodeId.parse("s1")]?.files.push(touch("src/api.ts"));
    const layout = lay(doc);
    expect(layout.connections.filter((c) => c.kind === "work").map((c) => [c.from, c.to, c.live])).toEqual([["s1", "api", true]]);
    expect(cell(layout, "api").r).toBeGreaterThan(cell(layout, "other").r);
  });

  it("lays out the parts filed under map_architecture's branch as parts, with the branch as their heading", () => {
    const doc = steps(emptyDoc(), 0, 1, 0);
    const branch = addChild(doc, { type: "component", label: "Code Mental Model (HLD)", id: "hld" });
    for (const id of ["api", "store", "ledger"]) addChild(doc, { type: "component", label: id, id, parent: branch.id });
    doc.links.push({ id: LinkId.parse("l1"), from: NodeId.parse("api"), to: NodeId.parse("store"), label: "reads", style: "solid" });
    for (const mode of ["all", "hld"] as const) {
      const layout = lay(doc, {}, mode);
      expect(layout.cells.has(branch.id)).toBe(false);
      expect(layout.codeHeading?.node?.id).toBe(branch.id);
      const parts = ["api", "store", "ledger"].map((id) => cell(layout, id));
      expect(parts.map((p) => p.label)).toEqual(["below", "below", "below"]);
      expect(new Set(parts.map((p) => p.x)).size).toBeGreaterThan(1);
      expect(layout.connections.filter((c) => c.kind === "child")).toEqual([]);
    }
    // Folded by hand, or part of the flow itself, it's a cell like any other.
    expect(cell(lay(doc, { collapsed: new Set([branch.id]) }), "hld").label).toBe("below");
    doc.links.push({ id: LinkId.parse("l2"), from: NodeId.parse("s0"), to: branch.id, label: "changes", style: "solid" });
    expect(lay(doc).cells.has(branch.id)).toBe(true);
  });

  it("folds finished and far-off steps of a long plan, until they're opened", () => {
    const doc = steps(emptyDoc(), 6, 1, 6);
    const layout = lay(doc);
    expect(layout.runs.map((r) => [r.id, r.count])).toEqual([[doneRun, 5], [laterRun, 4]]);
    expect(layout.cells.size).toBe(4);
    expect(lay(doc, { opened: new Set([doneRun, laterRun]) }).cells.size).toBe(13);
    expect(lay(steps(emptyDoc(), 3, 1, 3)).runs).toEqual([]);
  });

  it("keeps a phase in sight while something in it is under way or blocked, whatever its own status", () => {
    const doc = steps(emptyDoc(), 0, 0, 9);
    addChild(doc, { type: "task", label: "Inside", id: "inside", status: "in_progress", parent: NodeId.parse("s4") });
    const layout = lay(doc);
    expect(cell(layout, "inside").look).toBe("now");
    expect(layout.runs.map((r) => r.id)).toEqual([]);
  });

  it("ignores files a step only read, when joining it to the code", () => {
    const doc = steps(emptyDoc(), 0, 1, 0);
    addChild(doc, { type: "component", label: "API", id: "api" }).files.push(touch("src/api.ts"));
    doc.nodes[NodeId.parse("s0")]?.files.push({ ...touch("src/api.ts"), action: "read" });
    expect(lay(doc).connections).toEqual([]);
  });

  it("draws a link to or from the session itself, but not one to a folded step", () => {
    const doc = steps(emptyDoc(), 9, 1, 0);
    addChild(doc, { type: "component", label: "API", id: "api" });
    const [api, folded] = [NodeId.parse("api"), NodeId.parse("s0")];
    for (const [from, to] of [[ROOT_ID, api], [api, ROOT_ID], [ROOT_ID, folded]] as const) doc.links.push({ id: LinkId.parse(`l_${doc.links.length}`), from, to, label: "uses", style: "solid" });
    const links = lay(doc).connections.flatMap((c) => c.link ?? []);
    expect(links.map((l) => [l.from, l.to])).toEqual([[ROOT_ID, api], [api, ROOT_ID]]);
  });

  it("shows what a nested step is blocked on, with room for it", () => {
    const doc = steps(emptyDoc(), 0, 1, 0);
    addChild(doc, { type: "task", label: "Ask", id: "ask", status: "blocked", notes: "Redis or Postgres?", parent: NodeId.parse("s0") });
    const withNotes = cell(lay(doc), "ask");
    expect(withNotes.notes.join(" ")).toBe("Redis or Postgres?");
    delete doc.nodes[NodeId.parse("ask")]?.notes;
    expect(withNotes.box.h).toBeGreaterThan(cell(lay(doc), "ask").box.h);
  });

  it("folds the branches nothing is working on when there are many parts", () => {
    const doc = steps(emptyDoc(), 0, 1, 0);
    doc.nodes[NodeId.parse("s0")]?.files.push(touch("src/busy.ts"));
    for (const [name, size] of [["busy", 6], ["quiet", 9]] as const) {
      const parent = addChild(doc, { type: "component", label: name, id: name });
      for (let i = 0; i < size; i++) addChild(doc, { type: "component", label: `${name} ${i}`, id: `${name}${i}`, parent: parent.id });
    }
    doc.nodes[NodeId.parse("busy0")]?.files.push(touch("src/busy.ts"));
    const layout = lay(doc);
    expect(layout.branches.get(NodeId.parse("quiet"))).toBe(9);
    expect(layout.branches.get(NodeId.parse("busy"))).toBe(0);
    expect(lay(doc, { opened: new Set(["quiet"]) }).branches.get(NodeId.parse("quiet"))).toBe(0);
    expect(lay(doc, { collapsed: new Set(["busy"]) }).branches.get(NodeId.parse("busy"))).toBe(6);
  });

  it("keeps cells and their names clear of each other in a messy session", () => {
    const doc = steps(emptyDoc(), 2, 2, 2);
    const long = "Send people to the project they were invited to after sign-up, including single sign-on";
    for (const parent of ["s0", "s2", "s3"]) {
      for (let i = 0; i < 5; i++) {
        const sub = addChild(doc, { type: "task", label: `${long} ${i}`, id: `${parent}_${i}`, parent: NodeId.parse(parent) });
        if (i === 1) addChild(doc, { type: "note", label: long, id: `${parent}_n`, parent: sub.id });
      }
    }
    for (let i = 0; i < 9; i++) {
      const part = addChild(doc, { type: i % 3 ? "component" : "risk", label: `${long} ${i}`, id: `c${i}` });
      if (i % 4 === 0) addChild(doc, { type: "decision", label: long, id: `c${i}_d`, parent: part.id });
    }
    const { cells } = lay(doc);
    expect(cells.size).toBe(Object.keys(doc.nodes).length - 1);
    const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const all = [...cells.values()];
    const clashes = all.flatMap((a, i) => all.slice(i + 1).filter((b) => overlap(a.box, b.box)).map((b) => `${a.id} ${b.id}`));
    expect(clashes).toEqual([]);
  });

  it("draws only what a view holds", () => {
    const doc = steps(emptyDoc(), 1, 0, 0);
    addChild(doc, { type: "component", label: "API", id: "api" });
    expect([...lay(doc, {}, "plan").cells.keys()].map(String)).toEqual(["s0"]);
    expect([...lay(doc, {}, "hld").cells.keys()].map(String)).toEqual(["api"]);
    expect(lay(doc, {}, "hld").codeHeading).toBeNull();
  });
});

describe("cellByArrow", () => {
  const centers = new Map(Object.entries({ root: { x: 0, y: 0 }, a: { x: 100, y: 100 }, b: { x: 300, y: 100 }, c: { x: 110, y: 200 } }));
  it("goes to the nearest cell that way, and back up to the title", () => {
    expect(cellByArrow(centers, "a", "ArrowRight")).toBe("b");
    expect(cellByArrow(centers, "a", "ArrowDown")).toBe("c");
    expect(cellByArrow(centers, "b", "ArrowRight")).toBeUndefined();
    expect(cellByArrow(centers, "b", "ArrowUp")).toBe("root");
  });
});

describe("neuron shapes", () => {
  it("draws the same cell the same way every time, and different cells differently", () => {
    const shape = (seed: string) => cellSvg({ seed, r: 32, look: "done", dendrites: [240, 300] });
    expect(shape("a")).toBe(shape("a"));
    expect(shape("a")).not.toBe(shape("b"));
    expect(shape("a")).not.toContain("NaN");
  });

  it("stops an axon short of the cell it reaches, and gives up without room for one", () => {
    const from = { x: 0, y: 0, reach: 30 };
    const drawn = axon({ from, to: { x: 200, y: 0, reach: 30 }, live: true });
    expect(drawn?.svg).not.toContain("NaN");
    expect([drawn?.leaves, drawn?.arrives]).toEqual([0, 180]);
    const boutons = [...(drawn?.svg.matchAll(/n-bouton" cx="([\d.]+)" cy="([-\d.]+)"/g) ?? [])].map((m) => Math.hypot(Number(m[1]) - 200, Number(m[2])));
    expect(boutons.length).toBe(3);
    for (const d of boutons) expect(d).toBeGreaterThan(36);
    expect(axon({ from, to: { x: 50, y: 0, reach: 30 } })).toBeNull();
    expect(axon({ from, to: { x: 0, y: 0, reach: 30 } })).toBeNull();
  });

  it("keeps dendrites off the directions already taken", () => {
    expect(freeAngles([350, 90, 180], [10], 3)).toEqual([90, 180]);
  });
});
