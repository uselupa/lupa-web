import type { Probe, RawEvent } from "./types";
import { buildRuns } from "./model";

/**
 * One noun for one kind of watch, in the list and in the panel: a line watch counts captures, a block watch counts
 * runs (times the block was entered), an error watch counts errors. The server reports line hits only, so for a
 * block the number of runs comes from the events of the watch (see runsInEvents).
 */
export type Noun = "capture" | "run" | "error";

/** The most events the server reads for one watch. */
export const EVENT_LIMIT = 1000;

export const nounOf = (probe: Pick<Probe, "kind" | "line" | "endLine">): Noun =>
  probe.kind === "exception" ? "error" : probe.endLine > probe.line ? "run" : "capture";

/** 1,234 with a comma, always. */
export const thousands = (n: number): string => Math.round(n).toLocaleString("en-GB");

/** "1 run", "9 runs", "1,000 captures". */
export const countOf = (n: number, noun: Noun): string => thousands(n) + " " + noun + (n === 1 ? "" : "s");

/** How many times a block was entered, counted from the events the server holds for the watch. */
export function runsInEvents(probe: Probe, events: RawEvent[]): number {
  if (nounOf(probe) !== "run") return events.length;
  return buildRuns(probe, events).length;
}

interface Known { runs: number; hits: number; at: number }
const known = new Map<string, Known>();

/** Remembers how many runs a block watch had when it had this many line hits, so a list can say "9 runs" without reading events. */
export function rememberRuns(probeId: string, runs: number, hits: number): void {
  const before = known.get(probeId);
  known.set(probeId, { runs, hits, at: Date.now() });
  if (!before || before.runs !== runs) bump();
}

/** The runs of a block watch as last counted from its events, or null while nobody has counted them. */
export function knownRuns(probe: Pick<Probe, "id" | "hits">): number | null {
  const found = known.get(probe.id);
  if (!found) return null;
  // The count belongs to the hits it was made with; a few more hits since then are only more runs, never fewer.
  return found.runs;
}

export function forgetRuns(): void { known.clear(); gone.clear(); bump(); }

const gone = new Set<string>();
let version = 0;
const listeners = new Set<() => void>();
const bump = (): void => { version++; for (const fn of listeners) fn(); };

/** Changes whenever a run count or a "gone" fact is remembered, so a list can draw again. */
export const knownVersion = (): number => version;
export function onKnown(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

/**
 * The runs of a block as the Values panel counts them, or null where they are not known: not a block, no events, or the server
 * holds fewer events than the watch has line hits (it keeps a limited number for all watches together, and reads at most 1,000
 * for one), so the count would be smaller than the truth. `held` is the number of events the server returned for the watch.
 * Every screen uses this one rule.
 */
export function countedRuns(probe: Pick<Probe, "kind" | "line" | "endLine" | "hits">, runCount: number, held: number): number | null {
  return nounOf(probe) === "run" && runCount > 0 && held >= probe.hits ? runCount : null;
}

/** True when a block watch has line hits whose events the server does not hold, so only part of its runs can be shown. */
export const partialRuns = (probe: Pick<Probe, "kind" | "line" | "endLine" | "hits">, held: number): boolean =>
  nounOf(probe) === "run" && held > 0 && held < probe.hits;

/** The one muted sentence of the panel when only part of the runs can be shown. */
export const partialSentence = (held: number, hits: number): string =>
  "The server holds " + thousands(held) + " of the " + thousands(hits) + " line hits, so only part of the runs can be shown.";

/** Forgets a remembered run count, for a watch whose events turned out to be partial. */
export function dropRuns(probeId: string): void {
  if (known.delete(probeId)) bump();
}

/** Remembers that the server answered with no events for a watch that counts hits: the values are gone. */
export function rememberGone(probeId: string, isGone: boolean): void {
  if (isGone === gone.has(probeId)) return;
  if (isGone) gone.add(probeId); else gone.delete(probeId);
  bump();
}

/** True when this page visit saw that the server no longer holds the events of the watch. */
export const knownGone = (probeId: string): boolean => gone.has(probeId);

/**
 * The words of a list row: "492 captures", "9 runs", "3 errors". For a block whose runs are not counted yet
 * the line hits are named as what they are, so a line hit is never called a run. The server counts the runs of a
 * block while it holds all its captures, so a list says them before the watch was ever opened.
 */
export function countWords(probe: Probe, runs?: number | null): string {
  const noun = nounOf(probe);
  if (noun === "run") {
    const n = runs !== undefined ? runs : probe.runs ?? knownRuns(probe);
    return n === null || n === undefined ? thousands(probe.hits) + (probe.hits === 1 ? " line hit" : " line hits") : countOf(n, "run");
  }
  return countOf(probe.hits, noun);
}

/** "Run 9 of 9", "Capture 1,000 of 1,000", "Error 3 of 3". */
export const positionWords = (noun: Noun, index: number, count: number): string =>
  noun[0].toUpperCase() + noun.slice(1) + " " + thousands(index + 1) + " of " + thousands(count);

/**
 * The sentence when the server cut the list: it reads at most 1,000 events for a watch.
 * `happened` is the number of captures or errors that happened; for a block it is not known (the server counts line hits),
 * so the sentence gives the line hits instead.
 */
export function cutSentence(noun: Noun, listed: number, happened: number): string | null {
  // A block says "line hits", and partialSentence explains what is held, so no run sentence is made here.
  if (noun === "run") return null;
  if (happened <= listed) return null;
  return "Only the newest " + thousands(listed) + " " + noun + "s are listed. " + thousands(happened) + " " + noun + "s happened. The server reads at most 1,000 events for a watch.";
}
