import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Probe } from "@lupa/core";
import { newestWatch, plural, state } from "@lupa/core";
import { api, mem, type Me, type Method } from "./lupa";
import { bare, ago, describeClass, knownMethods, methodAt, spelled, stopsIn } from "./describe";

export interface RailProps {
  app: string;
  me: Me;
  probes: Probe[];
  /** The class on screen, if any. It is open (unfolded) in the tree. */
  className?: string;
  /** What the application said about that class: its methods. Unknown is fine, the tree then shows the class only. */
  methods?: Method[];
  /** The watch on screen, if any: it is highlighted in "Your watches". */
  watchId?: string | null;
  /** A line on screen (the open watch's line, or the line being selected): the method that holds it is highlighted. */
  activeLine?: number | null;
  onOpen(className: string, watchId: string | null): void;
  onAll(): void;
  /** A method in the tree was pressed. Without this the class is opened. */
  onMethod?(className: string, method: Method): void;
  /** The fold button, put at the right of the first title. */
  fold?: ReactNode;
  /** Narrow screens: the rail is a drawer over the page. */
  drawer?: boolean;
}

/** The one-line sentence for a watch in the rail, built from the watch itself. `newest` is when the last value came in, if known. */
export function watchSentence(p: Probe, newest: string | undefined, now: number = Date.now()): string {
  const s = state(p);
  if (s.key === "capturing") return "Got values. " + plural(p.hits, "run") + (newest ? ", newest " + ago(newest, now) : "");
  if (s.key === "waiting" || s.key === "ready") { const left = stopsIn(p.expiresAt, now); return "Waiting for your code to run." + (left ? " Stops in " + left : ""); }
  if (s.key === "problem") return s.word + ".";
  return s.word + ".";
}

/** "Line 49 in tryCatch", "Whole method tryCatch", "Lines 14 to 40, three methods". Without the outline the class name stands in for the method. */
export function watchTitle(p: Probe, methods: Method[] | null | undefined): string {
  const short = bare(p.class);
  if (p.kind === "exception") return "Errors in " + short;
  const last = p.endLine > p.line ? p.endLine : p.line;
  const inside = methodAt(methods, p.line);
  const name = (m: Method) => (m.name.startsWith("new ") ? "constructor " + bare(m.name.slice(4)) : bare(m.name));
  if (last > p.line) {
    if (methods) {
      const whole = methods.find((m) => m.line === p.line && m.end === last);
      if (whole) return "Whole method " + name(whole);
      const touched = methods.filter((m) => m.line <= last && Math.max(m.end, m.line) >= p.line);
      if (touched.length > 1) return "Lines " + p.line + " to " + last + ", " + spelled(touched.length) + " methods";
      if (touched.length === 1) return "Lines " + p.line + " to " + last + " in " + name(touched[0]);
    }
    return "Lines " + p.line + " to " + last + " in " + short;
  }
  return "Line " + p.line + " in " + (inside ? name(inside) : short);
}

const useTick = (ms: number) => {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
};

/** When the newest value of each watch came in. Asked once for each change in the number of captures. */
function useNewest(app: string, watches: Probe[]): Record<string, string> {
  const [seen, setSeen] = useState<Record<string, { hits: number; time: string }>>({});
  const wanted = watches.filter((p) => p.hits > 0 && seen[p.id]?.hits !== p.hits);
  const signature = wanted.map((p) => p.id + ":" + p.hits).join(",");
  useEffect(() => {
    let live = true;
    for (const p of wanted) {
      api.get<{ time: string }[]>("/events?limit=1&app=" + encodeURIComponent(app) + "&probe=" + encodeURIComponent(p.id))
        .then((rows) => { if (live && rows[0]?.time) setSeen((cur) => ({ ...cur, [p.id]: { hits: p.hits, time: rows[0].time } })); })
        .catch(() => { /* the sentence just has no "newest" part */ });
    }
    return () => { live = false; };
  }, [app, signature]);
  const out: Record<string, string> = {};
  for (const id of Object.keys(seen)) out[id] = seen[id].time;
  return out;
}

