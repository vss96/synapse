import { describe, expect, it } from "bun:test";
import { matchCommands } from "../viewer/command-match.js";

const labels = (query: string, ...commands: { label: string; detail?: string }[]) => matchCommands(commands, query).map((c) => c.label);

describe("command menu matching", () => {
  it("lists everything in order without a query", () => {
    expect(labels("  ", { label: "B" }, { label: "A" })).toEqual(["B", "A"]);
  });

  it("puts the label's start first, then a word's start, then inside a word, then the detail", () => {
    const all = [{ label: "Other", detail: "fit" }, { label: "Outfit" }, { label: "Best fit" }, { label: "Fit the map" }];
    expect(labels("fit", ...all)).toEqual(["Fit the map", "Best fit", "Outfit", "Other"]);
  });

  it("needs every word, in any order, across the label and the detail", () => {
    const all = [{ label: "Fix upload", detail: "web · done" }, { label: "Fix search", detail: "shop" }];
    expect(labels("WEB fix", ...all)).toEqual(["Fix upload"]);
    expect(labels("fix nothing", ...all)).toEqual([]);
  });
});
