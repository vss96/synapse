/** Where the arrow keys go on the overview board. Pure, so it is unit-tested without a DOM. */

/** A card's place on the board: its lane, top to bottom, and how far down that lane. */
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
 * The card an arrow key leads to: up and down go through the whole board, from one lane into the next;
 * left and right jump to the previous or next lane that has any, as far down as it reaches. Undefined at an edge of the board. With `gone`, the card
 * at `from` has left the board, so whatever is in its row now is the next one down.
 */
export function neighbourCard(lanes: BoardCards, from: CardPosition, key: ArrowKey, gone = false): string | undefined {
  const cards = lanes[from.lane];
  // The lane may have got shorter than the row the gone card was in.
  if (key === "ArrowUp") return cards?.[Math.min(from.row, cards.length) - 1] ?? lanes.slice(0, from.lane).flat().at(-1);
  if (key === "ArrowDown") return cards?.[gone ? from.row : from.row + 1] ?? lanes.slice(from.lane + 1).flat()[0];
  const step = key === "ArrowLeft" ? -1 : 1;
  for (let lane = from.lane + step; lane >= 0 && lane < lanes.length; lane += step) {
    const cards = lanes[lane];
    if (cards?.length) return cards[Math.min(from.row, cards.length - 1)];
  }
  return undefined;
}
