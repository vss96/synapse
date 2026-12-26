import { describe, expect, it } from "bun:test";
import {
  answerStatus,
  canSend,
  doneSending,
  draftOf,
  forgetDelivered,
  loseQuestions,
  replyKey,
  resetQuestions,
  sawDelivery,
  setDraft,
  setQuestions,
  startSending,
} from "../viewer/answer.js";

let count = 0;
/** A task an agent is waiting on, with an answer typed. */
function waiting() {
  const mindmap = `mm_a${count++}`;
  setQuestions(mindmap, { step: { id: "q_1", text: "Which key?", state: "open" } });
  setDraft(mindmap, "step", "Use staging");
  const status = () => answerStatus(mindmap, "step");
  const tell = (state: "open" | "sent" | "delivered" | "missed", id = "q_1", previous?: string) =>
    setQuestions(mindmap, { step: { id, text: "Which key?", state, previous } });
  return { mindmap, status, tell };
}

describe("the answer box", () => {
  it("can send only while an agent is waiting, and only something", () => {
    expect(answerStatus("mm_nobody", "step")).toBe("idle");
    expect(canSend("open", " \n ")).toBe(false);
    expect(canSend("open", "no")).toBe(true);
    for (const status of ["idle", "sent", "sending", "delivered", "missed", "taken", "unknown"] as const) expect(canSend(status, "no")).toBe(false);
  });

  it("sends once, and says delivered only when the server does", () => {
    const { mindmap, status, tell } = waiting();
    expect(startSending(mindmap, "step")).toEqual({ questionId: "q_1", answer: "Use staging" });
    expect(startSending(mindmap, "step")).toBeNull();
    expect(status()).toBe("sending");
    tell("sent");
    doneSending(mindmap, "step");
    expect(status()).toBe("sent");
    tell("delivered");
    expect(status()).toBe("delivered");
  });

  it("says an answer didn't arrive, keeps the text, and can send it to a new question", () => {
    const { mindmap, status, tell } = waiting();
    startSending(mindmap, "step");
    doneSending(mindmap, "step");
    tell("missed");
    expect(status()).toBe("missed");
    expect(draftOf(mindmap, "step")).toBe("Use staging");
    // The agent asked the same question again after all, and collected it.
    tell("sent");
    expect(status()).toBe("sent");
    tell("missed");
    tell("open", "q_2");
    expect(status()).toBe("resend");
    expect(startSending(mindmap, "step")?.questionId).toBe("q_2");
  });

  it("counts a question that vanished uncollected as missed", () => {
    const { mindmap, status } = waiting();
    startSending(mindmap, "step");
    doneSending(mindmap, "step");
    setQuestions(mindmap, {});
    expect(status()).toBe("missed");
  });

  it("claims nothing while the server is out of reach", () => {
    const { mindmap, status, tell } = waiting();
    startSending(mindmap, "step");
    doneSending(mindmap, "step");
    loseQuestions();
    expect(status()).toBe("unknown");
    resetQuestions();
    expect(status()).toBe("sent");
    tell("delivered");
    loseQuestions();
    expect(status()).toBe("delivered");
  });

  it("doesn't call a refused send sent", () => {
    const { mindmap, status, tell } = waiting();
    startSending(mindmap, "step");
    tell("sent");
    doneSending(mindmap, "step", "Not sent: already answered.");
    expect(status()).toBe("taken");
  });

  it("starts empty on the next question once an answer was delivered", () => {
    const { mindmap, status, tell } = waiting();
    startSending(mindmap, "step");
    doneSending(mindmap, "step");
    tell("open", "q_2", "q_1");
    expect(status()).toBe("open");
    expect(draftOf(mindmap, "step")).toBe("");
  });

  it("forgets a delivery you've seen once you're elsewhere", () => {
    const { mindmap, tell } = waiting();
    startSending(mindmap, "step");
    doneSending(mindmap, "step");
    tell("delivered");
    forgetDelivered("elsewhere");
    expect(draftOf(mindmap, "step")).toBe("Use staging");
    sawDelivery(mindmap, "step");
    forgetDelivered(replyKey(mindmap, "step"));
    expect(draftOf(mindmap, "step")).toBe("Use staging");
    forgetDelivered("elsewhere");
    expect(draftOf(mindmap, "step")).toBe("");
  });
});
