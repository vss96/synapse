/** The keyboard shortcuts dialog, opened with "?" or from the legend. */

import { byId, escXml, isTyping } from "./dom.js";

interface Shortcut {
  /** Alternatives, each a sequence of keys pressed together. */
  keys: string[][];
  where: string;
  what: string;
}

/** Every key the viewer answers to. Keep it in step with the Keyboard table in docs/guide/viewer.md. */
export const SHORTCUTS: Shortcut[] = [
  { keys: [["?"]], where: "Anywhere", what: "Show or hide these shortcuts" },
  { keys: [["⌘", "K"], ["Ctrl", "K"]], where: "Anywhere", what: "Open the command menu, to go to a session or run an action" },
  { keys: [["/"]], where: "Anywhere", what: "Go to the find box" },
  { keys: [["o"]], where: "Anywhere", what: "Show or hide the overview of every session" },
  { keys: [["n"]], where: "Anywhere", what: "Go to the next card that changed since you last looked" },
  { keys: [["⌥", "↑"], ["⌥", "↓"]], where: "Anywhere", what: "Previous or next session" },
  { keys: [["]"]], where: "Anywhere", what: "Show or hide the side panel" },
  { keys: [["⇧", "1"]], where: "Anywhere", what: "Fit the whole map" },
  { keys: [["⇧", "2"]], where: "Anywhere", what: "Zoom to the selected card and its branch" },
  { keys: [["Esc"]], where: "Anywhere", what: "Close the session drawer or peek, or clear a file or change-kind highlight" },
  { keys: [["⌘", "↵"], ["Ctrl", "↵"]], where: "In the answer box", what: "Send your answer to the waiting agent" },
  { keys: [["Enter"]], where: "On a session title", what: "Open that session" },
  { keys: [["Space"]], where: "On an overview card", what: "Peek at its session, or close peek" },
  { keys: [["↑"], ["↓"], ["←"], ["→"]], where: "On an overview card", what: "Go to another card; peek follows" },
  { keys: [["Tab"]], where: "On a peeked card", what: "Move into peek; Shift+Tab goes back" },
  { keys: [["Enter"]], where: "On an overview card", what: "Open that session" },
  { keys: [["←"], ["→"]], where: "On the map", what: "Go to the nearest cell that way. As cards: to the parent, or the first child" },
  { keys: [["↑"], ["↓"]], where: "On the map", what: "Go to the nearest cell that way. As cards: to the previous or next sibling" },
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
// A click on the backdrop lands on the dialog itself, and so does one on its padding: only one
// outside the dialog's box is on the backdrop.
dialog.addEventListener("click", (e) => {
  if (e.target !== dialog) return;
  const box = dialog.getBoundingClientRect();
  const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
  if (!inside) dialog.close();
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey) return;
  // Not shortcutBlocked: "?" also closes the dialog it opened.
  if (isTyping(e.target)) return;
  e.preventDefault();
  toggleShortcuts();
});
