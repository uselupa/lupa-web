import type { RawEvent, Run } from "@lupa/core";
import { api, type Method, type Outline } from "./lupa";

/** One answer per class and application for the whole page visit, so the rail, the search list and the class view do not each ask again. */
const answers = new Map<string, Method[] | null>();
const asking = new Map<string, Promise<Method[] | null>>();
const key = (app: string, className: string) => app + "\n" + className;

/** The methods already known for a class, or undefined when nobody has asked yet. */
export function knownMethods(app: string, className: string): Method[] | null | undefined {
  return answers.get(key(app, className));
}

/** A class view that already holds the outline hands it over so nobody asks twice. */
export function giveMethods(app: string, className: string, methods: Method[] | undefined): void {
  if (methods) answers.set(key(app, className), methods);
}

/** Asks the application to describe a class. The application answers "pending" for a moment first; null means it never answered. */
export function describeClass(app: string, className: string): Promise<Method[] | null> {
  const k = key(app, className);
  const have = answers.get(k);
  if (have !== undefined) return Promise.resolve(have);
  const running = asking.get(k);
  if (running) return running;
  const query = "app=" + encodeURIComponent(app) + "&class=" + encodeURIComponent(className);
  const job = (async () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        const outline = await api.get<Outline>("/describe?" + query);
        if (outline && !outline.pending) { const list = outline.methods ?? null; if (list) answers.set(k, list); return list; }
      } catch { return null; }
      await new Promise((wait) => setTimeout(wait, 800));
    }
    return null;
  })().finally(() => { asking.delete(k); });
  asking.set(k, job);
  return job;
}

const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const spelled = (count: number): string => (count >= 0 && count < NUMBERS.length ? NUMBERS[count] : String(count));

/** The method that holds a line, if the outline is known. */
export function methodAt(methods: Method[] | null | undefined, line: number): Method | null {
  if (!methods) return null;
  let best: Method | null = null;
  for (const m of methods) if (line >= m.line && line <= Math.max(m.end, m.line) && (!best || m.line >= best.line)) best = m;
  return best;
}

export const bare = (name: string): string => name.split(".").pop() ?? name;

/** "4 s ago", "3 min ago" for a time in the past. */
export function ago(iso: string | number, now: number = Date.now(), long = false): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (isNaN(seconds)) return "";
  if (seconds < 90) return seconds + (long ? (seconds === 1 ? " second ago" : " seconds ago") : " s ago");
  if (seconds < 5400) { const m = Math.round(seconds / 60); return m + (long ? " minutes ago" : " min ago"); }
  const h = Math.round(seconds / 3600);
  return h + (long ? (h === 1 ? " hour ago" : " hours ago") : " h ago");
}

/** "8 min" or "40 s" until a watch stops by itself; empty when it already did. */
export function stopsIn(expiresAt: string, now: number = Date.now(), long = false): string {
  const seconds = Math.round((new Date(expiresAt).getTime() - now) / 1000);
  if (seconds <= 0 || isNaN(seconds)) return "";
  if (seconds >= 90) { const m = Math.round(seconds / 60); return m + (long ? (m === 1 ? " minute" : " minutes") : " min"); }
  return seconds + (long ? (seconds === 1 ? " second" : " seconds") : " s");
}

/** "10 minutes", "40 seconds": how long a watch was set to run. */
export function span(seconds: number): string {
  if (seconds >= 90) { const m = Math.round(seconds / 60); return m + (m === 1 ? " minute" : " minutes"); }
  return seconds + (seconds === 1 ? " second" : " seconds");
}

/** A line of source that hands over a lambda ("x -> ...", "(a, b) -> ..."). */
export const LAMBDA_LINE = /(\([^()]*\)|\b[A-Za-z_]\w*)\s*->/;

export interface ValueRow { name: string; value: string; line: number; inside: boolean }

/**
 * Values by line, read off the frames of one block run: every variable, and each time its value was different from the line before.
 * A report is made before its line runs, so "before line 47" is what the variable held when line 47 was about to run. A report made
 * inside a lambda says "line N" instead. Nothing here is guessed: each row is a value that was captured.
 */
export function valuesByLine(run: Run): ValueRow[] {
  const rows: ValueRow[] = [];
  const held = new Map<string, string>();
  for (const frame of run.frames) {
    for (const [name, value] of frame.vals) {
      if (name === "this" || held.get(name) === value) continue;
      held.set(name, value);
      rows.push({ name, value, line: frame.line, inside: Boolean(frame.lambda) });
    }
  }
  return rows;
}

/** How many events each line of every block run reported, counted from the events themselves (the run list folds repeated lambda calls into one). */
export function lineCounts(runs: Run[], events: RawEvent[]): Map<string, Map<number, number>> {
  const out = new Map<string, Map<number, number>>();
  const parsed = events.map((e) => ({ e, at: new Date(e.time).getTime(), line: parseInt(String(e.location).split(":").pop() ?? "", 10) || 0, lambda: e.location.includes(".lambda:") }));
  for (const run of runs) {
    if (run.kind !== "blk" || !run.path) continue;
    const from = new Date(run.id.split("|")[0]).getTime(), to = new Date(run.time).getTime();
    const counts = new Map<number, number>();
    for (const p of parsed) {
      if (p.e.agent !== run.agent || !p.lambda || p.at < from || p.at > to) continue;
      counts.set(p.line, (counts.get(p.line) ?? 0) + 1);
    }
    out.set(run.id, counts);
  }
  return out;
}

export interface LambdaTimes { ran: { line: number; times: number }[]; never: number[] }

/** What the lambdas of a block did in one run: the lines that ran inside a lambda and how often, and the lines that hand over a lambda that nobody called. */
export function lambdaTimes(run: Run, counts: Map<number, number> | undefined, textOf: (n: number) => string | undefined, from: number, to: number): LambdaTimes {
  const ran = [...(counts ?? new Map<number, number>())].map(([line, times]) => ({ line, times })).sort((a, b) => a.line - b.line);
  const never: number[] = [];
  const path = run.path ?? [];
  for (let n = from; n <= to; n++) {
    const text = textOf(n);
    if (text === undefined || !path.includes(n) || !LAMBDA_LINE.test(text) || /^\s*(case|default)\b/.test(text)) continue;
    const at = run.frames.findIndex((f) => f.line === n && !f.lambda);
    const after = run.frames[at + 1];
    if (!(at >= 0 && (run.frames[at].lambdaCalled || (after && after.lambda)))) never.push(n);
  }
  return { ran, never };
}

/** "37", "37 and 38", "37, 38 and 40". */
export const lineList = (lines: number[]): string => lines.join(", ").replace(/, (\d+)$/, " and $1");

/** An object's identity hash ("Node@3f2a") is different in every run and says nothing about the value, so two values that differ only there are the same value. */
export const canon = (value: string | null | undefined): string => String(value ?? "").replace(/@[0-9a-f]{4,8}\b/g, "@");
