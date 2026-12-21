import { describe, expect, it } from "bun:test";
import { NodeId, Timestamp, type ActivityEntry, type MindmapDocument } from "../src/model/schema.js";
import { LOG_LIMIT, OPEN_FOR_MS, QUIET_MS, coveredMs, duration, entryStatus, sessionTimeline } from "../viewer/timeline.js";
import { addChild, emptyDoc } from "./fixtures.js";

const T0 = Date.parse("2026-10-30T12:00:00.000Z");
const at = (minute: number) => Timestamp.parse(new Date(T0 + minute * 60_000).toISOString());
const ms = (minute: number) => T0 + minute * 60_000;

type Logged = [minute: number, message: string, nodeId?: string, status?: ActivityEntry["status"]];

/** A session created at minute 0 with tasks "a" and "b", and these entries (oldest first, as listed). */
function session(entries: Logged[], statuses: { a?: "planned" | "in_progress" | "completed" | "blocked"; b?: "planned" | "in_progress" | "completed" | "blocked" } = {}): MindmapDocument {
  const doc = emptyDoc("mm_t", "T");
  doc.createdAt = at(0);
  addChild(doc, { type: "task", label: "Task A", id: "a", status: statuses.a ?? "in_progress" });
  addChild(doc, { type: "task", label: "Task B", id: "b", status: statuses.b ?? "planned" });
  doc.activityLog = entries
    .map(([minute, message, nodeId, status]): ActivityEntry => ({ timestamp: at(minute), message, ...(nodeId ? { nodeId: NodeId.parse(nodeId) } : {}), ...(status ? { status } : {}) }))
    .reverse();
  doc.updatedAt = doc.activityLog[0]?.timestamp ?? at(0);
  return doc;
}

describe("entryStatus", () => {
  const entry = (message: string, extra: Partial<ActivityEntry> = {}): ActivityEntry => ({ timestamp: at(0), message, nodeId: NodeId.parse("a"), ...extra });

  it("reads the status an entry recorded", () => {
    expect(entryStatus(entry("Anything", { status: "blocked" }))).toBe("blocked");
  });

  it("recognizes status changes in logs written before entries recorded them", () => {
    expect(entryStatus(entry('Started task "Ship it"'))).toBe("in_progress");
    expect(entryStatus(entry('Task "Say "hi" twice" marked completed'))).toBe("completed");
    expect(entryStatus(entry('Updated node "Ship it" → blocked, moved under "Plan"'))).toBe("blocked");
  });

  it("matches only the whole message an update writes, so a label can't fake a status", () => {
    expect(entryStatus(entry('Updated node "Ship" → blocked"'))).toBeUndefined();
    expect(entryStatus(entry('Updated node "Say "hi"" → completed, removed 2 file touch(es)'))).toBe("completed");
    expect(entryStatus(entry('Started task "Ship it"'), false)).toBeUndefined();
    // A notes-only update to a task whose label reads like a status change and a move.
    const odd = 'Ship" → blocked, moved under "Plan';
    expect(entryStatus(entry(`Updated node "${odd}"`), true, odd)).toBeUndefined();
    expect(entryStatus(entry(`Updated node "${odd}" → completed`), true, odd)).toBe("completed");
  });

  it("finds no status in other entries", () => {
    expect(entryStatus(entry('Updated node "Ship it"'))).toBeUndefined();
    expect(entryStatus(entry('Task "Ship it" marked done'))).toBeUndefined();
    expect(entryStatus({ timestamp: at(0), message: 'Started task "No node"' })).toBeUndefined();
  });
});

