/** The page a finished session opens on: what to settle before merging, what the agent chose, and what to read first. */

import { isFinished } from "../src/model/board-steps.js";
import { isTask } from "../src/model/kinds.js";
import { handoffOf, type FileToRead, type HandoffPoint, type HandoffView } from "../src/model/handoff.js";
import type { MindmapDocument, MindmapNode } from "../src/model/schema.js";
import { showMap } from "./canvas.js";
import { byId, errorMessage, escXml, setHtml } from "./dom.js";
import { EDITOR_NAMES, editorUrl } from "./editor-link.js";
import { changePrompt, settlePrompt } from "./handoff-prompt.js";
import { hueOf } from "./hue.js";
import { ROOT } from "./layout.js";
import { FONT_FAMILY, measurer } from "./measure.js";
import { miniCell } from "./mini-cell.js";
import { axon, cellSvg, membraneRadius, type Look } from "./neuron-shape.js";
import { overlapsAmong } from "./overlap-view.js";
import { openSidebar } from "./panels.js";
import { repoName, worktreeName } from "./session-groups.js";
import { sessionHash } from "./session-link.js";
import { onSessionsChange } from "./sessions.js";
import { updateTabUI } from "./sidebar.js";
import { handoffShown, nodeById, render, state } from "./state.js";
import { focusCard } from "./svg-render.js";
import { wrapLines } from "./text-fit.js";
import { timeAgo } from "./time.js";
import { duration, sessionTimeline } from "./timeline.js";
import { toast } from "./toast.js";

const page = byId("handoff");
const openBtn = byId("handoff-btn");

/** Whether the notes under a written handoff are unfolded, which a redraw would otherwise forget. */
let notesOpen = { session: "", open: false };

const plural = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;
const fileName = (path: string) => path.split("/").pop() ?? path;

function headHtml(doc: MindmapDocument, view: HandoffView): string {
  const item = state.localFile === null ? state.sessions.find((s) => s.id === doc.id) : undefined;
  const nowMs = Date.now();
  const { start, end, truncated } = sessionTimeline(doc, nowMs);
  const place = item ? [repoName(item), worktreeName(item)].filter(Boolean).join(", ") : state.localFile;
  const finished = `Finished ${timeAgo(new Date(end).toISOString(), nowMs)}${truncated ? "" : `, ${duration(end - start)} in all`}`;
  const since = view.startedSince.length ? `<p class="handoff-stale">Written before the agent started ${view.startedSince.map((label) => `“${escXml(label)}”`).join(", ")}, so it may be out of date.</p>` : "";
  return `
    <div class="handoff-head">
      <div class="handoff-top">
        <span class="handoff-where">${escXml([place, finished].filter(Boolean).join(". "))}</span>
        <button class="handoff-button handoff-map" data-show-map data-focus="show-map">See the map</button>
      </div>
      <h2>${escXml(doc.title)}</h2>
      ${view.outcome ? `<p class="handoff-outcome">${escXml(view.outcome)}</p>` : ""}
      <p class="handoff-source">${view.written ? "This is what the agent says about its work. Synapse hasn't checked it." : "The agent didn't write a handoff, so this is put together from what it noted on the map. Synapse hasn't checked it."}</p>
      ${since}
    </div>`;
}

/** One thing to look at, with its prompt to copy and a way to its card. */
function pointHtml(item: HandoffPoint, look: Look, key: string, copy?: string): string {
  const detail = [item.insteadOf ? `Instead of: ${item.insteadOf}` : "", item.detail ?? ""].filter(Boolean);
  return `
    <li class="handoff-item">
      ${miniCell(look, key)}
      <div class="handoff-said"><strong>${escXml(item.text)}</strong>${detail.map((line) => `<p>${escXml(line)}</p>`).join("")}</div>
      <div class="handoff-actions">
        ${copy ? `<button class="handoff-button" data-prompt="${escXml(key)}" data-focus="prompt:${escXml(key)}">${escXml(copy)}</button>` : ""}
        ${item.nodeId ? `<button class="handoff-button quiet" data-show-node="${escXml(item.nodeId)}" data-focus="show:${escXml(key)}" aria-label="${escXml(`See “${item.text}” on the map`)}">See on map</button>` : ""}
      </div>
    </li>`;
}

/** The other sessions that changed some of the same files, which will conflict or need merging in some order. */
function overlapItems(doc: MindmapDocument): string[] {
  if (state.localFile !== null) return [];
  return (overlapsAmong(state.sessions, Date.now()).get(doc.id) ?? []).map(({ other, files }) => {
    const named = files.slice(0, 3).map(fileName).join(", ");
    return `
    <li class="handoff-item hue-${hueOf(other.id)}">
      ${miniCell("done", other.id)}
      <div class="handoff-said"><strong>“${escXml(other.title)}” changed ${files.length === 1 ? escXml(named) : `${files.length} of the same files`} too</strong><p>${files.length === 1 ? "" : `${escXml(named)}${files.length > 3 ? ` and ${files.length - 3} more` : ""}. `}Whichever you merge second may conflict.</p></div>
      <div class="handoff-actions"><a class="handoff-button" href="${escXml(sessionHash(other.id))}" data-focus="other:${escXml(other.id)}">Open that session</a></div>
    </li>`;
  });
}

