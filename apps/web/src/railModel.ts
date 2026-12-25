import type { Probe } from "@lupa/core";
import { countWords, kind, knownGone, movedTo, plural, state } from "@lupa/core";
import { ago, bare, spelled, stopsIn } from "./describe";
import type { Method } from "./lupa";
import { packageOf, simpleName } from "./names";

/** What a watch looks like in a list: the dot. Green filled has values, amber ring waits, pink square could not start, grey ring is done. */
export type Dot = "got" | "wait" | "bad" | "done";
export type Chip = "all" | "values" | "waiting" | "problem";

export function watchDot(p: Probe): Dot {
  const s = state(p);
  if (s.key === "problem") return "bad";
  if (s.key === "finished") return "done";
  return s.key === "capturing" ? "got" : "wait";
}

/** The chip a watch counts under: has values, is waiting, or has a problem. A finished watch that never ran counts only under All. */
export function chipOf(p: Probe): Exclude<Chip, "all"> | null {
  const s = state(p);
  if (s.key === "problem") return "problem";
  if (p.hits > 0) return "values";
  if (s.key === "waiting" || s.key === "ready") return "waiting";
  return null;
}

/** One noun for each kind of watch, the same in the list and in the panel: "492 captures", "9 runs", "3 errors". Empty while nothing was captured. */
export function countText(p: Probe): string {
  if (p.hits <= 0) return "";
  if (p.kind === "exception") return plural(p.hits, "error");
  return countWords(p);
}

const methodName = (m: Method) => (m.name.startsWith("new ") ? "constructor " + bare(m.name.slice(4)) : bare(m.name));

/** "Line 13", "Lines 6 to 10", "Errors in this class", "Whole method process". The class is the group header, so it is not repeated here. */
export function watchLabel(p: Probe, methods?: Method[] | null): string {
  if (p.kind === "exception") return "Errors in this class";
  if (p.label) return "What comes into " + p.label;
  const last = p.endLine > p.line ? p.endLine : p.line;
  if (last > p.line) {
    const whole = methods?.find((m) => m.line === p.line && m.end === last);
    return whole ? "Whole method " + methodName(whole) : "Lines " + p.line + " to " + last;
  }
  const to = movedTo(p);
  return "Line " + p.line + (to === null ? "" : ", watched at " + to);
}

/** The second line of a row: when the newest value came in, what the watch waits for, or why it did not start. Empty when nothing true can be said. */
export function secondLine(p: Probe, newest: string | undefined, now: number = Date.now()): string {
  const s = state(p);
  if (s.key === "capturing") return newest ? "Newest " + ago(newest, now) : "";
  if (s.key === "waiting" || s.key === "ready") { const left = stopsIn(p.expiresAt, now); return (s.word === "Not connected" ? s.word : "Waiting for your code") + (left ? ", stops in " + left : ""); }
  if (s.key === "problem") {
    if (p.agents.some((a) => a.status === "LINE_NOT_FOUND")) return "Not started: no code on line " + p.line;
    if (s.word === "Check the condition") return "Check the condition";
    const failed = p.agents.find((a) => a.status === "FAILED");
    return "Not started" + (failed?.note ? ": " + failed.note : "");
  }
  if (p.ended === "changed") return "Done: the code changed";
  if (p.hits > 0 && knownGone(p.id)) return "Done: server no longer holds them";
  return p.hits > 0 ? "Done: " + (p.ended === "limit" ? "reached its limit" : "time ran out") : "Done: nothing ran through it";
}

/** The label, the count and the second line in one sentence, for the detail line and the pop-up. */
export function watchSentence(p: Probe, methods: Method[] | null | undefined, newest: string | undefined, now: number = Date.now()): string {
  const count = countText(p);
  const second = secondLine(p, newest, now);
  return watchLabel(p, methods) + (count ? ", " + count : "") + (second ? ". " + second : "") + ".";
}

export interface ClassGroup { name: string; watches: Probe[]; newest: number }

/** Watches grouped by class. The group with the newest watch comes first; inside a group the lines run from the top of the file down. */
export function groupWatches(list: Probe[]): ClassGroup[] {
  const by = new Map<string, ClassGroup>();
  for (const p of list) {
    let g = by.get(p.class);
    if (!g) { g = { name: p.class, watches: [], newest: 0 }; by.set(p.class, g); }
    g.watches.push(p);
    const t = p.createdAt ? Date.parse(p.createdAt) || 0 : 0;
    if (t > g.newest) g.newest = t;
  }
  const groups = [...by.values()];
  for (const g of groups) g.watches.sort((a, b) => (a.kind === "exception" ? 1 : 0) - (b.kind === "exception" ? 1 : 0) || a.line - b.line || a.id.localeCompare(b.id, undefined, { numeric: true }));
  return groups.sort((a, b) => b.newest - a.newest || a.name.localeCompare(b.name));
}

