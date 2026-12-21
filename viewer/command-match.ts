/** Matching the command menu's entries. Pure, so it is unit-tested without a DOM. */

export interface Command {
  /** Stays the same between renders. */
  id: string;
  label: string;
  /** More about it, shown beside the label and searched too. */
  detail?: string;
  /** The keys that do the same, as shown in the shortcuts list. */
  keys?: string;
  run: () => void;
}

/** Where a word was found: at the label's start, at the start of one of its words, inside it, or only in the detail. */
function rank(label: string, detail: string, word: string): number {
  const at = label.indexOf(word);
  if (at === 0) return 0;
  if (at > 0 && /[^\p{L}\p{N}]/u.test(label[at - 1] ?? "")) return 1;
  if (at > 0) return 2;
  return detail.includes(word) ? 3 : Infinity;
}

/** The commands that contain every word of `query`, best matches first and otherwise in the order given. */
export function matchCommands<T extends Pick<Command, "label" | "detail">>(commands: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return commands
    .map((command) => {
      const label = command.label.toLowerCase();
      const detail = (command.detail ?? "").toLowerCase();
      return { command, score: words.reduce((sum, w) => sum + rank(label, detail, w), 0) };
    })
    .filter((m) => m.score < Infinity)
    .sort((a, b) => a.score - b.score)
    .map((m) => m.command);
}