/** Classes the person could mean: the open one, the ones with watches, the ones opened lately, and what the application lists for the same package. */
function useClassNames(app: string, probes: Probe[], className: string | undefined): string[] {
  const [listed, setListed] = useState<string[]>([]);
  const own = useMemo(() => {
    const out: string[] = [];
    const add = (n: string | undefined) => { if (n && !out.includes(n)) out.push(n); };
    add(className);
    for (const p of probes) if (p.app === app) add(p.class);
    let recent: string[] = [];
    try { recent = JSON.parse(mem.get("lupa.recent." + app) || "[]"); } catch { recent = []; }
    for (const n of recent) add(n);
    return out;
  }, [app, probes, className]);
  const package0 = (own[0] ?? "").includes(".") ? own[0].split(".")[0] : own[0] ?? "";
  useEffect(() => {
    if (!app || package0.length < 2) { setListed([]); return; }
    let live = true;
    api.get<({ name: string } | string)[]>("/classes?app=" + encodeURIComponent(app) + "&q=" + encodeURIComponent(package0))
      .then((l) => { if (live) setListed(l.map((c) => (typeof c === "string" ? c : c.name))); })
      .catch(() => { if (live) setListed([]); });
    return () => { live = false; };
  }, [app, package0]);
  return useMemo(() => {
    const all = [...own];
    for (const n of listed) if (!all.includes(n)) all.push(n);
    return all.slice(0, 60);
  }, [own, listed]);
}

