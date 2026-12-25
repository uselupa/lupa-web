import { describe, expect, it } from "vitest";
import { cutSentence, countOf, countWords, countedRuns, dropRuns, forgetRuns, partialRuns, partialSentence, knownGone, knownRuns, nounOf, onKnown, positionWords, rememberGone, rememberRuns, runsInEvents, thousands } from "../src";
import type { Probe, RawEvent } from "../src";

const probe = (over: Partial<Probe>): Probe => ({ id: "p1", app: "a", class: "x.Y", kind: "line", line: 6, endLine: 0, hits: 0, status: "ACTIVE", expiresAt: "", agents: [], ...over });

/** One entry into the block 6 to 10: the lines 6, 7, 7, 7, 9, 10 report one after the other (a loop on line 7). */
function run(startMs: number, agent = "a1"): RawEvent[] {
  return [6, 7, 7, 7, 9, 10].map((line, i) => ({
    time: new Date(Date.UTC(2026, 11, 14, 19, 0, 0) + startMs + i).toISOString(), agent, host: "vm", location: "x.Y:" + line, text: "i=" + i
  }));
}

describe("count wording", () => {
  it("names one noun per kind of watch", () => {
    expect(nounOf(probe({}))).toBe("capture");
    expect(nounOf(probe({ endLine: 10 }))).toBe("run");
    expect(nounOf(probe({ kind: "exception", line: 0 }))).toBe("error");
  });
  it("writes thousands with a comma and one in the singular", () => {
    expect(thousands(1000)).toBe("1,000");
    expect(countOf(1, "run")).toBe("1 run");
    expect(countOf(492, "capture")).toBe("492 captures");
    expect(countWords(probe({ hits: 3, kind: "exception", line: 0 }))).toBe("3 errors");
    expect(countWords(probe({ hits: 492 }))).toBe("492 captures");
  });
  it("says Run 9 of 9, Capture 1,000 of 1,000, Error 3 of 3", () => {
    expect(positionWords("run", 8, 9)).toBe("Run 9 of 9");
    expect(positionWords("capture", 999, 1000)).toBe("Capture 1,000 of 1,000");
    expect(positionWords("error", 2, 3)).toBe("Error 3 of 3");
  });
});

describe("runs of a block", () => {
  it("counts the times the block was entered, not the line hits", () => {
    const events = [...run(0), ...run(2000), ...run(4000), ...run(6000), ...run(8000), ...run(10000), ...run(12000), ...run(14000), ...run(16000)];
    const p = probe({ endLine: 10, hits: events.length });
    expect(events.length).toBe(54);
    expect(runsInEvents(p, events)).toBe(9);
  });
  it("keeps two threads apart when their runs overlap", () => {
    const p = probe({ endLine: 10 });
    const events = [...run(0, "a1"), ...run(1, "a2")].sort((a, b) => a.time.localeCompare(b.time));
    // two agents give two runs, even in the same second
    expect(runsInEvents(p, [...run(0, "a1"), ...run(3000, "a2")])).toBe(2);
    expect(events.length).toBe(12);
  });
  it("a block list says line hits until its runs are counted, then the runs", () => {
    forgetRuns();
    const p = probe({ endLine: 10, hits: 54 });
    expect(knownRuns(p)).toBeNull();
    expect(countWords(p)).toBe("54 line hits");
    rememberRuns("p1", 9, 54);
    expect(countWords(p)).toBe("9 runs");
    expect(countWords(p, 1)).toBe("1 run");
  });
});

describe("one rule for runs on every screen", () => {
  it("counts runs only for a block whose events were all held", () => {
    const block = probe({ endLine: 10, hits: 250 });
    expect(countedRuns(block, 250, 250)).toBe(250);
    expect(countedRuns(block, 0, 0)).toBeNull();
    expect(countedRuns(probe({ hits: 5 }), 5, 5)).toBeNull();
  });
  it("a list takes the runs from the server, so it says them before the watch was opened", () => {
    expect(countWords(probe({ id: "p77", hits: 352, line: 10, endLine: 16, runs: 48 }))).toBe("48 runs");
    expect(countWords(probe({ id: "p77", hits: 352, line: 10, endLine: 16, runs: 48 }), null)).toBe("352 line hits");
    expect(countWords(probe({ id: "p78", hits: 352, line: 12, runs: 48 }))).toBe("352 captures");
  });

  it("says line hits when the server holds 259 of 917 line hits", () => {
    const block = probe({ endLine: 10, hits: 917 });
    expect(countedRuns(block, 22, 259)).toBeNull();
    expect(partialRuns(block, 259)).toBe(true);
    expect(partialSentence(259, 917)).toBe("The server holds 259 of the 917 line hits, so only part of the runs can be shown.");
    forgetRuns();
    expect(countWords(block, countedRuns(block, 22, 259))).toBe("917 line hits");
  });
  it("counts runs when every event is held, even for a big watch", () => {
    const block = probe({ endLine: 10, hits: 1000 });
    expect(countedRuns(block, 160, 1000)).toBe(160);
    expect(partialRuns(block, 1000)).toBe(false);
  });
  it("says line hits for a watch that stopped at 1,000 hits when the list was cut or partly dropped", () => {
    forgetRuns();
    const cut = probe({ endLine: 10, hits: 4000 });
    expect(countedRuns(cut, 160, 1000)).toBeNull();
    expect(partialSentence(1000, 4000)).toBe("The server holds 1,000 of the 4,000 line hits, so only part of the runs can be shown.");
    const stopped = probe({ endLine: 10, hits: 1000 });
    expect(countedRuns(stopped, 32, 259)).toBeNull();
    expect(countWords(stopped, countedRuns(stopped, 32, 259))).toBe("1,000 line hits");
    rememberRuns("p1", 32, 1000);
    dropRuns("p1");
    expect(knownRuns(stopped)).toBeNull();
  });
  it("remembers that the server no longer holds the events, and tells the lists", () => {
    forgetRuns();
    let drawn = 0;
    const off = onKnown(() => { drawn++; });
    expect(knownGone("p9")).toBe(false);
    rememberGone("p9", true);
    expect(knownGone("p9")).toBe(true);
    rememberGone("p9", true);
    rememberRuns("p9", 3, 30);
    off();
    expect(drawn).toBe(2);
    rememberGone("p9", false);
    expect(knownGone("p9")).toBe(false);
  });
});

describe("the sentence when the server cut the list", () => {
  it("gives the exact words for captures", () => {
    expect(cutSentence("capture", 1000, 4812)).toBe("Only the newest 1,000 captures are listed. 4,812 captures happened. The server reads at most 1,000 events for a watch.");
  });
  it("says nothing when nothing was cut", () => {
    expect(cutSentence("capture", 492, 492)).toBeNull();
    expect(cutSentence("error", 3, 3)).toBeNull();
  });
});
