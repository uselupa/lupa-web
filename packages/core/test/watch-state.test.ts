import { describe, expect, it } from "vitest";
import { agentNotes, movedTo, movedWords, state, watchToShow } from "../src";
import type { Probe } from "../src";

const probe = (over: Partial<Probe>): Probe => ({ id: "p1", app: "shop", class: "x.Y", kind: "line", line: 6, endLine: 0, hits: 5, status: "ACTIVE", expiresAt: "", createdBy: "ayla", agents: [{ status: "ACTIVE" }], ...over });

describe("a class opened without a watch", () => {
  const show = (list: Probe[], gone?: (id: string) => boolean) => watchToShow(list, "shop", "x.Y", "ayla", gone);
  it("shows the newest watch that captured something", () => {
    expect(show([probe({ id: "p1" }), probe({ id: "p2" }), probe({ id: "p3", hits: 0 })])).toBe("p2");
  });
  it("takes a running one before a finished one, and yours before others'", () => {
    expect(show([probe({ id: "p1" }), probe({ id: "p2", status: "EXPIRED" })])).toBe("p1");
    expect(show([probe({ id: "p1" }), probe({ id: "p2", createdBy: "murad" })])).toBe("p1");
    expect(show([probe({ id: "p1", status: "EXPIRED" }), probe({ id: "p2", createdBy: "murad" })])).toBe("p2");
  });
  it("shows nothing when there is nothing to show", () => {
    expect(show([])).toBeNull();
    expect(show([probe({ hits: 0 }), probe({ app: "other" }), probe({ class: "x.Z" })])).toBeNull();
    expect(show([probe({ id: "p1" }), probe({ id: "p2" })], (id) => id === "p2")).toBe("p1");
  });
});

describe("the words for a watch", () => {
  it("says that no copy of the application is connected", () => {
    expect(state(probe({ status: "WAITING_FOR_AGENTS" })).word).toBe("Not connected");
    expect(state(probe({ status: "WAITING_FOR_AGENTS", hits: 0, agents: [] })).word).toBe("Waiting");
  });
  it("says that the method is already running, until something is captured", () => {
    const note = "line 11 has no code; watching line 12; the method run is running now; the watch starts at its next call";
    const said = state(probe({ hits: 0, agents: [{ status: "ACTIVE", note }] }));
    expect(said.key).toBe("waiting");
    expect(said.text).toMatch(/^The method run is running now/);
    expect(state(probe({ hits: 1, agents: [{ status: "ACTIVE", note: "" }] })).key).toBe("capturing");
  });
  it("says which line is watched when the chosen one holds no code", () => {
    const moved = probe({ line: 17, agents: [{ status: "ACTIVE", note: "line 17 has no code; watching line 19" }] });
    expect(movedTo(moved)).toBe(19);
    expect(movedWords(moved)).toBe("Line 17 has no code, so line 19 is watched.");
    expect(state({ ...moved, hits: 0 }).text).toMatch(/^Ready\. Line 17 has no code, so line 19 is watched\./);
    expect(movedWords(probe({}))).toBe("");
  });
  it("keeps the reason of a watch that never worked after its time is over", () => {
    const over = (agent: { status: string; note?: string }) => state(probe({ hits: 0, status: "EXPIRED", agents: [agent] }));
    expect(over({ status: "FAILED", note: "class has no methods with code" })).toMatchObject({ key: "problem", done: true, text: "Could not be applied: class has no methods with code." });
    expect(over({ status: "LINE_NOT_FOUND" }).text).toMatch(/^There is no code on line 6/);
    expect(over({ status: "ACTIVE", note: "The condition 'q > 1' could not be read: there is no q" })).toMatchObject({ key: "problem", word: "Check the condition", done: true });
    expect(over({ status: "ACTIVE" }).text).toBe("Nothing ran through it.");
    expect(state(probe({ hits: 3, status: "EXPIRED", agents: [{ status: "ACTIVE" }, { status: "FAILED", note: "x" }] })).key).toBe("finished");
  });
  it("hands on what only the agent knows, and nothing that is said elsewhere", () => {
    const note = "line 6 has no code; watching line 7; class has no local variable names (compile with -g)";
    expect(agentNotes(probe({ agents: [{ status: "ACTIVE", note }, { status: "ACTIVE", note }] }))).toEqual(["Class has no local variable names (compile with -g)."]);
    expect(agentNotes(probe({ agents: [{ status: "PENDING", note: "class is not loaded yet; the probe applies when it loads" }] }))).toEqual([]);
  });
});
