import type { Frame, Probe, RawEvent, Run, Values } from "./types";

export const shortClass = (name: string): string => String(name).split(".").pop() ?? "";
export const plural = (count: number, word: string): string => count.toLocaleString("en-GB") + " " + word + (count === 1 ? "" : "s");

export function kind(probe: Probe): "err" | "blk" | "mth" {
  return probe.kind === "exception" ? "err" : probe.endLine > probe.line ? "blk" : "mth";
}

export function title(probe: Probe, short = false): string {
  const name = shortClass(probe.class);
  if (probe.kind === "exception") return short ? "Errors in this class" : "Errors in " + name;
  if (probe.endLine > probe.line) return (short ? "Lines " : name + ", lines ") + probe.line + "–" + probe.endLine;
  if (probe.label) return short ? "What comes into " + probe.label : name + "." + probe.label;
  return (short ? "Line " : name + ", line ") + probe.line;
}

/** The watch ended because the application came back with other code on its lines: its line numbers mean the code from before. */
export const codeChanged = (probe: Probe): boolean => probe.ended === "changed";

export interface WatchState { key: string; word: string; text: string; done?: boolean; say?: boolean }

/** The line that is really watched when the chosen one holds no code (a comment, a declaration), or null. */
export function movedTo(probe: Probe): number | null {
  for (const agent of probe.agents) {
    const found = /line (\d+) has no code; watching line (\d+)/.exec(agent.note || "");
    if (found) return Number(found[2]);
  }
  return null;
}

/** "Line 17 has no code, so line 19 is watched.", or "" when the chosen line itself is watched. */
export function movedWords(probe: Probe): string {
  const to = movedTo(probe);
  return to === null ? "" : "Line " + probe.line + " has no code, so line " + to + " is watched.";
}

