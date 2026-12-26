/** Draws one session's row on the overview board: its steps as cells, and a question as a cell you can answer in. */

import type { MindmapListItem } from "../src/model/schema.js";
import { ANSWER_NOTES, answerStatus, askedOf, canSend, draftOf, problemOf, replyKey } from "./answer.js";
import { MAX_ANSWER } from "./answer-send.js";
import { boardCells, type BoardCell } from "./board-cells.js";
import { escXml } from "./dom.js";
import { hueOf } from "./hue.js";
import { FONT_FAMILY, measurer } from "./measure.js";
import { axon, cellSvg, freeAngles, membraneRadius, stretchedCellSvg, type AxonEnd, type Look, type Point } from "./neuron-shape.js";
import { isFinished } from "./session-filter.js";
import { wrapLines } from "./text-fit.js";

// These match .cell-name, .cell-detail and .question-text in index.html.
const nameWidth = measurer(`600 14px ${FONT_FAMILY}`, 8);
const questionWidth = measurer(`700 15px ${FONT_FAMILY}`, 8.5);
const detailWidth = measurer(`400 12.5px ${FONT_FAMILY}`, 7);

const PITCH = 196;
const LABEL_W = 164;
const QUESTION_W = 456;
const QUESTION_PAD = 30;
const RADIUS = { done: 27, now: 37, next: 25, hot: 37, group: 27, finished: 19 } as const;
/** Between two rows whose sessions changed the same files, for the synapse that joins them. */
export const SYNAPSE_GAP = 84;

export interface RowDrawing {
  svg: string;
  /** The answer box over the question, if there's one to answer. */
  form: string;
  height: number;
  /** The session's current step, where a synapse to another session ends. */
  current?: AxonEnd;
}

/** Whether a session's current step is a question the board opens up. */
const asks = (s: MindmapListItem) => s.steps?.shown.some((step) => step.id === s.steps?.current && step.status === "blocked") ?? false;

