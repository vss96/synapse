/** Sending an answer to a waiting agent, from the Inspector or the overview board. */

import { doneSending, startSending } from "./answer.js";
import { errorMessage, serverJson } from "./dom.js";
import { render } from "./state.js";

/** The same as MAX_ANSWER_LENGTH in src/model/schema.ts, which the viewer can't import without bundling zod. */
export const MAX_ANSWER = 10_000;

/** Sends what's typed for a task. Does nothing if it can't be sent, or is on its way already. */
export async function postAnswer(mindmapId: string, nodeId: string): Promise<void> {
  const sending = startSending(mindmapId, nodeId);
  if (!sending) return;
  // The whole page: by the time the server answers, you may have gone from the board to the Inspector, or back.
  render();
  let problem: string | undefined;
  try {
    const res = await fetch("/api/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mindmapId, nodeId, ...sending }),
    });
    if (!res.ok) problem = `Not sent: ${serverJson<{ error?: string }>(await res.text()).error ?? `HTTP ${res.status}`}.`;
  } catch (err) {
    problem = `The viewer server didn't answer, so this may not have been sent: ${errorMessage(err)}`;
  }
  doneSending(mindmapId, nodeId, problem);
  render();
}