/** The left rail of Home, Code and the narrow-screen drawer: "Your watches", then "Classes in <app>". */
export function Rail(props: RailProps) {
  const { app, me, probes, className, methods, watchId, activeLine, onOpen, onAll, onMethod, fold, drawer } = props;
  useTick(5000);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [, redraw] = useState(0);
  const here = useMemo(() => probes.filter((p) => p.app === app), [probes, app]);
  const mine = (p: Probe) => p.createdBy === me.name;
  const shown = useMemo(() => [...(me.write ? here.filter(mine) : here)].reverse().filter((p) => !state(p).done), [here, me.name, me.write]);
  const newest = useNewest(app, shown);
  const classes = useClassNames(app, probes, className);

  const current = shown.filter((p) => p.class === className);
  const recent = shown.filter((p) => p.class !== className);
  const recentByClass = new Map<string, Probe[]>();
  for (const p of recent.slice(0, 12)) {
    const group = recentByClass.get(p.class) ?? [];
    group.push(p);
    recentByClass.set(p.class, group);
  }

  const methodsOf = (c: string): Method[] | null | undefined => (c === className && methods ? methods : knownMethods(app, c));

  const open = (c: string) => folds[c] ?? (c === className || (className !== undefined && className.startsWith(c + "$")));
  const toggle = (c: string) => {
    const next = !open(c);
    setFolds((cur) => ({ ...cur, [c]: next }));
    if (next && c !== className && knownMethods(app, c) === undefined) describeClass(app, c).then(() => redraw((n) => n + 1));
  };

  const groups = useMemo(() => {
    const top = classes.filter((c) => !c.includes("$"));
    const inner = classes.filter((c) => c.includes("$"));
    const parents = new Set(top);
    const orphans = inner.filter((c) => !parents.has(c.split("$")[0]));
    return { top: [...top, ...orphans.map((c) => c)], inner: inner.filter((c) => parents.has(c.split("$")[0])) };
  }, [classes]);

  const classRow = (c: string, indentInner: boolean) => {
    const isOpen = open(c);
    const list = methodsOf(c);
    return (
      <div key={c} className="treeclass">
        <button type="button" className={"treerow" + (indentInner ? " inner" : "") + (c === className ? " now" : "")} aria-expanded={isOpen} aria-current={c === className ? "true" : undefined}
          onClick={() => { if (c === className) toggle(c); else { setFolds((cur) => ({ ...cur, [c]: true })); onOpen(c, newestWatch(probes, app, c, me.name)); } }}>
          <span className="chev" aria-hidden="true">{isOpen ? "▾" : "▸"}</span><span className="mono">{c}</span>
        </button>
        {isOpen && list && list.map((m, i) => {
          const watches = here.filter((p) => p.kind !== "exception" && p.class === c && !state(p).done && p.line >= m.line && p.line <= Math.max(m.end, m.line)).length;
          const here0 = c === className && activeLine != null && methodAt(list, activeLine) === m;
          return (
            <button type="button" key={m.name + ":" + m.line + ":" + i} className={"treerow method" + (here0 ? " now" : "")} aria-current={here0 ? "true" : undefined}
              onClick={() => (onMethod ? onMethod(c, m) : onOpen(c, newestWatch(probes, app, c, me.name)))}>
              <span className="mono">{bare(m.name)}<span className="muted"> ()</span></span>
              {watches > 0 && <span className="wcount">{watches === 1 ? "1 watch" : watches + " watches"}</span>}
            </button>
          );
        })}
      </div>
    );
  };

  const now = Date.now();
  const watchRow = (p: Probe, inCurrent: boolean) => {
    const s = state(p);
    const dot = s.key === "capturing" ? "got" : s.key === "problem" ? "bad" : "wait";
    // Avoid requesting outlines for unrelated watches: their group supplies the class name.
    const title = inCurrent ? watchTitle(p, methodsOf(p.class))
      : p.kind === "exception" ? "Errors" : p.endLine > p.line ? "Lines " + p.line + " to " + p.endLine : "Line " + p.line;
    return (
      <button type="button" key={p.id} className="wrow" aria-current={watchId === p.id ? "true" : undefined} onClick={() => onOpen(p.class, p.id)}>
        <span className={"wdot " + dot} aria-hidden="true" />
        <span className="grow">
          <b>{title}</b>
          <span className="sentence">{watchSentence(p, newest[p.id], now) + (!mine(p) && !me.write ? " (" + (p.createdBy ?? "someone") + ")" : "")}</span>
        </span>
      </button>
    );
  };
  if (!app) {
    // No program is connected: the words of the board Home-first-run.
    return (
      <nav className={"panel rail" + (drawer ? " drawer" : "")} aria-label="Watches and classes">
        <div className="ptitle"><span>{me.write ? "Your watches" : "Watches"}</span>{fold}</div>
        <div className="railwatches"><div className="empty">None yet.</div></div>
        <hr className="railrule" />
        <div className="ptitle"><span>Classes</span></div>
        <div className="classtree"><div className="empty">The classes show here after you connect a program.</div></div>
      </nav>
    );
  }
  return (
    <nav className={"panel rail" + (drawer ? " drawer" : "")} aria-label="Watches and classes">
      <div className="ptitle"><span>{me.write ? "Your watches" : "Watches in " + app} <small>{shown.length}</small></span>{fold}</div>
      <div className="railwatches">
        {shown.length === 0 && <div className="empty">{me.write ? "You are not watching anything. Open a class and click a line." : "Nobody is watching anything in this application."}</div>}
        {className && (
          <section className="railwgroup" aria-label="Watches in this class">
            <div className="railwlabel">This class <small>{current.length}</small></div>
            {current.length > 0 ? current.map((p) => watchRow(p, true)) : shown.length > 0 && <div className="empty">No active watches in this class.</div>}
          </section>
        )}
        {recent.length > 0 && (
          <section className="railwgroup" aria-label={className ? "Recent watches in other classes" : "Recent watches"}>
            <div className="railwlabel">{className ? "Recent in other classes" : "Recent watches"}</div>
            {[...recentByClass].map(([name, watches]) => (
              <div className="railwgroup" key={name} role="group" aria-label={name}>
                <div className="railwclass mono">{name}</div>
                {watches.map((p) => watchRow(p, false))}
              </div>
            ))}
            {recent.length > 12 && <div className="empty">{(recent.length - 12) + " more in All watches"}</div>}
          </section>
        )}
        <button type="button" className="raillink" onClick={onAll}>{me.write ? "Everyone's watches, with Stop" : "All watches"} <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12M11 5l5 5-5 5" /></svg></button>
      </div>
      <hr className="railrule" />
      <div className="ptitle"><span>{"Classes in " + app}</span></div>
      <div className="classtree">
        {classes.length === 0 && <div className="empty">No class opened yet. Search for one above.</div>}
        {groups.top.map((c) => (
          <div key={c}>
            {classRow(c, false)}
            {open(c) && groups.inner.filter((i) => i.startsWith(c + "$")).map((i) => classRow(i, true))}
          </div>
        ))}
      </div>
    </nav>
  );
}