const sectionHtml = (title: string, items: readonly string[], none = "") =>
  items.length || none ? `<section class="handoff-section"><h3>${title}</h3>${items.length ? `<ul>${items.join("")}</ul>` : ""}${none ? `<p class="handoff-none">${none}</p>` : ""}</section>` : "";

function notesHtml(doc: MindmapDocument, { notes, written }: HandoffView): string {
  const items = notes.map((n) => pointHtml(n, n.type === "risk" ? "hot" : n.type === "hypothesis" ? "next" : "done", `note-${n.nodeId}`));
  if (!written) return sectionHtml("Notes it left on the map", items);
  if (items.length === 0) return "";
  return `<details class="handoff-section" ${notesOpen.session === doc.id && notesOpen.open ? "open" : ""}><summary data-focus="notes">Also noted on the map (${notes.length})</summary><ul>${items.join("")}</ul></details>`;
}

function fileHtml(doc: MindmapDocument, { path, why, file }: FileToRead): string {
  const url = file?.touch.action === "delete" ? undefined : editorUrl(state.editor, path, doc.workspacePath, file?.touch.action === "read" ? undefined : file?.touch.lines);
  const name = `<code>${escXml(path)}</code>`;
  const changes = file?.changes.length ? plural(file.changes.length, "change") : file ? (file.autoDetected ? "Not logged" : "") : "Not on the map";
  const title = file?.autoDetected ? "The agent didn't log this one: Synapse saw it change" : file ? "" : "The agent named it here, but logged no change to it";
  return `
    <li>
      <div class="handoff-file">${url ? `<a href="${escXml(url)}" data-focus="file:${escXml(path)}" title="Open in ${escXml(EDITOR_NAMES[state.editor])}">${name}</a>` : name}${why ? `<p>${escXml(why)}</p>` : ""}</div>
      ${changes ? `<span class="handoff-count" title="${escXml(title)}">${changes}</span>` : ""}
    </li>`;
}

/** The most names listed for the files that aren't in the reading list. */
const MAX_OTHERS = 4;

function filesHtml(doc: MindmapDocument, { readFirst, otherFiles }: HandoffView): string {
  const others = otherFiles.length
    ? `<p class="handoff-others">${readFirst.length ? `Then ${plural(otherFiles.length, "more file")}` : plural(otherFiles.length, "file")}: ${escXml(otherFiles.slice(0, MAX_OTHERS).map(fileName).join(", "))}${otherFiles.length > MAX_OTHERS ? "…" : ""}</p>`
    : "";
  return `
    <section class="handoff-panel">
      <h3>Read these first</h3>
      ${readFirst.length ? `<ol>${readFirst.map((f) => fileHtml(doc, f)).join("")}</ol>` : `<p class="handoff-none">${others ? "Every changed file was deleted." : "The agent logged no changed files."}</p>`}
      ${others}
      ${readFirst.length || others ? `<button class="handoff-button" data-all-changes data-focus="all-changes">See every change</button>` : ""}
    </section>`;
}

const STEP_W = 112;
const STEP_R = 17;
const PER_ROW = 4;
const LABEL_LINE = 15;
const stepWidth = measurer(`600 12px ${FONT_FAMILY}`, 7);

/** The plan's steps in reading order, coral where one of them has something to settle. */
function stepsHtml(doc: MindmapDocument, { settle }: HandoffView): string {
  const steps = (doc.nodes[ROOT]?.children ?? []).flatMap((id) => {
    const node = doc.nodes[id];
    return node && isTask(node) ? [node] : [];
  });
  if (steps.length === 0) return "";
  const tops = new Set(settle.flatMap((s) => (s.nodeId ? [topStep(doc, s.nodeId)] : [])));
  const hot = new Set(steps.map((s) => s.id).filter((id) => tops.has(id)));
  const cells: string[] = [];
  const axons: string[] = [];
  let y = 0;
  for (let i = 0; i < steps.length; i += PER_ROW) {
    const row = steps.slice(i, i + PER_ROW);
    const cy = y + 46;
    let lines = 1;
    row.forEach((step, column) => {
      const x = column * STEP_W + STEP_W / 2;
      const look: Look = hot.has(step.id) ? "hot" : "done";
      const label = wrapLines(step.label, STEP_W - 10, 3, stepWidth);
      lines = Math.max(lines, label.length);
      const reach = membraneRadius(STEP_R, look);
      const last = i + column === steps.length - 1;
      // The last of a row reaches out past the edge, to the start of the next.
      const shape = last ? null : axon({ from: { x, y: cy, reach }, to: { x: x + STEP_W, y: cy, reach }, width: 4 });
      if (shape) axons.push(`<g class="${look}">${shape.svg}</g>`);
      cells.push(`<g class="handoff-step look-${look} ${look}" role="button" tabindex="0" data-show-node="${escXml(step.id)}" data-focus="step:${escXml(step.id)}" aria-label="${escXml(`${step.label}${look === "hot" ? ", something to settle" : ""}. See it on the map`)}">
        <title>${escXml(step.label)}</title>
        <rect class="cell-hit" x="${x - STEP_W / 2 + 2}" y="${y + 4}" width="${STEP_W - 4}" height="${46 + STEP_R + 16 + label.length * LABEL_LINE}" rx="10"/>
        <g transform="translate(${x} ${cy})">${cellSvg({ seed: step.id, r: STEP_R, look, dendrites: [215, 250, 290, 325] })}</g>
        ${label.map((line, l) => `<text text-anchor="middle" x="${x}" y="${cy + STEP_R + 28 + l * LABEL_LINE}">${escXml(line)}</text>`).join("")}
      </g>`);
    });
    y = cy + STEP_R + 28 + lines * LABEL_LINE;
  }
  const width = PER_ROW * STEP_W;
  return `
    <section class="handoff-panel">
      <h3>How it got here</h3>
      <svg class="handoff-steps" viewBox="0 0 ${width} ${y}" role="group" aria-label="The plan's steps">${axons.join("")}${cells.join("")}</svg>
      <p class="handoff-none">${hot.size ? "Coral steps have something to settle. " : ""}Click a step to see it on the map.</p>
    </section>`;
}

