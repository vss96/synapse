/**
 * Links that open a file the agent touched in a code editor, at the line it logged. Pure, so it is
 * unit-tested without a DOM.
 */

export const EDITORS = ["vscode", "cursor", "windsurf", "zed"] as const;
export type Editor = (typeof EDITORS)[number];

export const EDITOR_NAMES: Record<Editor, string> = {
  vscode: "VS Code",
  cursor: "Cursor",
  windsurf: "Windsurf",
  zed: "Zed",
};

export const isEditor = (value: unknown): value is Editor => EDITORS.some((e) => e === value);

const isAbsolute = (p: string) => p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p);

/**
 * The file's absolute path, with forward slashes: as logged if it's absolute, else under the workspace.
 * Undefined when it's relative and there's no workspace to resolve it against.
 */
export function absolutePath(filePath: string, workspacePath: string | undefined): string | undefined {
  const file = filePath.replace(/\\/g, "/");
  if (isAbsolute(file)) return file;
  if (!workspacePath) return undefined;
  const base = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "");
  return `${base}/${file.replace(/^\.\//, "")}`;
}

/** The first line of a logged range such as "42", "10-20" or "L10–L20"; undefined if there's none. */
export function firstLine(lines: string | undefined): number | undefined {
  const match = lines?.match(/\d+/);
  const line = match ? Number(match[0]) : NaN;
  return line > 0 ? line : undefined;
}

/** Each segment percent-encoded, the slashes and a drive letter's colon kept, so spaces and # in names survive the URL. */
const encodePath = (p: string) => p.split("/").map((part) => (/^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part))).join("/");

/** A URL that opens the file in `editor`, at its first logged line; undefined if the file can't be found. */
export function editorUrl(editor: Editor, filePath: string, workspacePath: string | undefined, lines?: string): string | undefined {
  const file = absolutePath(filePath, workspacePath);
  if (!file) return undefined;
  const line = firstLine(lines);
  // Windows paths ("C:/x") need a leading slash in a URL path.
  const urlPath = encodePath(file.startsWith("/") ? file : `/${file}`);
  // Each of these editors registers a URL scheme of its own name that takes file/<path>:<line>.
  return `${editor}://file${urlPath}${line ? `:${line}` : ""}`;
}
