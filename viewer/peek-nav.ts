/** Where the arrow keys go on the overview board. Pure, so it is unit-tested without a DOM. */

/** A card's place on the board: its lane, left to right, and how far down that lane. */
export interface CardPosition {
  lane: number;
  row: number;
}

/** The board's session ids, lane by lane, each lane top to bottom. */
export type BoardCards = readonly (readonly string[])[];

export function cardPosition(lanes: BoardCards, id: string): CardPosition | undefined {
  for (const [lane, cards] of lanes.entries()) {
    const row = cards.indexOf(id);
    if (row >= 0) return { lane, row };
  }
  return undefined;
}

export const ARROW_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] as const;
export type ArrowKey = (typeof ARROW_KEYS)[number];

/**
 * The card an arrow key leads to: up and down stay in the lane, left and right go to the next lane
 * that has any, as far down as it reaches. Undefined at an edge of the board.
 */
export function neighbourCard(lanes: BoardCards, from: CardPosition, key: ArrowKey): string | undefined {
  if (key === "ArrowUp") return lanes[from.lane]?.[from.row - 1];
  if (key === "ArrowDown") return lanes[from.lane]?.[from.row + 1];
  const step = key === "ArrowLeft" ? -1 : 1;
  for (let lane = from.lane + step; lane >= 0 && lane < lanes.length; lane += step) {
    const cards = lanes[lane];
    if (cards?.length) return cards[Math.min(from.row, cards.length - 1)];
  }
  return undefined;
}