/** One row, `width` pixels wide. With `labelsAbove`, the space under its cells is left for a synapse, and with `synapseAbove` over them. */
export function drawRow(s: MindmapListItem, width: number, { labelsAbove = false, synapseAbove = false } = {}): RowDrawing {
  const finished = isFinished(s);
  const qWidth = Math.min(QUESTION_W, width);
  const isQuestion = (cell: BoardCell): boolean => cell.kind === "step" && cell.current && cell.step.status === "blocked";
  const cells = boardCells(s, width / PITCH, (cell) => (isQuestion(cell) ? (qWidth + 24) / PITCH : 1));
  if (cells.length === 0) return { svg: `<svg width="${width}" height="40"><text class="cell-detail" x="0" y="25">No steps planned yet</text></svg>`, form: "", height: 64 };

  const lookOf = (cell: BoardCell): Look => {
    if (cell.kind === "earlier") return "group";
    if (cell.kind === "later") return "next";
    const { status } = cell.step;
    return status === "completed" ? "done" : status === "in_progress" ? "now" : status === "blocked" ? "hot" : "next";
  };
  const radiusOf = (look: Look) => (finished ? RADIUS.finished : RADIUS[look]);
  const nameOf = (cell: BoardCell) => (cell.kind === "step" ? cell.step.label : cell.kind === "earlier" ? "Earlier steps" : "Later steps");
  const lines = cells.map((cell) => (isQuestion(cell) ? [] : wrapLines(nameOf(cell), LABEL_W, 2, nameWidth)));
  const mostLines = Math.max(1, ...lines.map((l) => l.length));
  const question = asks(s) ? questionParts(s, qWidth) : null;

  const reach = Math.max(...cells.map((cell) => (isQuestion(cell) ? 0 : membraneRadius(radiusOf(lookOf(cell)), lookOf(cell)))));
  const labelH = 22 + mostLines * 17;
  const headroom = finished ? 24 : 52;
  const above = Math.max(labelsAbove ? reach + labelH + 6 : reach + headroom, (question?.h ?? 0) / 2 + 26);
  const below = Math.max(labelsAbove ? reach + 6 : reach + labelH, (question?.h ?? 0) / 2 + 26);
  const y = Math.round(above);
  const height = Math.round(above + below);

  let x = 0;
  const places = cells.map((cell, i) => {
    const look = lookOf(cell);
    const w = isQuestion(cell) ? qWidth + 24 : PITCH;
    const place = { cell, look, r: radiusOf(look), x: x + w / 2, lines: lines[i] ?? [], seed: `${s.id}:${cell.kind === "step" ? cell.step.id : cell.kind}` };
    x += w;
    return place;
  });
  type Place = (typeof places)[number];
  // An axon meets a stretched cell at its end, not at a circle around its middle.
  const end = (p: Place, side: 1 | -1): AxonEnd =>
    isQuestion(p.cell) ? { x: p.x + side * (qWidth / 2 - 22), y, reach: 30 } : { x: p.x, y, reach: membraneRadius(p.r, p.look) };

  let axons = "";
  let over = "";
  places.forEach((to, i) => {
    const from = places[i - 1];
    if (!from) return;
    const shape = axon({ from: end(from, 1), to: end(to, -1), pending: to.look === "next", live: to.look === "now", width: finished ? 5 : 6.4 });
    if (!shape) return;
    const hot = from.look === "hot" || to.look === "hot" ? "hot" : "";
    axons += `<g class="${hot}">${shape.svg}</g>`;
    over += shape.over;
  });

  const drawn = places.map((p, i) => {
    if (isQuestion(p.cell)) return question ? `<g class="hot" transform="translate(${p.x} ${y})">${stretchedCellSvg(p.seed, qWidth, question.h)}${question.text}</g>` : "";
    const taken = [labelsAbove ? 270 : 90, ...(i > 0 ? [152, 180, 208] : []), ...(i < places.length - 1 ? [0] : []), ...(synapseAbove && p.cell.kind === "step" && p.cell.current ? [238, 270, 302] : []), ...(labelsAbove ? [90, 238, 302] : [])];
    // None grow down through a name under the cell.
    const dendrites = freeAngles([238, 302, 208, 332, 270, 152, 28, ...(labelsAbove ? [122, 58] : [])], taken, finished ? 3 : 4, 28);
    const arms = i < places.length - 1 && places[i + 1]?.look !== "next" ? [0] : [];
    const top = labelsAbove ? y - reach - 16 - (p.lines.length - 1) * 17 : y + membraneRadius(p.r, p.look) + 22;
    const count = p.cell.kind === "earlier" ? `<text class="run-count" text-anchor="middle" x="${p.x}" y="${y + 7}">${p.cell.count}</text>` : p.cell.kind === "later" ? `<text class="cell-name" text-anchor="middle" x="${p.x}" y="${y + 5}">+${p.cell.count}</text>` : "";
    const cls = `look-${p.look} ${p.look === "hot" ? "hot" : ""}`;
    return `<g class="${cls}"><g transform="translate(${p.x} ${y})">${cellSvg({ seed: p.seed, r: p.r, look: p.look, dendrites, arms })}</g>${count}${p.lines.map((line, l) => `<text class="cell-name" text-anchor="middle" x="${p.x}" y="${top + l * 17}">${escXml(line)}</text>`).join("")}</g>`;
  });

  const at = places.find((p) => p.cell.kind === "step" && p.cell.current);
  const asked = places.find((p) => isQuestion(p.cell));
  return {
    svg: `<svg class="board-steps" width="${Math.max(width, x)}" height="${height}">${axons}${drawn.join("")}${over}</svg>`,
    form: question && asked ? question.form({ x: asked.x - qWidth / 2 + QUESTION_PAD, y: y + question.formY }, qWidth - 2 * QUESTION_PAD) : "",
    height,
    ...(at && !isQuestion(at.cell) ? { current: { x: at.x, y, reach: membraneRadius(at.r, at.look) } } : {}),
  };
}

interface QuestionParts {
  h: number;
  text: string;
  /** Where the answer box goes, down from the cell's middle. */
  formY: number;
  form: (at: Point, w: number) => string;
}

