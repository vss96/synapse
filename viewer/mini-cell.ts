/** Small neurons for the panels: one for a session, step or part of the code, and a line of them for progress. */

import { isTask } from "../src/model/kinds.js";
import type { MindmapListItem, MindmapNode } from "../src/model/schema.js";
import { escXml } from "./dom.js";
import { lookOf } from "./neuron-layout.js";
import { cellSvg, type Look } from "./neuron-shape.js";
import { isFinished } from "./session-filter.js";

/** Drawn at this radius and scaled down, so the dendrites keep the map's proportions. */
const R = 24;
const VIEW = 50;

/** A cell the height of a line or two of text. Without a `name` it's decoration, for where the words say it too. */
export function miniCell(look: Look, seed: string, name = "", cls = ""): string {
  const said = name ? `role="img" aria-label="${escXml(name)}"` : `aria-hidden="true"`;
  const dendrites = look === "next" ? [] : [35, 90, 145, 215, 270, 325];
  return `<svg class="mini-cell look-${look} ${look === "hot" ? "hot" : ""} ${cls}" viewBox="${-VIEW} ${-VIEW} ${2 * VIEW} ${2 * VIEW}" ${said}>${name ? `<title>${escXml(name)}</title>` : ""}${cellSvg({ seed, r: R, look, dendrites })}</svg>`;
}

export const nodeCell = (node: MindmapNode): string => miniCell(node.type === "root" ? "group" : lookOf(node), node.id, isTask(node) ? node.status.replace("_", " ") : node.type.replace("_", " "));

export function sessionLook(s: MindmapListItem): Look {
  if (s.blockedTasks > 0) return "hot";
  if (s.activeTask) return "now";
  return isFinished(s) || s.completedTasks > 0 ? "done" : "next";
}

/** With more steps than this, each bead stands for several. */
const MAX_BEADS = 10;
const BEAD_PITCH = 12;

export interface Progress {
  total: number;
  done: number;
  /** What the step the session is at is doing, if it's at one. */
  at: "now" | "hot" | null;
}

/** How the beads split: finished, the current one, and those to come. A plan that isn't finished never looks it. */
export function beadCounts({ total, done, at }: Progress): { done: number; at: number; next: number } {
  const beads = Math.min(total, MAX_BEADS);
  const current = at && done < total ? 1 : 0;
  const finished = done >= total ? beads : Math.min(beads - 1, Math.floor((done / total) * beads));
  return { done: finished, at: current, next: beads - finished - current };
}

/** A plan's progress as beads on an axon: filled when finished, bright or coral where it is now, hollow to come. */
export function progressBeads(progress: Progress): string {
  if (progress.total === 0) return "";
  const counts = beadCounts(progress);
  const looks = [...Array<string>(counts.done).fill("done"), ...Array<string>(counts.at).fill(progress.at ?? "now"), ...Array<string>(counts.next).fill("next")];
  const x = (i: number) => 7 + i * BEAD_PITCH;
  const axon = looks.slice(1).map((look, i) => `<path class="bead-axon ${look === "next" ? "bead-axon-next" : ""}" d="M${x(i)} 7H${x(i + 1)}"/>`);
  const beads = looks.map((look, i) => `<circle class="bead bead-${look}" cx="${x(i)}" cy="7" r="${look === "done" ? 3.6 : look === "next" ? 3 : 5.4}"/>`);
  return `<svg class="beads" width="${x(looks.length - 1) + 7}" height="14" aria-hidden="true">${axon.join("")}${beads.join("")}</svg>`;
}
