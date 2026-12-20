/** The keyboard shortcuts dialog, opened with "?" or from the legend. */

import { byId, escXml } from "./dom.js";

interface Shortcut {
  /** Alternatives, each a sequence of keys pressed together. */
  keys: string[][];
  where: string;
  what: string;
}

/** Every key the viewer answers to. Keep it in step with the Keyboard table in docs/guide/viewer.md. */
export const SHORTCUTS: Shortcut[] = [
  { keys: [["?"]], where: "Anywhere", what: "Show or hide these shortcuts" },
  { keys: [["/"]], where: "Anywhere", what: "Go to the find box" },
  { keys: [["o"]], where: "Anywhere", what: "Show or hide the overview of every session" },
  { keys: [["n"]], where: "Anywhere", what: "Go to the next card that changed since you last looked" },
  { keys: [["⌥", "↑"], ["⌥", "↓"]], where: "Anywhere", what: "Previous or next session" },
  { keys: [["]"]], where: "Anywhere", what: "Show or hide the side panel" },
  { keys: [["Esc"]], where: "Anywhere", what: "Close the session drawer, or clear a file or change-kind highlight" },
  { keys: [["Enter"]], where: "On a session title", what: "Open that session" },
  { keys: [["←"], ["→"]], where: "On a card", what: "Go to its parent, or to its first child" },
  { keys: [["↑"], ["↓"]], where: "On a card", what: "Go to the previous or next sibling" },
  { keys: [["Enter"], ["Space"]], where: "On a card", what: "Open it in the Inspector" },
  { keys: [["-"], ["+"]], where: "On a card", what: "Fold or unfold its branch" },
];

const keysHtml = (keys: string[][]) => keys.map((combo) => combo.map((k) => `<kbd>${escXml(k)}</kbd>`).join(" ")).join(" / ");

export function shortcutsHtml(shortcuts: readonly Shortcut[] = SHORTCUTS): string {
  const rows = shortcuts.map((s) => `<tr><td class="shortcut-keys">${keysHtml(s.keys)}</td><td class="shortcut-where">${escXml(s.where)}</td><td>${escXml(s.what)}</td></tr>`).join("");
  return `<table class="shortcut-table"><tbody>${rows}</tbody></table>`;
}

const dialog = byId("shortcuts", HTMLDialogElement);
byId("shortcuts-list").innerHTML = shortcutsHtml();

export function toggleShortcuts(): void {
  if (dialog.open) dialog.close();
  else dialog.showModal();
}

byId("shortcuts-btn").addEventListener("click", toggleShortcuts);
byId("help-btn").addEventListener("click", toggleShortcuts);
byId("shortcuts-close").addEventListener("click", () => dialog.close());
// A click on the backdrop lands on the dialog itself, outside its content.
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) dialog.close();
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable)) return;
  e.preventDefault();
  toggleShortcuts();
});