/** The step right under the root that a node belongs to. */
function topStep(doc: MindmapDocument, id: string): string {
  let node: MindmapNode | undefined = nodeById(doc, id);
  while (node && node.parent !== null && node.parent !== ROOT) node = doc.nodes[node.parent];
  return node?.id ?? id;
}

export function renderHandoff(): void {
  const doc = state.currentDoc;
  openBtn.hidden = !doc || !isFinished(doc);
  if (!doc || !handoffShown()) return;
  const view = handoffOf(doc);
  const settle = [...view.settle.map((item, i) => pointHtml(item, "hot", `settle-${i}`, "Copy a prompt to check")), ...overlapItems(doc)];
  const none = view.settle.length ? "" : view.written ? "The agent listed nothing to settle." : "The agent recorded no risks.";
  page.className = `handoff hue-${hueOf(doc.id)}`;
  setHtml(
    page,
    `<div class="handoff-columns">
      <div>
        ${headHtml(doc, view)}
        ${sectionHtml("Before you merge", settle, none)}
        ${sectionHtml(view.written ? "Chosen without asking you" : "Decisions it recorded", view.choices.map((item, i) => pointHtml(item, "done", `choice-${i}`, "Copy a prompt to change")))}
        ${notesHtml(doc, view)}
      </div>
      <div class="handoff-side">
        ${filesHtml(doc, view)}
        ${stepsHtml(doc, view)}
      </div>
    </div>`,
  );
}

async function copyPrompt(key: string): Promise<void> {
  const doc = state.currentDoc;
  if (!doc) return;
  const { settle, choices, written } = handoffOf(doc);
  const [list, index] = key.split("-");
  const item = (list === "settle" ? settle : choices)[Number(index)];
  if (!item) return;
  const from = { doc, live: state.localFile === null, written };
  try {
    await navigator.clipboard.writeText(list === "settle" ? settlePrompt(item, from) : changePrompt(item, from));
    toast("Copied. Paste it to an agent.");
  } catch (err) {
    toast(`Could not copy the prompt: ${errorMessage(err)}`, { error: true });
  }
}

function act(target: Element): boolean {
  const el = target.closest<HTMLElement | SVGElement>("[data-prompt], [data-show-node], [data-all-changes], [data-show-map]");
  if (!el) return false;
  if (el.dataset.prompt !== undefined) {
    void copyPrompt(el.dataset.prompt);
  } else if (el.dataset.showNode !== undefined) {
    state.activeTab = "inspector";
    updateTabUI();
    openSidebar();
    focusCard(el.dataset.showNode);
  } else {
    if (el.dataset.allChanges !== undefined) {
      state.activeTab = "files";
      updateTabUI();
      openSidebar();
    }
    showMap();
    render();
    openBtn.focus();
  }
  return true;
}

page.addEventListener("click", (e) => {
  if (e.target instanceof Element) act(e.target);
});

// The steps are drawn in an SVG, which has no buttons of its own.
page.addEventListener("keydown", (e) => {
  if ((e.key !== "Enter" && e.key !== " ") || !(e.target instanceof SVGElement)) return;
  if (act(e.target)) e.preventDefault();
});

page.addEventListener(
  "toggle",
  (e) => {
    if (e.target instanceof HTMLDetailsElement) notesOpen = { session: state.currentDoc?.id ?? "", open: e.target.open };
  },
  true, // it doesn't bubble
);

openBtn.addEventListener("click", () => {
  state.handoff = true;
  render();
  page.querySelector<HTMLElement>("[data-show-map]")?.focus();
});

// Another session may have changed the same files since.
onSessionsChange(renderHandoff);
