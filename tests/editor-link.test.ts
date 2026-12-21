import { describe, expect, it } from "bun:test";
import { EDITORS, absolutePath, editorUrl, firstLine, isEditor } from "../viewer/editor-link.js";

describe("absolutePath", () => {
  it("keeps an absolute path", () => {
    expect(absolutePath("/code/app/a.ts", "/elsewhere")).toBe("/code/app/a.ts");
  });

  it("joins a relative path to the workspace", () => {
    expect(absolutePath("src/a.ts", "/code/app")).toBe("/code/app/src/a.ts");
    expect(absolutePath("./src/a.ts", "/code/app/")).toBe("/code/app/src/a.ts");
  });

  it("uses forward slashes for Windows paths", () => {
    expect(absolutePath("src\\a.ts", "C:\\code\\app")).toBe("C:/code/app/src/a.ts");
    expect(absolutePath("D:\\other\\b.ts", "C:\\code\\app")).toBe("D:/other/b.ts");
  });

  it("can't place a relative path without a workspace", () => {
    expect(absolutePath("src/a.ts", undefined)).toBeUndefined();
  });
});

describe("firstLine", () => {
  it("reads the first line of a range", () => {
    expect(firstLine("42")).toBe(42);
    expect(firstLine("10-20")).toBe(10);
    expect(firstLine("L10–L20")).toBe(10);
  });

  it("has no line when none is logged", () => {
    expect(firstLine(undefined)).toBeUndefined();
    expect(firstLine("")).toBeUndefined();
    expect(firstLine("0")).toBeUndefined();
  });
});

describe("editorUrl", () => {
  it("opens the file at its line", () => {
    expect(editorUrl("vscode", "src/a.ts", "/code/app", "12-14")).toBe("vscode://file/code/app/src/a.ts:12");
    expect(editorUrl("cursor", "/code/app/a.ts", undefined)).toBe("cursor://file/code/app/a.ts");
  });

  it("uses each editor's own scheme", () => {
    for (const editor of EDITORS) expect(editorUrl(editor, "/a.ts", undefined)).toBe(`${editor}://file/a.ts`);
  });

  it("escapes characters a URL can't carry", () => {
    expect(editorUrl("vscode", "my dir/#1.ts", "/code")).toBe("vscode://file/code/my%20dir/%231.ts");
  });

  it("gives a Windows path a leading slash", () => {
    expect(editorUrl("vscode", "a.ts", "C:\\code", "3")).toBe("vscode://file/C:/code/a.ts:3");
  });

  it("has no link without a place for the file", () => {
    expect(editorUrl("vscode", "a.ts", undefined)).toBeUndefined();
  });
});

describe("isEditor", () => {
  it("accepts only known editors", () => {
    expect(isEditor("zed")).toBe(true);
    expect(isEditor("notepad")).toBe(false);
    expect(isEditor(null)).toBe(false);
  });
});
