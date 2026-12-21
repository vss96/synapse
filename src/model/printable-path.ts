/** Controls, line and paragraph separators, and the marks that reorder text. */
const UNPRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;

const SHORT: Record<string, string> = { "\t": "\\t", "\n": "\\n", "\r": "\\r" };

/**
 * A path as it can be written into line-based text that people and agents read. A file name can hold line
 * breaks, which would let it add lines of its own, so those and other unprintable characters are escaped.
 * For display only: stored paths stay raw, to match the real file.
 */
export function printablePath(path: string): string {
  return path.replace(UNPRINTABLE, (c) => SHORT[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