describe("sessionTimeline", () => {
  it("runs from the start to now while the session is open, with every entry as a mark", () => {
    const t = sessionTimeline(session([[0, "Created"], [2, 'Started task "Task A"', "a", "in_progress"], [3, "[MODIFY] a.ts", "a"]]), ms(5));
    expect([t.start, t.end, t.open, t.truncated]).toEqual([ms(0), ms(5), true, false]);
    expect(t.marks.map((m) => m.kind)).toEqual(["other", "started", "other"]);
  });

  it("ends at the last activity once every task is completed, or the session went quiet for a day", () => {
    const done = session([[0, "Created"], [4, 'Task "Task A" marked completed', "a", "completed"], [6, 'Task "Task B" marked completed', "b", "completed"]], { a: "completed", b: "completed" });
    expect(sessionTimeline(done, ms(60)).end).toBe(ms(6));
    const abandoned = session([[0, "Created"], [4, "[MODIFY] a.ts", "a"]]);
    expect(sessionTimeline(abandoned, ms(4) + OPEN_FOR_MS).open).toBe(false);
  });

  it("measures a blocked stretch until the task's next status change, or until now", () => {
    const t = sessionTimeline(
      session([
        [0, "Created"],
        [10, "blocked a", "a", "blocked"],
        [12, "blocked b", "b", "blocked"],
        [30, "a resumed", "a", "in_progress"],
      ]),
      ms(40),
    );
    expect(t.blocked).toEqual([
      { from: ms(10), to: ms(30), nodeId: "a", label: "Task A" },
      { from: ms(12), to: ms(40), nodeId: "b", label: "Task B" },
    ]);
  });

  it("points out gaps with no activity, including the one running now", () => {
    const minutes = QUIET_MS / 60_000;
    const t = sessionTimeline(session([[0, "Created"], [1, "x"], [1 + minutes, "y"], [2 + minutes, "z"]]), ms(3 + 2 * minutes));
    expect(t.quiet).toEqual([
      { from: ms(1), to: ms(1 + minutes) },
      { from: ms(2 + minutes), to: ms(3 + 2 * minutes) },
    ]);
  });

  it("starts at the oldest entry kept once the log is full", () => {
    const entries: Logged[] = Array.from({ length: LOG_LIMIT }, (_, i) => [100 + i, `entry ${i}`]);
    const t = sessionTimeline(session(entries), ms(300));
    expect([t.start, t.truncated]).toEqual([ms(100), true]);
  });

  it("reads messages as status changes only in entries older than the first that records its status", () => {
    const t = sessionTimeline(
      session([
        [0, 'Updated node "Task A" → blocked', "a"],
        [5, 'Task "Task A" marked in_progress', "a", "in_progress"],
        [6, 'Updated node "Task B" → blocked', "b"], // a notes update on a task whose label ends that way
      ]),
      ms(10),
    );
    expect(t.blocked).toEqual([{ from: ms(0), to: ms(5), nodeId: "a", label: "Task A" }]);
  });

  it("never runs backwards when the clock steps back between writes", () => {
    const t = sessionTimeline(session([[0, "Created"], [10, "blocked a", "a", "blocked"], [8, "a resumed", "a", "in_progress"]]), ms(20));
    expect(t.blocked).toEqual([{ from: ms(10), to: ms(10), nodeId: "a", label: "Task A" }]);
    expect(t.marks.map((m) => m.at)).toEqual([ms(0), ms(10), ms(10)]);
  });

  it("ends a task's blocked time at the removal that took it, when there were several", () => {
    const removal = (minute: number, ids: string[]): ActivityEntry => ({ timestamp: at(minute), message: 'Removed node "x" (1 node(s))', removedIds: ids.map((id) => NodeId.parse(id)) });
    const doc = session([[0, "Created"], [2, "blocked b", "b", "blocked"]]);
    doc.activityLog.unshift(removal(9, ["b"]), removal(5, ["gone_earlier"]));
    Reflect.deleteProperty(doc.nodes, "b");
    expect(sessionTimeline(doc, ms(30)).blocked).toEqual([{ from: ms(2), to: ms(9), nodeId: "b" }]);
  });

  it("ends a task's blocked time when it's removed, in a log written before removals listed their nodes", () => {
    const doc = session([[0, "Created"], [2, "blocked b", "b", "blocked"], [5, 'Removed node "Task B" (1 node(s))']]);
    Reflect.deleteProperty(doc.nodes, "b");
    expect(sessionTimeline(doc, ms(30)).blocked).toEqual([{ from: ms(2), to: ms(5), nodeId: "b" }]);
  });

  it("in a full log, keeps a task blocked from the start when the entry that blocked it is gone, and shows no quiet", () => {
    const entries: Logged[] = Array.from({ length: LOG_LIMIT }, (_, i) => [100 + i * 20, `entry ${i}`]);
    const t = sessionTimeline(session(entries, { a: "blocked" }), ms(100 + LOG_LIMIT * 20));
    expect(t.blocked).toEqual([{ from: ms(100), to: t.end, nodeId: "a", label: "Task A" }]);
    expect(t.quiet).toEqual([]);
  });

  it("copes with an empty log", () => {
    const t = sessionTimeline(session([]), ms(1));
    expect([t.marks, t.blocked, t.quiet]).toEqual([[], [], []]);
  });
});

describe("duration", () => {
  it("says how long, the way a person would", () => {
    expect([duration(45_000), duration(12 * 60_000), duration(3 * 3600_000 + 5 * 60_000), duration(2 * 3600_000)]).toEqual(["45s", "12m", "3h 5m", "2h"]);
    expect([duration(50 * 3600_000), duration(48 * 3600_000)]).toEqual(["2d 2h", "2d"]);
  });

  it("never says 60s", () => {
    expect([duration(59_400), duration(59_600), duration(60_000)]).toEqual(["59s", "1m", "1m"]);
  });
});

describe("coveredMs", () => {
  it("counts time that two blocked tasks share once", () => {
    // a blocked 10–30, b blocked 20–40 and 25–35 (nested), then a gap, then 50–60.
    const spans = [
      { from: ms(10), to: ms(30) },
      { from: ms(25), to: ms(35) },
      { from: ms(20), to: ms(40) },
      { from: ms(50), to: ms(60) },
    ];
    expect(coveredMs(spans)).toBe(40 * 60_000);
    expect(coveredMs([])).toBe(0);
  });

  it("adds up a blocked total that overlaps in the session timeline", () => {
    const doc = session(
      [
        [10, "Task a blocked", "a", "blocked"],
        [20, "Task b blocked", "b", "blocked"],
        [30, "Task a resumed", "a", "in_progress"],
        [40, "Task b resumed", "b", "in_progress"],
      ],
      { a: "in_progress", b: "in_progress" },
    );
    const t = sessionTimeline(doc, ms(41));
    expect(t.blocked.length).toBe(2);
    expect(coveredMs(t.blocked)).toBe(30 * 60_000);
  });
});
