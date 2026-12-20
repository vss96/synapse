/**
 * Desktop notifications, for when the viewer's tab isn't in front: an agent got blocked or finished.
 * Off until someone turns them on with the bell, which is when the browser asks for permission.
 */

import { byId } from "./dom.js";
import { remember, remembered } from "./panels.js";
import { toast } from "./toast.js";

const KEY = "synapse.notify";
const bell = byId("notify-btn");

/** Undefined where the browser has no notifications (or the page isn't allowed to use them, as in some frames). */
const api = (): typeof Notification | undefined => (typeof window.Notification === "function" ? window.Notification : undefined);

let enabled = remembered(KEY) === "1" && api()?.permission === "granted";

function update() {
  bell.hidden = api() === undefined;
  bell.setAttribute("aria-pressed", String(enabled));
  bell.textContent = enabled ? "🔔" : "🔕";
  bell.title = enabled ? "Desktop notifications are on: click to turn them off" : "Notify me on the desktop when an agent is blocked or finishes";
}

function setEnabled(on: boolean) {
  enabled = on;
  remember(KEY, on);
  update();
}

async function toggle() {
  const notifications = api();
  if (!notifications) return;
  if (enabled) return setEnabled(false);
  const permission = notifications.permission === "default" ? await notifications.requestPermission() : notifications.permission;
  if (permission === "granted") {
    setEnabled(true);
    toast("You'll get a desktop notification when an agent is blocked or finishes while this tab is in the background");
  } else {
    toast("Notifications are blocked for this page. Allow them in your browser's site settings, then click the bell again.", { error: true });
  }
}

bell.addEventListener("click", () => void toggle());
update();

/**
 * Tell someone who isn't looking at the viewer. Nothing happens while the tab is in front, where a
 * message on the page says the same. `tag` replaces an earlier notification about the same session.
 */
export function notify(title: string, body: string, tag: string, open: () => void): boolean {
  const notifications = api();
  if (!enabled || !notifications || notifications.permission !== "granted" || document.visibilityState === "visible") return false;
  const n = new notifications(title, { body, tag });
  n.onclick = () => {
    window.focus();
    open();
    n.close();
  };
  return true;
}