/** "2 watches, both have values", "3 watches: 2 have values, 1 is waiting". */
export function groupSentence(watches: Probe[]): string {
  const n = watches.length;
  if (n === 0) return "";
  const values = watches.filter((p) => chipOf(p) === "values").length;
  const waiting = watches.filter((p) => chipOf(p) === "waiting").length;
  const problem = watches.filter((p) => chipOf(p) === "problem").length;
  const noun = n === 1 ? "1 watch" : n + " watches";
  const parts: string[] = [];
  if (values) parts.push(values === n ? (n === 1 ? "it has values" : n === 2 ? "both have values" : "all have values") : values + (values === 1 ? " has values" : " have values"));
  if (waiting) parts.push(waiting === n ? (n === 1 ? "it is waiting" : n === 2 ? "both are waiting" : "all are waiting") : waiting + (waiting === 1 ? " is waiting" : " are waiting"));
  if (problem) parts.push(problem === n ? (n === 1 ? "it could not start" : "none could start") : problem + (problem === 1 ? " could not start" : " could not start"));
  const rest = n - values - waiting - problem;
  if (rest && parts.length) parts.push(rest + " done");
  if (rest && !parts.length) parts.push(rest === n ? (n === 1 ? "it is done" : "all are done") : rest + " done");
  return noun + (parts.length ? (parts.length === 1 && values === n ? ", " : n === 1 ? ", " : ": ") + parts.join(", ") : "");
}

/** The worst state among watches: problem, then waiting, then has values; null when there are none. */
export function worstDot(watches: Probe[]): Dot | null {
  if (watches.some((p) => chipOf(p) === "problem")) return "bad";
  if (watches.some((p) => chipOf(p) === "waiting")) return "wait";
  if (watches.some((p) => chipOf(p) === "values")) return "got";
  return watches.length ? "done" : null;
}

/** The package of a class without the root every class shares. */
export function shownPackage(full: string, root: string): string {
  const pkg = packageOf(full);
  if (!root) return pkg;
  if (pkg === root) return "";
  return pkg.startsWith(root + ".") ? pkg.slice(root.length + 1) : pkg;
}

export { simpleName, spelled };

// ----- the package tree of the Classes tab -----

export interface PkgNode {
  /** The full package of the deepest part of a merged chain, "com.booqi.salon.payment". The key of the row. */
  full: string;
  /** What the row says: the chain from this level on, "salon.payment". */
  label: string;
  depth: number;
  children: PkgNode[];
  classes: string[];
  /** Classes in the whole subtree. */
  total: number;
}

/** Builds the tree of packages below `root` from class names. A package that has one child package and no class of its own is merged with it. */
export function buildTree(names: string[], root: string): { nodes: PkgNode[]; rootClasses: string[] } {
  interface T { seg: string; full: string; kids: Map<string, T>; classes: string[] }
  const top: T = { seg: "", full: root, kids: new Map(), classes: [] };
  for (const n of names) {
    const pkg = shownPackage(n, root);
    let at = top;
    if (pkg) for (const seg of pkg.split(".")) {
      let next = at.kids.get(seg);
      if (!next) { next = { seg, full: at.full ? at.full + "." + seg : seg, kids: new Map(), classes: [] }; at.kids.set(seg, next); }
      at = next;
    }
    at.classes.push(n);
  }
  const byName = (a: string, b: string) => simpleName(a).localeCompare(simpleName(b));
  const convert = (t: T, depth: number): PkgNode => {
    let label = t.seg, cur = t;
    while (cur.kids.size === 1 && cur.classes.length === 0) { cur = [...cur.kids.values()][0]; label += "." + cur.seg; }
    const children = [...cur.kids.values()].sort((a, b) => a.seg.localeCompare(b.seg)).map((k) => convert(k, depth + 1));
    const classes = [...cur.classes].sort(byName);
    return { full: cur.full, label, depth, children, classes, total: classes.length + children.reduce((sum, c) => sum + c.total, 0) };
  };
  return { nodes: [...top.kids.values()].sort((a, b) => a.seg.localeCompare(b.seg)).map((k) => convert(k, 0)), rootClasses: [...top.classes].sort(byName) };
}

/** Case-insensitive pieces of `text`: [before, match, after] for the first match of `q`, or null. */
export function splitMatch(text: string, q: string): [string, string, string] | null {
  if (!q) return null;
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  return at < 0 ? null : [text.slice(0, at), text.slice(at, at + q.length), text.slice(at + q.length)];
}
