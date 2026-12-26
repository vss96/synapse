/**
 * Which sessions changed the same files, so two agents heading for a merge conflict can be seen. Compared
 * from the session list every time it changes, so one session's update corrects every other's warning.
 * Pure (the current time is a parameter), so it is unit-tested without a DOM.
 */

import { COMPARED_WITHIN_MS, checkoutOf, placeOf, worktreeRoots } from "../src/model/changed-paths.js";
import type { MindmapListItem } from "../src/model/schema.js";
import { repoKey } from "./agent-lanes.js";
import { isFinished } from "./session-filter.js";

/** Another session that changed some of the same files, named relative to the repository's root. */
export interface Overlap {
  other: MindmapListItem;
  files: string[];
}

/** Whether a session's changes are still in play: not archived, and changed in the last day. A finished one's may not be merged yet. */
const takesPart = (s: MindmapListItem, nowMs: number): boolean =>
  !s.archivedAt && nowMs - new Date(s.updatedAt).getTime() <= COMPARED_WITHIN_MS;

interface Change {
  session: MindmapListItem;
  /** The working tree it was made in. */
  root: string;
  logged: boolean;
}

/**
 * Each session's overlaps with the others in its repository, in the order `items` gives them; sessions
 * with none are left out.
 *
 * In one working tree the watcher and a git sync can't tell whose edit they found (the watcher gives it to
 * whichever session a tool changed last, a sync to whoever asked), so there a file counts only if both
 * agents logged it. In separate worktrees, what was auto-detected in one was changed there, and counts.
 *
 * A finished session's changes count only against another worktree's: whoever edits the file next in the
 * same tree starts from them, so there's nothing left to conflict.
 */
export function findOverlaps(items: readonly MindmapListItem[], nowMs: number): Map<string, Overlap[]> {
  /** Who changed each file, by repository and then path. */
  const changes = new Map<string, Change[]>();
  const sharedBy = new Map<string, Map<string, Set<string>>>();
  const compared = items.flatMap((session) => {
    const repo = repoKey(session);
    if (!repo || !session.workspacePath || !takesPart(session, nowMs)) return [];
    return [{ session, repo, checkout: checkoutOf(session.workspacePath, session.repoPath, session.checkout) }];
  });
  const roots = worktreeRoots(compared.map((c) => c.checkout));
  for (const { session, repo, checkout } of compared) {
    const add = (file: string, logged: boolean) => {
      const place = placeOf(file, checkout, roots);
      if (!place) return;
      const { root, path } = place;
      const key = `${repo}\0${path}`;
      const others = changes.get(key);
      const change = { session, root, logged };
      if (!others) {
        changes.set(key, [change]);
        return;
      }
      for (const earlier of others) {
        if (earlier.session.id === session.id) continue;
        if (earlier.root === root && (!(logged && earlier.logged) || isFinished(session) || isFinished(earlier.session))) continue;
        for (const [a, b] of [[session.id, earlier.session.id], [earlier.session.id, session.id]] as const) {
          const withOthers = sharedBy.get(a) ?? new Map<string, Set<string>>();
          sharedBy.set(a, withOthers);
          withOthers.set(b, (withOthers.get(b) ?? new Set()).add(path));
        }
      }
      others.push(change);
    };
    session.changedPaths?.forEach((file) => add(file, true));
    session.detectedPaths?.forEach((file) => add(file, false));
  }

  const overlaps = new Map<string, Overlap[]>();
  for (const [id, withOthers] of sharedBy) {
    overlaps.set(
      id,
      items.flatMap((other) => {
        const files = withOthers.get(other.id);
        return files ? [{ other, files: [...files].sort() }] : [];
      }),
    );
  }
  return overlaps;
}

/** The most file names a tooltip lists for one session. */
const MAX_NAMED = 10;

/** What a card or row says about a session's overlaps, and the file names behind it for a tooltip. */
export function overlapText(overlaps: readonly Overlap[]): { text: string; detail: string } | undefined {
  const [first, ...rest] = overlaps;
  if (!first) return undefined;
  const count = new Set(overlaps.flatMap((o) => o.files)).size;
  const more = rest.length ? ` and ${rest.length} other session${rest.length === 1 ? "" : "s"}` : "";
  const detail = overlaps.map(({ other, files }) => {
    const unnamed = files.length - MAX_NAMED;
    return `Also changed in “${other.title}”:\n${files.slice(0, MAX_NAMED).join("\n")}${unnamed > 0 ? `\n…and ${unnamed} more` : ""}`;
  });
  return { text: `${count} file${count === 1 ? "" : "s"} also changed in “${first.other.title}”${more}`, detail: detail.join("\n\n") };
}
