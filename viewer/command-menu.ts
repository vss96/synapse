/** The command menu (⌘K): open any session, or do what the buttons do, from the keyboard. */

import { showMap, zoomToSelection } from "./canvas.js";
import { matchCommands, type Command } from "./command-match.js";
import { byId, escXml, isTyping } from "./dom.js";
import { isFinished } from "./session-filter.js";
import { repoName, worktreeName } from "./session-groups.js";
import { selectSession } from "./sessions.js";
import { handoffShown, render, state } from "./state.js";

const dialog = byId("command-menu", HTMLDialogElement);
const input = byId("command-input", HTMLInputElement);
const list = byId("command-list");

/** Without a query, only the latest sessions show, so the actions below them stay in sight. */
const RECENT_SESSIONS = 6;
const MAX_RESULTS = 50;

/** Actions that press one of the page's own buttons, so the menu can't do anything the button wouldn't. */
const BUTTONS: ReadonlyArray<{ button: string; label: string; keys?: string; mapOnly?: true }> = [
  { button: "overview-btn", label: "Show or hide the overview", keys: "O" },
  { button: "catch-up-btn", label: "Catch up on the next changed card", keys: "N", mapOnly: true },
  { button: "zoom-focus", label: "Focus the active task", mapOnly: true },
  { button: "zoom-fit", label: "Fit the whole map", keys: "⇧1", mapOnly: true },
  { button: "fold-btn", label: "Fold finished branches, or unfold", mapOnly: true },
  { button: "style-btn", label: "Switch the map between neurons and cards", mapOnly: true },
  { button: "layout-btn", label: "Switch the centered layout on or off", mapOnly: true },
  { button: "legend-toggle", label: "Show or hide the legend", mapOnly: true },
  { button: "sidebar-toggle", label: "Show or hide the side panel", keys: "]", mapOnly: true },
  { button: "sync-git-btn", label: "Sync Git", mapOnly: true },
  { button: "sessions-toggle", label: "Show or hide the session list" },
  { button: "refresh-btn", label: "Refresh" },
  { button: "upload-btn", label: "Open a mindmap file" },
  { button: "help-btn", label: "Keyboard shortcuts", keys: "?" },
];

function sessionCommands(): Command[] {
  return state.sessions
    .filter((s) => !s.archivedAt && (s.id !== state.currentId || state.overview))
    .map((s) => {
      const status = s.blockedTasks > 0 ? "blocked" : isFinished(s) ? "done" : s.activeTask;
      return {
        id: `session:${s.id}`,
        label: s.title,
        detail: [repoName(s), worktreeName(s), status].filter(Boolean).join(" · "),
        run: () => void selectSession(s.id),
      };
    });
}

function leaveHandoff() {
  showMap();
  render();
}

function actionCommands(): Command[] {
  const onMap = state.currentDoc !== null && !state.overview && !state.handoff;
  const buttons = BUTTONS.flatMap(({ button, label, keys, mapOnly }): Command[] => {
    const el = byId(button);
    if ((mapOnly && !onMap) || el.hidden || el.hasAttribute("disabled")) return [];
    return [{ id: button, label, keys, run: () => el.click() }];
  });
  if (handoffShown()) return [{ id: "show-map", label: "Show the map", run: leaveHandoff }, ...buttons];
  if (!onMap) return buttons;
  const views = [...document.querySelectorAll<HTMLElement>("#view-switcher button")]
    .filter((el) => !el.hidden && el.dataset.mode !== state.viewMode)
    .map((el): Command => ({ id: `view:${el.dataset.mode ?? "handoff"}`, label: `View: ${el.title}`, run: () => el.click() }));
  return [...buttons, { id: "zoom-selection", label: "Zoom to the selected card's branch", keys: "⇧2", run: zoomToSelection }, ...views];
}

let shown: Command[] = [];
let active = 0;

function draw() {
  const query = input.value.trim();
  const sessions = sessionCommands();
  shown = matchCommands([...(query ? sessions : sessions.slice(0, RECENT_SESSIONS)), ...actionCommands()], query).slice(0, MAX_RESULTS);
  active = Math.min(active, Math.max(0, shown.length - 1));
  list.innerHTML = shown.length
    ? shown
        .map(
          (c, i) => `
      <div class="command" id="command-${i}" role="option" aria-selected="${i === active}" data-index="${i}">
        <span class="command-label">${escXml(c.label)}</span>
        ${c.detail ? `<span class="command-detail">${escXml(c.detail)}</span>` : ""}
        ${c.keys ? `<kbd>${escXml(c.keys)}</kbd>` : ""}
      </div>`,
        )
        .join("")
    : `<div class="command-none">Nothing matches.</div>`;
  if (shown.length) input.setAttribute("aria-activedescendant", `command-${active}`);
  else input.removeAttribute("aria-activedescendant");
  list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
}

function toggleMenu() {
  if (dialog.open) return dialog.close();
  input.value = "";
  active = 0;
  dialog.showModal();
  draw();
  input.focus();
}

function run(command: Command | undefined) {
  if (!command) return;
  // Closed first: the page behind an open dialog is inert, and closing hands focus back.
  dialog.close();
  command.run();
}

input.addEventListener("input", () => {
  active = 0;
  draw();
});

input.addEventListener("keydown", (e) => {
  // An input method's own keys, such as Enter to accept a word. Safari sends that Enter after composing ends, as 229.
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (shown.length === 0) return;
    active = (active + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
    draw();
  } else if (e.key === "Enter") {
    e.preventDefault();
    run(shown[active]);
  } else if (e.key === "Tab") {
    e.preventDefault(); // the box is the menu's only control
  }
});

// Focus stays in the box, or a click between the rows would leave the arrows and Enter dead.
dialog.addEventListener("mousedown", (e) => {
  if (e.target !== input) e.preventDefault();
});

dialog.addEventListener("click", (e) => {
  // The dialog has no padding, so a click on the element itself is on its backdrop.
  if (e.target === dialog) return dialog.close();
  const row = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-index]") : null;
  if (row) run(shown[Number(row.dataset.index)]);
});

/** On macOS, Ctrl+K in a text box deletes to the end of the line. Elsewhere it's free, and Ctrl+K is this menu's only key. */
const deletesLine = (e: KeyboardEvent) => !e.metaKey && isTyping(e.target) && /Mac|iPhone|iPad/.test(navigator.platform);

document.addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
  if (deletesLine(e) || (!dialog.open && document.querySelector("dialog[open]"))) return;
  e.preventDefault();
  toggleMenu();
});