/** The text in a question's cell, and the box under it while an agent is waiting for the answer. */
function questionParts(s: MindmapListItem, w: number): QuestionParts {
  const task = s.steps?.current ?? "";
  const status = answerStatus(s.id, task);
  const draft = draftOf(s.id, task);
  // Something typed stays on screen even if the agent stops waiting.
  const box = status === "open" || status === "resend" || status === "sending" || (draft !== "" && status === "idle");
  const problem = problemOf(s.id, task);
  const note = problem ?? (box && status !== "resend" && status !== "idle" ? "" : status === "idle" && !draft ? "No agent is waiting for an answer here, so reply in its chat." : ANSWER_NOTES[status]);
  const inner = w - 2 * QUESTION_PAD;
  const said = (askedOf(s.id, task) ?? s.blockedNote)?.replace(/\s+/g, " ").trim();
  const title = said ? wrapLines(s.blockedTask ?? "", inner, 1, detailWidth) : [];
  const words = wrapLines(said || (s.blockedTask ?? "Waiting on you"), inner, Infinity, questionWidth);
  const noteLines = note ? wrapLines(note, inner, 3, detailWidth) : [];
  const h = 40 + title.length * 20 + words.length * 20 + (box ? 52 : 0) + (noteLines.length ? 6 + noteLines.length * 17 : 0);
  let y = -h / 2 + 20;
  const left = -w / 2 + QUESTION_PAD;
  const put = (cls: string, lines: readonly string[], step: number, drop: number) => {
    const out = lines.map((line, i) => `<text class="${cls}" x="${left}" y="${y + drop + i * step}">${escXml(line)}</text>`).join("");
    y += lines.length * step;
    return out;
  };
  const text = put("question-task", title, 20, 13) + put("question-text", words, 20, 15);
  const formY = y + 10;
  if (box) y += 52;
  y += 6;
  const key = escXml(replyKey(s.id, task));
  const sent = status === "sending";
  // data-keep: a redraw leaves the box you're typing in on the page (see setHtml).
  const form = (at: Point, width: number) => {
    if (!box) return "";
    // The parser drops a line break right after <textarea>, so a draft that starts with one needs another.
    const lead = draft.startsWith("\n") ? "\n" : "";
    return `<div class="board-answer" data-keep="answer:${key}" style="left:${at.x}px;top:${at.y}px;width:${width}px">
      <textarea data-keep="text" rows="1" maxlength="${MAX_ANSWER}" data-board-reply="${escXml(task)}" data-mindmap="${escXml(s.id)}" data-focus="board-reply:${key}" aria-label="${escXml(`Your answer to “${s.title}”`)}" placeholder="Your answer" ${sent ? "readonly" : ""}>${lead}${escXml(draft)}</textarea>
      <button type="button" data-keep="send" data-board-send data-focus="board-send:${key}" ${canSend(status, draft) ? "" : "disabled"}>${sent ? "Sending" : "Send"}</button>
    </div>`;
  };
  return { h, text: text + put("question-task", noteLines, 17, 13), formY, form };
}

/** The class for a session's color: grey once it's finished. */
export const rowHue = (s: MindmapListItem): string => `hue-${isFinished(s) ? "grey" : hueOf(s.id)}`;

/** The synapse from one session's current step down to another's, and which files it's about. */
export function drawSynapse(from: AxonEnd, to: AxonEnd, files: readonly string[], otherTitle: string, width: number): string {
  const shape = axon({ from, to, live: true, width: 8 });
  if (!shape) return "";
  const [file = "", ...rest] = files;
  const name = file.split("/").pop() ?? file;
  // Beside it, on whichever side has the room.
  const [near, far] = [Math.min(from.x, to.x) - 50, Math.max(from.x, to.x) + 50];
  const onRight = width - far >= Math.min(260, near);
  const [x, room, anchor] = onRight ? [far, width - far, "start"] : [near, near, "end"];
  const lines = [
    ...wrapLines(`${name}${rest.length ? ` and ${rest.length} more file${rest.length === 1 ? "" : "s"}` : ""}`, room, 1, nameWidth).map((line) => ["cell-name", line] as const),
    ...wrapLines(`Two sessions changed ${rest.length ? "these" : "this"}. Check before you merge.`, room, 3, detailWidth).map((line) => ["cell-detail", line] as const),
  ];
  const middle = (from.y + from.reach + to.y - to.reach) / 2;
  const top = middle - ((lines.length - 1) * 17) / 2 + 4;
  return `<svg class="board-synapse" aria-hidden="true"><title>${escXml(`Also changed in “${otherTitle}”:\n${files.join("\n")}`)}</title><g class="hot">${shape.svg}${shape.over}</g>${lines
    .map(([cls, line], i) => `<text class="${cls}" text-anchor="${anchor}" x="${x}" y="${top + i * 17}">${escXml(line)}</text>`)
    .join("")}</svg>`;
}
