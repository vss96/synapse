/** The color a session has everywhere in the neuron style, so you know it again from the board to its map. */

export const HUES = ["blue", "violet", "teal"] as const;
export type Hue = (typeof HUES)[number];

export function hueOf(sessionId: string): Hue {
  let h = 0;
  for (let i = 0; i < sessionId.length; i++) h = (Math.imul(h, 31) + sessionId.charCodeAt(i)) >>> 0;
  return HUES[h % HUES.length] ?? "blue";
}
