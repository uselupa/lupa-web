import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Probe } from "@lupa/core";
import { plural, state } from "@lupa/core";
import { api } from "./lupa";
import type { Shared } from "./shared";
import { PageTitle } from "./Shell";
import { NoProgram, hasApp } from "./RequestsParts";
import { watchTitle } from "./Rail";
import { ago, bare, describeClass, knownMethods, spelled, stopsIn } from "./describe";

type Sort = "person" | "newest" | "class";
interface Kept { whose: "mine" | "everyone"; search: string; shown: number; done: boolean; sort: Sort }

// Kept while the page is open, so coming back to this screen shows the same choices.
let kept: Kept = { whose: "everyone", search: "", shown: 40, done: false, sort: "person" };

const watches = (n: number) => plural(n, "watch").replace("watchs", "watches");
type Row = Probe & { when?: string; ttl?: number; createdAt?: string };
type Group = "got" | "waiting" | "bad" | "done";

/** Which group of the page a watch belongs to: what it is doing now. */
function groupOf(p: Probe): Group {
  const s = state(p);
  if (s.key === "finished") return "done";
  if (s.key === "problem" && s.done) return "bad";
  if (s.key === "capturing") return "got";
  return "waiting";
}

const LOCK = <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4" y="9" width="12" height="8" rx="2" /><path d="M7 9V6a3 3 0 0 1 6 0v3" /></svg>;
const TICK = <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10.5l3.2 3.2L15 6.8" /></svg>;

/** When the newest value of each watch came in, asked once for each change in the number of captures. */
function useNewest(app: string, list: Probe[]): Record<string, string> {
  const [seen, setSeen] = useState<Record<string, { hits: number; time: string }>>({});
  const wanted = list.filter((p) => p.hits > 0 && seen[p.id]?.hits !== p.hits);
  const signature = wanted.map((p) => p.id + ":" + p.hits).join(",");
  useEffect(() => {
    let live = true;
    for (const p of wanted) {
      api.get<{ time: string }[]>("/events?limit=1&app=" + encodeURIComponent(app) + "&probe=" + encodeURIComponent(p.id))
        .then((rows) => { if (live && rows[0]?.time) setSeen((cur) => ({ ...cur, [p.id]: { hits: p.hits, time: rows[0].time } })); })
        .catch(() => { /* the sentence just has no "newest" part */ });
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, signature]);
  const out: Record<string, string> = {};
  for (const id of Object.keys(seen)) out[id] = seen[id].time;
  return out;
}

const clockOf = (iso: string): string => { const d = new Date(iso); return isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }); };

/** The Open button names the class without its package: "Open Item" for demo.Hard$Item. */
const classWord = (name: string): string => bare(name).split("$").pop() ?? name;

