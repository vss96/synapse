/** How a session's Now / Next and activity entries look, in the Inspector and in the overview's peek. */

import type { ActivityEntry, MindmapNode, TaskNode } from "../src/model/schema.js";
import { fileLogText } from "./activity-text.js";
import { statusIconHtml, toneClass } from "./display.js";
import { escXml } from "./dom.js";
import type { NowNext } from "./now-next.js";

/** The Now / Next tasks in the order they're listed, each with what it's listed as. */
export function nowNextTasks({ blocked, working, next }: NowNext): { task: TaskNode; label: string }[] {
  return [
    ...blocked.map((task) => ({ task, label: "✖ Blocked" })),
    ...working.map((task) => ({ task, label: "◐ Now" })),
    ...(next ? [{ task: next, label: "○ Next" }] : []),
  ];
}

export function taskLineHtml(task: TaskNode, label: string): string {
  return `<span class="link-item-line"><span class="now-next-label">${escXml(label)}</span> ${escXml(task.label)}</span>`;
}

/** An entry's message: a file entry as in the Changes tab, a status change with its status's icon. */
export function activityMessageHtml(entry: ActivityEntry, node: MindmapNode | undefined): string {
  const file = fileLogText(entry, node?.label);
  if (file) {
    const on = file.on === undefined ? "" : `<div class="activity-on">on ${escXml(file.on)}</div>`;
    return `<div><span class="action-badge ${toneClass(file.action)}">${escXml(file.action)}</span> ${escXml(file.text)}</div>${on}`;
  }
  return `<div>${entry.status ? `${statusIconHtml(entry.status)} ` : ""}${escXml(entry.message)}</div>`;
}
