import { describe, expect, it } from "bun:test";
import { MindmapId, type MindmapListItem } from "../src/model/schema.js";
import { ALL_SESSIONS, attentionChange, STALLED_AFTER_MS, filterOverview, isStalled, laneOf, needsYou, parseOverviewFilter, sessionsByLane, tabTitle } from "../viewer/agent-lanes.js";
import { IDLE_AFTER_MS } from "../viewer/session-filter.js";

const UPDATED = "2026-10-30T12:00:00.000Z";
const NOW = new Date(UPDATED).getTime() + 60_000;

function session(id: string, fields: Partial<MindmapListItem> = {}): MindmapListItem {
  const counts = { nodeCount: 1, completedTasks: 0, totalTasks: 2, blockedTasks: 0, fileCount: 0, loggedFileCount: 0, searchText: "" };
  return { id: MindmapId.parse(id), title: id, updatedAt: UPDATED, createdAt: UPDATED, ...counts, ...fields };
}

describe("overview lanes", () => {
  it("puts a blocked session in front of you, whatever else it is doing", () => {
    expect(laneOf(session("mm_a", { blockedTasks: 1, activeTask: "Other" }), NOW)).toBe("blocked");
    expect(laneOf(session("mm_a", { activeTask: "Doing" }), NOW)).toBe("working");
    expect(laneOf(session("mm_a", { completedTasks: 2 }), NOW)).toBe("done");
    expect(laneOf(session("mm_a"), NOW)).toBe("waiting");
  });

  it("counts an active task nobody has touched for a day as waiting, not working", () => {
    expect(laneOf(session("mm_a", { activeTask: "Doing" }), NOW + IDLE_AFTER_MS)).toBe("waiting");
  });

  it("notices a working agent that has gone quiet, but not a blocked, finished or abandoned one", () => {
    const at = Date.parse(UPDATED) + STALLED_AFTER_MS;
    expect(isStalled(session("mm_a", { activeTask: "Doing" }), at - 1)).toBe(false);
    expect(isStalled(session("mm_a", { activeTask: "Doing" }), at)).toBe(true);
    expect(isStalled(session("mm_a", { activeTask: "Doing", blockedTasks: 1 }), at)).toBe(false);
    expect(isStalled(session("mm_a", { completedTasks: 2 }), at)).toBe(false);
    expect(isStalled(session("mm_a", { activeTask: "Doing" }), Date.parse(UPDATED) + IDLE_AFTER_MS + 1)).toBe(false);
  });

  it("leaves archived sessions off the board and keeps each lane in the order given", () => {
    const lanes = sessionsByLane(
      [
        session("mm_new", { activeTask: "A" }),
        session("mm_old", { activeTask: "B" }),
        session("mm_archived", { activeTask: "C", archivedAt: UPDATED }),
      ],
      NOW,
    );
    expect(lanes.working.map((s): string => s.id)).toEqual(["mm_new", "mm_old"]);
    expect([...lanes.blocked, ...lanes.waiting, ...lanes.done]).toEqual([]);
  });
});

describe("attention changes", () => {
  it("speaks up when a session gets a newly blocked task, naming it", () => {
    expect(attentionChange(session("mm_a"), session("mm_a", { blockedTasks: 1, blockedTask: "Deploy" }))).toEqual({ kind: "blocked", task: "Deploy" });
    expect(attentionChange(session("mm_a", { blockedTasks: 1 }), session("mm_a", { blockedTasks: 2 }))).toEqual({ kind: "blocked" });
  });

  it("speaks up when the last task completes", () => {
    expect(attentionChange(session("mm_a", { completedTasks: 1 }), session("mm_a", { completedTasks: 2 }))).toEqual({ kind: "finished" });
  });

  it("stays quiet about new, archived, unchanged and recovering sessions", () => {
    expect(attentionChange(undefined, session("mm_a", { blockedTasks: 1 }))).toBeNull();
    expect(attentionChange(session("mm_a"), session("mm_a", { blockedTasks: 1, archivedAt: UPDATED }))).toBeNull();
    expect(attentionChange(session("mm_a", { blockedTasks: 1 }), session("mm_a", { blockedTasks: 1 }))).toBeNull();
    expect(attentionChange(session("mm_a", { blockedTasks: 1 }), session("mm_a"))).toBeNull();
    expect(attentionChange(session("mm_a", { completedTasks: 2 }), session("mm_a", { completedTasks: 2 }))).toBeNull();
  });
});

describe("tab title", () => {
  it("counts the sessions that need you, but not archived ones", () => {
    expect(tabTitle("Synapse", [session("mm_a")])).toBe("Synapse");
    const blocked = [session("mm_a", { blockedTasks: 2 }), session("mm_b", { blockedTasks: 1 }), session("mm_c", { blockedTasks: 1, archivedAt: UPDATED })];
    expect(tabTitle("Synapse", blocked)).toBe("(2 blocked) Synapse");
  });
});

describe("filtering the board", () => {
  const LATER = "2026-10-30T12:05:00.000Z";
  const looked = { at: UPDATED, nodes: {} };

  it("counts blocked sessions, and finished ones you haven't looked at since, as needing you", () => {
    expect(needsYou(session("mm_a", { blockedTasks: 1 }), looked)).toBe(true);
    expect(needsYou(session("mm_a", { completedTasks: 2 }), undefined)).toBe(true);
    expect(needsYou(session("mm_a", { completedTasks: 2, updatedAt: LATER }), looked)).toBe(true);
    expect(needsYou(session("mm_a", { completedTasks: 2 }), looked)).toBe(false);
    expect(needsYou(session("mm_a", { activeTask: "Doing" }), undefined)).toBe(false);
  });

  it("keeps one repository's sessions, or those outside any", () => {
    const items = [
      session("mm_app", { repoPath: "/code/app", workspacePath: "/code/app-wt" }),
      session("mm_lib", { workspacePath: "/code/lib" }),
      session("mm_none"),
    ];
    const ids = (repo: string | null) => filterOverview(items, { repo, needsMe: false }, () => undefined).map((s): string => s.id);
    expect(ids("/code/app")).toEqual(["mm_app"]);
    expect(ids("/code/lib")).toEqual(["mm_lib"]);
    expect(ids("")).toEqual(["mm_none"]);
    expect(ids(null)).toEqual(["mm_app", "mm_lib", "mm_none"]);
  });

  it("combines the repository with needing you", () => {
    const items = [session("mm_a", { repoPath: "/a", blockedTasks: 1 }), session("mm_b", { repoPath: "/a" }), session("mm_c", { repoPath: "/c", blockedTasks: 1 })];
    expect(filterOverview(items, { repo: "/a", needsMe: true }, () => looked).map((s): string => s.id)).toEqual(["mm_a"]);
  });

  it("reads a stored filter back, or shows everything", () => {
    expect(parseOverviewFilter({ repo: "/a", needsMe: true })).toEqual({ repo: "/a", needsMe: true });
    expect(parseOverviewFilter({ repo: 3, needsMe: "yes" })).toEqual(ALL_SESSIONS);
    expect(parseOverviewFilter(null)).toEqual(ALL_SESSIONS);
  });
});