export function AllWatches(props: Shared & { hasApp?: boolean }) {
  const { app, me, probes, go, setStatus, refresh } = props;
  const [f, setF] = useState<Kept>(kept);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [stopping, setStopping] = useState(false);
  const [, redraw] = useState(0);
  const change = (patch: Partial<Kept>) => setF((old) => { kept = { ...old, ...patch }; return kept; });
  const mine = (p: Probe) => p.createdBy === me.name;

  const total = useMemo(() => probes.filter((p) => p.app === app), [probes, app]);
  const forWhom = useMemo(() => total.filter((p) => f.whose === "everyone" || mine(p)), [total, f.whose, me.name]);
  const matching = useMemo(() => {
    const wanted = f.search.trim().toLowerCase();
    const newestFirst = (a: Probe, b: Probe) => {
      const time = (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0);
      return time || b.id.localeCompare(a.id, undefined, { numeric: true });
    };
    return forWhom
      .filter((p) => !wanted || (p.class + " " + (p.createdBy ?? "") + " line " + p.line + " " + (p.when ?? "")).toLowerCase().includes(wanted))
      // Each sort stays within a lifecycle group. Preserve mine-first ordering as the default.
      .sort((a, b) => f.sort === "newest" ? newestFirst(a, b)
        : f.sort === "class" ? a.class.localeCompare(b.class) || a.line - b.line || newestFirst(a, b)
        : Number(mine(b)) - Number(mine(a)) || (a.createdBy ?? "").localeCompare(b.createdBy ?? "") || newestFirst(a, b));
  }, [forWhom, f.search, f.sort, me.name]);

  const byGroup = (g: Group) => matching.filter((p) => groupOf(p) === g);
  const got = byGroup("got"), waiting = byGroup("waiting"), bad = byGroup("bad"), done = byGroup("done");
  const live = got.length + waiting.length;
  const newest = useNewest(app, got);

  // Methods are asked once per class, so a line can be named "Line 49 in tryCatch".
  const classes = useMemo(() => [...new Set(matching.map((p) => p.class))], [matching]);
  useEffect(() => {
    let alive = true;
    for (const c of classes) if (knownMethods(app, c) === undefined) describeClass(app, c).then(() => { if (alive) redraw((n) => n + 1); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, classes.join(",")]);
  useEffect(() => { const t = setInterval(() => redraw((n) => n + 1), 5000); return () => clearInterval(t); }, []);

  // A watch that no longer matches (or is gone) is no longer picked.
  useEffect(() => {
    setPicked((old) => {
      const ids = new Set(matching.map((p) => p.id));
      const next = new Set([...old].filter((id) => ids.has(id)));
      return next.size === old.size ? old : next;
    });
  }, [matching]);

  const chosen = matching.filter((p) => picked.has(p.id));
  const toggle = (p: Probe, on: boolean) => setPicked((old) => { const n = new Set(old); if (on) n.add(p.id); else n.delete(p.id); return n; });

  async function stopChosen() {
    setStopping(true);
    let failed = 0;
    for (const p of chosen) { try { await api.send("/probes/" + encodeURIComponent(p.id), "DELETE"); } catch { failed++; } }
    setPicked(new Set());
    setStopping(false);
    if (failed > 0) setStatus("Could not stop " + plural(failed, "watch").replace("watchs", "watches") + ".");
    await refresh();
  }

  async function remove(p: Probe) {
    try { await api.send("/probes/" + encodeURIComponent(p.id), "DELETE"); toggle(p, false); }
    catch (failure) { setStatus("Could not remove it: " + (failure as Error).message); }
    await refresh();
  }

  async function again(p: Row) {
    try {
      const body: Record<string, unknown> = p.kind === "exception" ? { kind: "exception" } : { kind: "line", line: p.line, ...(p.endLine > p.line ? { endLine: p.endLine } : {}), expr: [] };
      if (p.when) body.when = p.when;
      body.app = app; body.class = p.class;
      const made = await api.send<{ id?: string }>("/probes", "POST", body);
      setStatus("");
      await refresh();
      if (made?.id) go({ name: "class", className: p.class, watchId: made.id });
    } catch (failure) { setStatus("Not started: " + (failure as Error).message); }
  }

  const open = (p: Probe) => go({ name: "class", className: p.class, watchId: p.id });
  const title = (p: Probe) => watchTitle(p, knownMethods(app, p.class));
  const location = (p: Probe): string => {
    if (p.kind === "exception") return "Errors";
    const label = title(p);
    const suffix = " in " + bare(p.class);
    return label.endsWith(suffix) ? label.slice(0, -suffix.length) : label;
  };

  const dot = (g: Group) => g === "bad" ? <span className="aw-dot bad" aria-hidden="true">!</span> : g === "done" ? <span className="aw-dot done" aria-hidden="true" /> : <span className={"aw-dot " + (g === "got" ? "got" : "wait")} aria-hidden="true" />;

  const box = (p: Probe) => (
    <label className="aw-pick">
      <input type="checkbox" checked={picked.has(p.id)} disabled={!me.write} aria-label={"Select " + p.class + ": " + location(p)}
        title={me.write ? undefined : "You can only look, so Stop is off."} onChange={(e) => toggle(p, e.target.checked)} />
      <span className="aw-box" aria-hidden="true">{TICK}</span>
    </label>
  );

  const row = (p: Row, g: Group, did: ReactNode, action: ReactNode, below?: ReactNode, end?: ReactNode) => (
    <div className={"aw-row" + (g === "bad" ? " failed" : "") + (g === "done" ? " done" : "")} key={p.id}>
      {g === "done" ? <span /> : box(p)}
      <span className="aw-what">
        <span className="aw-dotcell">{dot(g)}</span>
        <span className="aw-identity">
          <b className="mono">{p.class.split(".").map((part, i) => <span key={i}>{i > 0 && <><span>.</span><wbr /></>}{part}</span>)}</b>
          <span className="aw-sub">{location(p)}{p.when && ", only when " + p.when}</span>
        </span>
      </span>
      <span className="aw-did">{did}</span>
      <span className="aw-by">{p.createdBy}</span>
      <span className="aw-end">{end}</span>
      <span className="aw-act">{action}</span>
      {below && <span className="aw-below">{below}</span>}
    </div>
  );

  const openBtn = (p: Probe, label = "Open in code") => <button type="button" onClick={() => open(p)}>{label}</button>;
  const head = (
    <div className="aw-head" aria-hidden="true"><span /><span>Watch</span><span>What it did</span><span>Started by</span><span>Stops in</span><span /></div>
  );
  const group = (key: Group, name: string, note: string, list: Probe[], render: (p: Row) => ReactNode, limit?: number) => (
    list.length === 0 ? null : (
      <section className={"aw-group g-" + key} aria-label={name} key={key}>
        <div className="aw-gt"><b>{name}</b><span>{note}</span></div>
        {(limit ? list.slice(0, limit) : list).map((p) => render(p as Row))}
        {limit && list.length > limit && (
          <div className="aw-more"><span>{"Showing " + limit + " of " + list.length.toLocaleString("en-GB")}</span><button type="button" onClick={() => change({ shown: f.shown + 40 })}>Show the next 40</button></div>
        )}
      </section>
    )
  );

  const whoseWord = f.whose === "mine" ? "Your watches" : "Everyone's watches";
  const summary = f.done
    ? "Showing only the finished watches. Hide them to see the " + live + " collecting" + (bad.length ? " and the " + bad.length + " that could not start" : "") + "."
    : whoseWord + " in " + app + ": " + (live === 0 ? "none collecting" : live + " collecting") + (bad.length ? ", " + bad.length + " could not start" : "") + ".";
  const neverRan = done.filter((p) => p.hits === 0).length;
  const doneNote = neverRan === 0 ? "Stopped, expired, or finished collecting." : neverRan === 1 ? "One of them never ran a line." : (spelled(neverRan)[0].toUpperCase() + spelled(neverRan).slice(1)) + " of them never ran a line.";
  const nothing = live + bad.length === 0 && done.length === 0;

  const doneRow = (p: Row) => {
    const secs = p.createdAt ? Math.max(1, Math.round((new Date(p.expiresAt).getTime() - new Date(p.createdAt).getTime()) / 1000)) : 0;
    const lasted = secs === 0 ? "" : secs < 90 ? plural(secs, "second") : plural(Math.round(secs / 60), "minute");
    const limit = p.ended === "limit";
    const said = p.hits === 0 ? "Never ran" + (lasted ? " in " + lasted : "") : limit ? "Collected " + p.hits.toLocaleString("en-GB") + " " + (p.hits === 1 ? "run" : "runs") + ", as asked" : "Time ran out after " + plural(p.hits, "run");
    const why = p.hits === 0
      ? (p.when ? "Nothing reached the line while the condition " + p.when + " was true. " : "Nothing ran through it while it was on. ") + "Try again, or watch the whole method. There are no runs to open."
      : limit
        ? "Watch again starts a new watch on " + (p.endLine > p.line ? "lines " + p.line + " to " + p.endLine : "line " + p.line) + " with its own runs. The " + p.hits.toLocaleString("en-GB") + " runs stay under this finished watch until you remove it. Lupa keeps only the newest events, up to the limit set when the server started."
        : "The watch ended" + (lasted ? " after " + lasted : "") + " with " + plural(p.hits, "run") + ". Open them, or watch again to wait longer.";
    return row(p, "done", said, (
      <>
        <button type="button" disabled={!me.write} onClick={() => again(p)}>Watch again</button>
        {p.hits > 0 && openBtn(p)}
        <button type="button" disabled={!me.write} onClick={() => remove(p)}>Remove</button>
      </>
    ), <span className={p.hits === 0 ? "aw-why bad" : "aw-why"}>{why}</span>, "ended " + clockOf(p.expiresAt));
  };

  if (!hasApp(props)) return <NoProgram title="All watches" lead="What is being watched right now, grouped by what each one is doing." what="watches" go={go} kept={probes.length} />;
  return (
    <div className="aw">
      <PageTitle title="All watches" pill={<>This app only: <b>{app}</b></>} lead={"What is being watched in " + app + " right now, grouped by what each one is doing."} />
      <section className="aw-card" aria-label="Watches">
        {!me.write && <div className="aw-look" role="status">{LOCK}<span><b>You can only look.</b> You can open any watch and read its values.</span></div>}
        <div className="aw-tools">
          <div className="aw-seg" role="group" aria-label="Whose watches">
            <button type="button" aria-pressed={f.whose === "mine"} onClick={() => change({ whose: "mine", shown: 40 })}>Mine</button>
            <button type="button" aria-pressed={f.whose === "everyone"} onClick={() => change({ whose: "everyone", shown: 40 })}>Everyone</button>
          </div>
          <span className="aw-summary">{summary + " A line can have only one watch of yours."}</span>
          {total.length > 8 && (
            <div className="aw-refine">
              <input type="search" className="aw-search" placeholder="Search by class, line or person" aria-label="Search watches" value={f.search} onChange={(e) => change({ search: e.target.value, shown: 40 })} />
              <span className="aw-match" role="status">{f.search.trim() ? watches(f.done ? done.length : matching.length) + " found" + (!f.done && done.length ? " (" + done.length + " done)" : "") : ""}</span>
            </div>
          )}
          {total.length > 1 && (
            <label className="aw-sort">Sort by
              <select value={f.sort} onChange={(e) => change({ sort: e.target.value as Sort, shown: 40 })}>
                <option value="person">Person (mine first)</option>
                <option value="newest">Newest first</option>
                <option value="class">Class and line</option>
              </select>
            </label>
          )}
        </div>
        {nothing && !f.done ? (
          <div className="aw-empty">{total.length === 0 ? "Nobody is watching anything in " + app + " yet. Open a class and click a line to start a watch." : f.search.trim() ? "No watch matches. Clear the search, or search for something else." : "You have no watches in " + app + ". Choose Everyone to see the others."}</div>
        ) : !f.done ? (
          <>
            {(got.length + waiting.length + bad.length) > 0 && head}
            {group("got", "Got values", "Open one to see its runs next to the code.", got, (p) => row(p, "got",
              p.kind === "exception" ? plural(p.hits, "error") + " caught" + (newest[p.id] ? ", newest " + ago(newest[p.id]) : "") : plural(p.hits, "run") + (newest[p.id] ? ", newest " + ago(newest[p.id]) : ""),
              openBtn(p), undefined, stopsIn(p.expiresAt)), f.shown)}
            {group("waiting", "Waiting for your code to run", "Use the application so this code runs. The values appear here by themselves.", waiting, (p) => {
              const s = state(p);
              return row(p, "waiting", s.key === "problem" ? s.word : "Nothing has run yet", openBtn(p), s.key === "problem" ? <span className="aw-why bad">{s.text}</span> : undefined, stopsIn(p.expiresAt));
            })}
            {group("bad", "Could not start", "Lupa could not put the watch in the app.", bad, (p) => row(p, "bad", "Nothing happened", openBtn(p, "Open " + classWord(p.class)), <span className="aw-why bad">{state(p).text}</span>))}
            {me.write && picked.size > 0 && (
              <div className="aw-sel" role="status">
                <b>{chosen.length + " selected"}</b>
                <button type="button" className="primary" disabled={stopping} onClick={stopChosen}>{"Stop " + chosen.length + " selected"}</button>
                <span>Stopping takes the watch out of the live app at once. Your app keeps running and is not restarted. A watch of another person stops too; they are not told, it is only in History.</span>
                <button type="button" className="aw-clear" onClick={() => setPicked(new Set())}>Clear</button>
              </div>
            )}
            {!me.write && (got.length + waiting.length + bad.length) > 0 && (
              <div className="aw-sel look"><button type="button" className="dashed" disabled>Stop selected</button><span>You can only look, so Stop and Remove are off. Ask an administrator for the role Can look and change watches.</span></div>
            )}
            {done.length > 0 && (
              <div className="aw-donebar"><span className="aw-dot done" aria-hidden="true" /><b>{"Done (" + done.length + ")"}</b><span>{doneNote}</span><button type="button" aria-expanded="false" onClick={() => change({ done: true })}>Show</button></div>
            )}
          </>
        ) : (
          <>
            <div className="aw-gt done"><b>{"Done (" + done.length + ")"}</b><span>Stopped, expired, or finished collecting.</span></div>
            {done.length === 0 && <div className="aw-empty">Nothing has finished yet.</div>}
            <section className="aw-group g-done" aria-label="Done">{done.map((p) => doneRow(p as Row))}</section>
            {!me.write && <div className="aw-sel look"><button type="button" className="dashed" disabled>Stop selected</button><span>You can only look, so Stop and Remove are off. Ask an administrator for the role Can look and change watches.</span></div>}
            <div className="aw-hide"><button type="button" aria-expanded="true" onClick={() => change({ done: false })}>Hide done</button></div>
          </>
        )}
      </section>
    </div>
  );
}
