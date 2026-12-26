/**
 * What the overview board draws for a session: which of its steps fit in the room there is, and which
 * sessions go side by side because they changed the same files. Pure, so it is unit-tested without a DOM.
 */

import type { BoardStep, MindmapListItem } from "../src/model/schema.js";

export type BoardCell =
  | { kind: "step"; step: BoardStep; current: boolean }
  /** Steps that aren't drawn, before or after the ones that are. */
  | { kind: "earlier"; count: number }
  | { kind: "later"; count: number };

/** The room a cell takes, in units of one ordinary step. */
export type CellWidth = (cell: BoardCell) => number;

/** The cells for a session, left to right, taking no more than `room` unless its current step alone does. */
export function boardCells(s: MindmapListItem, room: number, widthOf: CellWidth): BoardCell[] {
  const { steps } = s;
  if (!steps) return [];
  const { shown } = steps;
  const at = Math.max(0, shown.findIndex((step) => step.id === steps.current));
  const cell = (step: BoardStep): BoardCell => ({ kind: "step", step, current: step.id === steps.current });
  /** Steps `from` to `to` drawn, and the others counted: except a single one, which takes no more room than its count. */
  const cells = (from: number, to: number): BoardCell[] => {
    const [first, last] = [shown[0], shown.at(-1)];
    const before = steps.earlier + from;
    const after = steps.later + shown.length - to;
    return [
      ...(before === 1 && from === 1 && first ? [cell(first)] : before ? [{ kind: "earlier" as const, count: before }] : []),
      ...shown.slice(from, to).map(cell),
      ...(after === 1 && to === shown.length - 1 && last ? [cell(last)] : after ? [{ kind: "later" as const, count: after }] : []),
    ];
  };
  const fits = (drawn: readonly BoardCell[]) => drawn.reduce((sum, c) => sum + widthOf(c), 0) <= room;
  let [from, to] = [0, shown.length];
  while (to - from > 1 && !fits(cells(from, to))) {
    // The next step says more than the one before, so it goes last.
    if (to - 1 - at > 1 || from === at) to--;
    else from++;
  }
  // Still too wide: the counts go too, and the session's progress says the rest.
  let drawn = cells(from, to);
  if (!fits(drawn)) drawn = drawn.slice(0, drawn.findIndex((c) => c.kind === "step" && c.current) + 1);
  if (!fits(drawn)) drawn = drawn.slice(-1);
  return drawn;
}

export interface PairedRow {
  item: MindmapListItem;
  /** The session right under it changed some of the same files. */
  pairedWithNext: boolean;
}

/** The order `items` come in, except that a session sharing files with an earlier one is moved up under it. */
export function pairRows(items: readonly MindmapListItem[], shares: (a: string, b: string) => boolean): PairedRow[] {
  const left = [...items];
  const rows: PairedRow[] = [];
  while (left.length) {
    const item = left.shift();
    if (!item) break;
    const mate = left.findIndex((other) => shares(item.id, other.id));
    const [other] = mate >= 0 ? left.splice(mate, 1) : [];
    rows.push({ item, pairedWithNext: other !== undefined });
    if (other) rows.push({ item: other, pairedWithNext: false });
  }
  return rows;
}
