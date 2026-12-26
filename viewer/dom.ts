/** Small DOM and text helpers shared by the viewer's modules. */

/** The element with this id, checked to be a `type` (an HTMLElement unless given). */
export function byId(id: string): HTMLElement;
export function byId<T extends Element>(id: string, type: new () => T): T;
export function byId(id: string, type: new () => Element = HTMLElement): Element {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(el ? `#${id} is not a ${type.name}` : `Missing #${id}`);
  return el;
}

export function query(selector: string): HTMLElement {
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLElement)) throw new Error(el ? `${selector} is not an HTMLElement` : `Missing ${selector}`);
  return el;
}

/**
 * Parses JSON from the Synapse server (API responses and live events). Typed, not validated: the
 * server only sends mindmaps it checked with zod (src/model/schema.ts), and checking them again here
 * would bundle zod.
 */
export function serverJson<T>(json: string): T {
  return JSON.parse(json) as T;
}

/** Whether a key event's target is somewhere you type: there a key is text, not a shortcut. */
export function isTyping(target: EventTarget | null): boolean {
  return (target instanceof HTMLInputElement && target.type !== "checkbox") || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable);
}

/**
 * Whether a global shortcut should leave this key alone: you're typing, or a dialog is open. An open
 * modal dialog makes the page behind it inert, so its shortcuts must not act on it either.
 */
export function shortcutBlocked(e: KeyboardEvent): boolean {
  return isTyping(e.target) || document.querySelector("dialog[open]") !== null;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function truncate(str: string | undefined, max: number): string {
  if (!str) return "";
  return str.length > max ? str.slice(0, max - 1) + "…" : str;
}

export function escXml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Makes `nodes` the content of `el`, leaving in place each child marked `data-keep` that they have again
 * under the same key: only its attributes and content are brought up to date. A text box that never leaves
 * the page keeps its focus, caret, undo history and any composition of an input method. What's in a
 * textarea is the user's, so it's left as it is.
 */
function replaceKeeping(el: Element, nodes: readonly ChildNode[]): void {
  const old = new Map([...el.children].flatMap((child) => (child.hasAttribute("data-keep") ? [[child.getAttribute("data-keep"), child] as const] : [])));
  const next = nodes.map((node) => {
    if (!(node instanceof Element)) return node;
    const kept = old.get(node.getAttribute("data-keep"));
    if (!kept || kept.tagName !== node.tagName) return node;
    for (const { name } of [...kept.attributes]) if (!node.hasAttribute(name)) kept.removeAttribute(name);
    for (const { name, value } of [...node.attributes]) if (kept.getAttribute(name) !== value) kept.setAttribute(name, value);
    if (kept instanceof HTMLTextAreaElement && node instanceof HTMLTextAreaElement) {
      if (kept.value !== node.value) kept.value = node.value;
    } else {
      replaceKeeping(kept, [...node.childNodes]);
    }
    return kept;
  });
  for (const child of [...el.childNodes]) if (!next.includes(child)) child.remove();
  // The kept children come in the same order every time, so everything else goes in around them.
  let at = el.firstChild;
  for (const node of next) {
    if (node === at) at = at.nextSibling;
    else el.insertBefore(node, at);
  }
}

const hasCaret = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

/**
 * Set an element's content without losing the user's place: the element's scroll position, keyboard
 * focus (with the caret), for controls marked `data-focus` with a key that stays the same between renders,
 * and whole the elements marked `data-keep`.
 */
export function setHtml(el: Element, html: string): void {
  const active = document.activeElement;
  const key = active && el.contains(active) ? active.getAttribute("data-focus") : null;
  // A checkbox has no caret, and browsers throw on setting one.
  const caret = hasCaret(active) && active.selectionStart !== null ? [active.selectionStart, active.selectionEnd] : null;
  const { scrollTop } = el;
  if (el.querySelector(":scope > [data-keep]")) {
    const page = document.createElement("template");
    page.innerHTML = html;
    replaceKeeping(el, [...page.content.childNodes]);
  } else {
    el.innerHTML = html;
  }
  el.scrollTop = scrollTop;
  // A kept element never lost its focus, and moving its caret would break off a composition.
  if (key === null || document.activeElement === active && active?.isConnected) return;
  const next = el.querySelector(`[data-focus="${CSS.escape(key)}"]`);
  if (next instanceof HTMLElement || next instanceof SVGElement) next.focus({ preventScroll: true });
  if (hasCaret(next) && caret) next.setSelectionRange(caret[0] ?? null, caret[1] ?? null);
}