/** What the agent says about a watch and no other sentence on the screen says, for example that the class was built without -g. */
export function agentNotes(probe: Probe): string[] {
  const said = /^(watching |line \d+ has no code|class is not loaded|module is not loaded|the (watch|probe) (applies|starts)|the method |The condition '|removed on the agent|this instance runs other code)/;
  const parts = probe.agents.filter((agent) => agent.status !== "FAILED" && agent.status !== "LINE_NOT_FOUND")
    .flatMap((agent) => (agent.note || "").split("; ")).map((part) => part.trim()).filter((part) => part && !said.test(part));
  return [...new Set(parts)].map((part) => part[0].toUpperCase() + part.slice(1) + (/[.!?]$/.test(part) ? "" : "."));
}

/** Why the watch never worked: the line has no code, the agent refused it, or its condition cannot be read. Null when none of these. */
function refusal(probe: Probe): WatchState | null {
  if (probe.agents.some((agent) => agent.status === "LINE_NOT_FOUND")) {
    return { key: "problem", word: "Problem", done: true, say: true, text: "There is no code on line " + probe.line + ". This file may differ from what is running." };
  }
  const failed = probe.agents.find((agent) => agent.status === "FAILED");
  if (failed) {
    return { key: "problem", word: "Problem", done: true, say: true, text: "Could not be applied: " + (failed.note || "the application refused the change") + "." };
  }
  return null;
}

export function state(probe: Probe): WatchState {
  const statuses = probe.agents.map((agent) => agent.status);
  const moved = movedWords(probe);
  const warned = probe.agents
    .map((agent) => agent.note || "")
    .map((note) => note.split("; ").find((part) => part.startsWith("The condition '")))
    .find(Boolean);
  if (codeChanged(probe)) {
    return { key: "finished", word: "Code changed", done: true, say: true, text: "The application now runs other code on these lines, so the watch has ended." };
  }
  if (probe.status === "EXPIRED") {
    // A watch that never worked did not "run out of time": the reason stays, also after its time is over.
    if (probe.hits === 0) {
      const refused = refusal(probe);
      if (refused) return refused;
      if (warned) return { key: "problem", word: "Check the condition", done: true, say: true, text: warned + "." };
    }
    return { key: "finished", word: "Finished", done: true, text: probe.hits === 0 ? "Nothing ran through it." : probe.ended === "limit" ? "It captured what it was asked to." : "Its time ran out." };
  }
  if (probe.agents.length === 0) {
    return { key: "waiting", word: "Waiting", say: true, text: "Sent to the application. This takes a few seconds. If it stays like this for more than 30 seconds, check that the application shows as running at the top." };
  }
  if (probe.status === "WAITING_FOR_AGENTS") {
    // It was in place before; the copies that had it are not connected any more.
    return { key: "waiting", word: "Not connected", say: true, text: "No copy of the application is connected right now, so nothing is captured. The watch goes on by itself when the application is back. Its time keeps running meanwhile." };
  }
  const refused = refusal(probe);
  if (refused) return refused;
  if (statuses.every((status) => status === "EXPIRED")) {
    return { key: "finished", word: "Finished", done: true, text: "It captured what it was asked to." };
  }
  if (warned && probe.hits === 0) return { key: "problem", word: "Check the condition", say: true, text: warned + "." };
  const running = probe.agents.flatMap((agent) => (agent.note || "").split("; ")).find((part) => part.startsWith("the method "));
  if (running && probe.hits === 0) {
    return { key: "waiting", word: "Waiting", say: true, text: running[0].toUpperCase() + running.slice(1) + ". The watch starts at its next call: one that has already started cannot be watched. If it never ends, watch a line in a method that it calls." };
  }
  if (probe.hits === 0 && statuses.includes("PENDING")) {
    return { key: "waiting", word: "Waiting", say: true, text: "Installed. The application has not run this class yet, so nothing can be shown. Use the application so this code runs, for example call the endpoint that reaches it. The values appear here by themselves." };
  }
  if (probe.hits === 0) {
    return { key: "ready", word: "Ready", text: moved ? "Ready. " + moved + " Nothing has run through it yet. Use the application so this code runs." : "Ready. Nothing has run through it yet. Use the application so this code runs." };
  }
  return { key: "capturing", word: "Capturing", text: moved || "Capturing." };
}

export function timeLeft(probe: Probe, now: number = Date.now()): string {
  const seconds = Math.round((new Date(probe.expiresAt).getTime() - now) / 1000);
  return seconds <= 0 ? "" : seconds >= 90 ? Math.round(seconds / 60) + " min left" : seconds + " s left";
}

export function counted(probe: Probe): string {
  return kind(probe) === "blk"
    ? probe.hits.toLocaleString("en-GB") + (probe.hits === 1 ? " line seen" : " lines seen, all runs together")
    : plural(probe.hits, "capture");
}

/** Opening a class that already has a watch shows that watch's values at once: yours first, newest first. */
export function newestWatch(probes: Probe[], app: string, className: string, me: string | null): string | null {
  const here = probes.filter((probe) => probe.app === app && probe.class === className);
  const pick = here.filter((probe) => me !== null && probe.createdBy === me).pop() ?? here.pop();
  return pick ? pick.id : null;
}

/**
 * The watch whose values a class shows by itself when it is opened without one: it has captured something, running before
 * finished, yours before others', newest first. Null when there is nothing to show. `gone` says that the server no longer
 * holds the values of a watch.
 */
export function watchToShow(probes: Probe[], app: string, className: string, me: string | null, gone: (id: string) => boolean = () => false): string | null {
  const rank = (probe: Probe) => (state(probe).done ? 0 : 2) + (me !== null && probe.createdBy === me ? 1 : 0);
  let best: Probe | null = null;
  for (const probe of probes) {
    if (probe.app !== app || probe.class !== className || probe.hits === 0 || gone(probe.id)) continue;
    if (best === null || rank(probe) >= rank(best)) best = probe;
  }
  return best ? best.id : null;
}

/** "name=value  name=value" -> Map. Values may contain spaces: split only before "word=". */
export function parseValues(text: string | undefined | null): Values {
  const map: Values = new Map();
  for (const part of String(text || "").split(/\s{2,}(?=[\w$.()[\]]+=)/)) {
    const cut = part.indexOf("=");
    if (part && cut > 0) map.set(part.slice(0, cut), part.slice(cut + 1));
  }
  return map;
}

const lineOf = (where: string): number => parseInt(String(where).split(":").pop() ?? "", 10) || 0;
const apart = (a: string, b: string): number => Math.abs(new Date(a).getTime() - new Date(b).getTime());

/**
 * Puts the captures of a watch together into runs, in the order the runs began. The agent says which captures belong
 * together (`run`), so calls that run at the same time stay apart. Captures without that number, from an older agent,
 * are put together by time and by the first line of the block, which is a guess.
 */
export function buildRuns(probe: Probe, events: RawEvent[]): Run[] {
  const list: Run[] = [];
  const numbered = new Map<string, Run>();
  let last = null as Run | null;
  // The first line of a block that reports: the lowest line of any event (lambda bodies are not a start).
  const startLine = probe.kind !== "exception" && probe.endLine > probe.line
    ? Math.min(...events.filter((e) => !e.location.includes(".lambda:")).map((e) => lineOf(e.location)).filter((n) => n > 0), Infinity)
    : 0;
  for (const event of events) {
    const id = event.time + "|" + event.agent + "|" + event.location + (event.run ? "|" + event.run : "");
    const known = event.run ? numbered.get(event.agent + "|" + event.run) : undefined;
    const begin = (run: Run): void => {
      if (event.run) { run.number = event.run; numbered.set(event.agent + "|" + event.run, run); } else last = run;
      list.push(run);
    };
    if (probe.kind === "exception") {
      const cut = event.text.indexOf(" | ");
      const what = cut < 0 ? event.text : event.text.slice(0, cut);
      const frame: Frame = { where: event.location, line: lineOf(event.location), vals: parseValues(cut < 0 ? "" : event.text.slice(cut + 3)) };
      if (known) { known.frames.push(frame); continue; }
      if (!event.run && last && last.agent === event.agent && last.what === what && apart(event.time, last.time) < 2000
          && !last.frames.some((seen) => seen.where === frame.where)) {
        last.frames.push(frame);
        continue;
      }
      begin({ id, kind: "err", agent: event.agent, host: event.host, time: event.time, what, frames: [frame] });
    } else if (probe.endLine > probe.line) {
      const frame: Frame = { where: event.location, line: lineOf(event.location), vals: parseValues(event.text), lambda: event.location.includes(".lambda:") };
      if (known) {
        const before = known.frames[known.frames.length - 1];
        if (frame.lambda && before.line === frame.line) before.lambdaCalled = true;
        else { known.frames.push(frame); known.time = event.time; }
        continue;
      }
      if (event.run && frame.lambda) {
        // A lambda that ran on another thread has a run of its own. When it is written on the line that hands it over,
        // all there is to say is that it was called, and by its line it can be told where to say that.
        const waiting = list.filter((run) => run.number && run.agent === event.agent && apart(event.time, run.time) < 2000)
          .flatMap((run) => run.frames.filter((seen) => !seen.lambda && seen.line === frame.line));
        const giver = waiting.find((seen) => !seen.lambdaCalled) ?? waiting[0];
        if (giver) { giver.lambdaCalled = true; continue; }
      }
      if (!event.run && frame.lambda && last && last.agent === event.agent && last.frames[last.frames.length - 1].line === frame.line
          && apart(event.time, last.time) < 2000) {
        last.frames[last.frames.length - 1].lambdaCalled = true;
        continue;
      }
      // A run is one entry into the block. A line that is passed again inside the run (a loop) stays in the same run;
      // a new run begins when the first line of the block reports again, or after a pause, or from another agent.
      if (!event.run && last && last.agent === event.agent && apart(event.time, last.time) < 2000 && frame.line !== startLine) {
        last.frames.push(frame);
        last.time = event.time;
        continue;
      }
      begin({ id, kind: "blk", agent: event.agent, host: event.host, time: event.time, frames: [frame] });
    } else {
      list.push({ id, kind: "mth", agent: event.agent, host: event.host, time: event.time, frames: [{ where: event.location, line: lineOf(event.location), vals: parseValues(event.text) }] });
    }
  }
  for (const run of list) if (run.kind === "blk") study(run);
  return list;
}

/**
 * The lines that this run could have passed: those of every run that shares a line with it, directly or through another.
 * A block may cover two methods; a call of one of them says nothing about the lines of the other.
 */
export function linesWithin(runs: Run[], run: Run): number[] {
  const lines = new Set(run.path);
  for (let size = -1; size !== lines.size;) {
    size = lines.size;
    for (const other of runs) if (other.path?.some((line) => lines.has(line))) for (const line of other.path) lines.add(line);
  }
  return [...lines].sort((a, b) => a - b);
}

/**
 * Reads a block run: which line set which value, and the line where a value was set again.
 * A line's report shows the values BEFORE that line runs, so a change seen at one line was made by
 * the line that ran before it.
 */
export function study(run: Run): void {
  run.path = run.frames.map((frame) => frame.line);
  // A loop passes a line more than once; the way through the block is the same however many times it went round.
  run.key = run.path.filter((n, i) => i === 0 || n !== run.path![i - 1]).join(",");
  run.changes = new Map();
  const history = new Map<string, { line: number; value: string }[]>();
  for (let i = 1; i < run.frames.length; i++) {
    const before = run.frames[i - 1], now = run.frames[i];
    for (const [name, value] of now.vals) {
      if (name === "this" || before.vals.get(name) === value) continue;
      const was = before.vals.has(name) ? (before.vals.get(name) as string) : null;
      if (!run.changes.has(before.line)) run.changes.set(before.line, []);
      run.changes.get(before.line)!.push({ name, value, was });
      if (!history.has(name)) history.set(name, []);
      history.get(name)!.push({ line: before.line, value });
    }
  }
  run.focal = null;
  for (const [name, steps] of history) {
    if (steps.length >= 3 && (!run.focal || steps.length > run.focal.steps.length)) {
      run.focal = { name, steps, line: steps[steps.length - 1].line };
    }
  }
  run.story = run.focal
    ?? [...history].map(([name, steps]) => ({ name, steps })).sort((a, b) => b.steps.length - a.steps.length)[0]
    ?? null;
  const lastChange = [...run.changes.values()].pop();
  run.result = lastChange ? lastChange[lastChange.length - 1] : null;
}

export function entry(run: Run): string {
  return [...run.frames[0].vals].filter(([name]) => name !== "this").map(([name, value]) => name + " = " + value).join(", ");
}
