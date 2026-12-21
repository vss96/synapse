import { describe, it } from "bun:test";
import assert from "node:assert/strict";
import { printablePath } from "../src/model/printable-path.js";

describe("printablePath", () => {
  it("leaves ordinary names as they are", () => {
    for (const p of ["src/a.ts", "my app/über naïve.ts", 'say "hi".ts', "C:\\work\\a.ts", "日本語/файл.md", "👩\u200d💻.txt", "dir/"]) {
      assert.equal(printablePath(p), p);
    }
  });

  it("escapes line breaks, other controls and bidi controls", () => {
    assert.equal(printablePath("a\nb\r\tc"), "a\\nb\\r\\tc");
    assert.equal(printablePath("\u0000\u001b\u001f\u007f\u0085\u009f"), "\\u0000\\u001b\\u001f\\u007f\\u0085\\u009f");
    assert.equal(printablePath("x\u2028y\u2029z"), "x\\u2028y\\u2029z");
    assert.equal(printablePath("\u061c\u200e\u200f\u202a\u202e\u2066\u2069"), "\\u061c\\u200e\\u200f\\u202a\\u202e\\u2066\\u2069");
  });
});
