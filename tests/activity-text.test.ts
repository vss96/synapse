import { describe, expect, it } from "bun:test";
import { now, type ActivityEntry } from "../src/model/schema.js";
import { fileLogText } from "../viewer/activity-text.js";

const logged = (message: string, file: string | undefined = "a.ts"): ActivityEntry => ({ timestamp: now(), message, ...(file ? { file } : {}) });

describe("viewer activity text", () => {
  it("takes a file entry apart", () => {
    expect(fileLogText(logged('[MODIFY] a.ts:1-9 (2 add) — why (on "Card")'), "Card")).toEqual({ action: "modify", text: "a.ts:1-9 (2 add) — why", on: "Card" });
  });

  it("keeps the ending when it names a label the card no longer has", () => {
    expect(fileLogText(logged('[CREATE] a.ts (on "Old")'), "New")).toEqual({ action: "create", text: 'a.ts (on "Old")' });
    expect(fileLogText(logged('[CREATE] a.ts (on "Gone")'))).toEqual({ action: "create", text: 'a.ts (on "Gone")' });
  });

  it("isn't fooled by labels and summaries that look like an ending", () => {
    const label = 'Ship (on "main")';
    expect(fileLogText(logged(`[MODIFY] a.ts — x (on "y")\nz (on "${label}")`), label)).toEqual({ action: "modify", text: 'a.ts — x (on "y")\nz', on: label });
  });

  it("leaves every other entry alone", () => {
    expect(fileLogText(logged("File modify: a.ts"))).toBeNull();
    expect(fileLogText(logged("[EXPLODE] a.ts"))).toBeNull();
    expect(fileLogText({ timestamp: now(), message: '[MODIFY] looks like one' })).toBeNull();
  });
});
