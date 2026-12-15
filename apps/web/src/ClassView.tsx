import { FoldButton, Slim, useFold } from "./Fold";
import { askFind } from "./Finder";
import { onFocus, peekFocus, takeFocus } from "./focus";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RawEvent, Run, Selection } from "@lupa/core";
import { buildRuns, counted, drag, kind, navigate, plural, press, shortClass, state, timeLeft, title } from "@lupa/core";
import { api, type AppInfo, type Me, type Method, type Outline, type Probe, type Source } from "./lupa";
import { CodeBox, type CodeLine } from "./CodeBox";
import { LineControl } from "./LineControl";
import { RunsPanel } from "./RunsPanel";
import { Inspector } from "./Inspector";
import { remember } from "./recent";
import { ago, bare, lineCounts, methodAt, span, spelled, stopsIn } from "./describe";

interface Props {
  app: string;
  className: string;
  watchId: string | null;
  me: Me;
  probes: Probe[];
  apps: AppInfo[];
  onOpen(className: string, watchId: string | null): void;
  onChanged(): Promise<void>;
  onStatus(text: string): void;
  onAll(): void;
  /** The file name and the methods, once known: the shell uses them for Back and for the class tree. */
  onInfo?(className: string, info: { file?: string; methods?: Method[] }): void;
  /** The line the open watch or the selection is on, or null. The tree highlights the method that holds it. */
  onLine?(line: number | null): void;
  onGoHome?(): void;
  /** Words for the Back button that fit this screen, such as "Hard.java, pick a line" or "Hard.java, run 3"; null when Back should say nothing special. */
  onBackLabel?(label: string | null): void;
  /** The selected block’s group count, from the same captures already open in Values. */
  onBlockRuns?(block: { app: string; id: string; count: number } | null): void;
}

const packageOf = (className: string): string => { const at = className.lastIndexOf("."); return at > 0 ? className.slice(0, at) : ""; };

export function ClassView({ app, className, watchId, me, probes, onOpen, onChanged, onStatus, onAll, onInfo, onLine, onGoHome, onBackLabel, onBlockRuns }: Props) {
  const [source, setSource] = useState<Source | null>(null);
  const [outline, setOutline] = useState<Outline | null>(null);
  const [loaded, setLoaded] = useState<{ id: string; runs: Run[]; counts: Map<string, Map<number, number>> }>({ id: "", runs: [], counts: new Map() });
  const openIdRef = useRef("");
  const [runId, setRunId] = useState<string | null>(null);
  const [sel, setSel] = useState<Selection | null>(null);
  const [kb, setKb] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [runsFolded, setRunsFolded] = useFold("runs", false);
  const [openChips, setOpenChips] = useState<Set<string>>(() => new Set());
  const [mode, setMode] = useState<"path" | "latest">("path");
  const inputRef = useRef<HTMLInputElement | null>(null);

  const mine = (p: Probe) => p.createdBy === me.name;
  const here = useMemo(() => probes.filter((p) => p.app === app && p.class === className), [probes, app, className]);
  const open = here.find((p) => p.id === watchId) ?? null;
  const active = here.filter((p) => p.kind !== "exception" && !state(p).done);
  const python = Boolean(source?.file?.endsWith(".py"));

  useEffect(() => {
    let live = true;
    setSource(null); setOutline(null); setSel(null); setKb(0);
    const query = "app=" + encodeURIComponent(app) + "&class=" + encodeURIComponent(className);
    api.get<Source>("/source?" + query).then((s) => live && setSource(s)).catch(() => live && setSource({ connected: false, lines: [] }));
    (async () => {
      for (let attempt = 0; attempt < 10 && live; attempt++) {
        try {
          const o = await api.get<Outline>("/describe?" + query);
          if (o && !o.pending) { if (live) setOutline(o); return; }
        } catch (failure) { if (live) setOutline({ error: (failure as Error).message }); return; }
        await new Promise((r) => setTimeout(r, 900));
      }
      if (live) setOutline((o) => o ?? { error: "The application did not answer. Is a copy of it running?" });
    })();
    return () => { live = false; };
  }, [app, className]);

  openIdRef.current = open?.id ?? "";
  const runs: Run[] = open && loaded.id === open.id ? loaded.runs : [];
  const hits = open?.hits ?? 0;
  // Following the newest capture is the default and it lasts until the person steps back by hand. It is kept here, outside the
  // answers of the poll, so a run that arrives while an answer is still on its way cannot undo it.
  const followRef = useRef(true);
  const askedRef = useRef(0);
  const shownRef = useRef(0);
  const lastWatchRef = useRef("");
  useEffect(() => {
    if (lastWatchRef.current !== (open?.id ?? "")) { lastWatchRef.current = open?.id ?? ""; followRef.current = true; shownRef.current = askedRef.current; }
    if (!open || hits === 0) { setLoaded({ id: open?.id ?? "", runs: [], counts: new Map() }); setRunId(null); return; }
    const watchId = open.id, mine = ++askedRef.current;
    api.get<RawEvent[]>("/events?limit=1000&app=" + encodeURIComponent(app) + "&probe=" + encodeURIComponent(watchId)).then((events) => {
      // An answer for another watch, or one older than an answer already shown, is dropped; a slow answer is still used when nothing newer came back.
      if (openIdRef.current !== watchId || mine < shownRef.current) return;
      shownRef.current = mine;
      const built = buildRuns(open, events);
      setLoaded({ id: watchId, runs: built, counts: lineCounts(built, events) });
      const newest = built[built.length - 1]?.id ?? null;
      const following = followRef.current;
      setRunId((current) => (following || !current || !built.some((r) => r.id === current) ? newest : current));
    }).catch(() => { /* the next refresh tries again */ });
  }, [app, open?.id, hits]);

  const openBlockId = open && kind(open) === "blk" && loaded.id === open.id && runs.length ? open.id : null;
  useEffect(() => {
    onBlockRuns?.(openBlockId ? { app, id: openBlockId, count: runs.length } : null);
  }, [app, openBlockId, runs.length, onBlockRuns]);
  useEffect(() => () => onBlockRuns?.(null), [onBlockRuns]);

  const run = runs.find((r) => r.id === runId) ?? null;
  const same = (() => {
    if (!source?.found || !outline?.methods) return null;
    let checked = 0, wrong = 0;
    for (const m of outline.methods) {
      if (m.name.startsWith("new ") || m.name.includes("$") || m.name.startsWith("<")) continue;
      const nm = m.name.split(".").pop() as string; checked++;
      let found = false;
      for (let l = m.line; l >= Math.max(1, m.line - 8) && !found; l--) found = (source.lines[l - 1] || "").includes(nm + "(");
      if (!found) wrong++;
    }
    return checked === 0 ? null : wrong === 0;
  })();
  const commitNote = (ok: boolean) => {
    const here0 = source?.commit || "", running = (source?.running || []).join(", ");
    if (ok) return running && here0 && !(source?.running || []).includes(here0) ? "this file matches what is running (source " + here0 + ", running " + running + ")" : (here0 ? "commit " + here0 + ", " : "") + "matches what is running";
    return running && here0 ? "this file differs from what is running: source is at " + here0 + ", running is " + running : "this file differs from what is running" + (here0 ? " (commit " + here0 + ")" : "");
  };

  const lines: CodeLine[] = useMemo(() => {
    if (source?.found) return source.lines.map((text, i) => ({ n: i + 1, text }));
    const methods = outline?.methods ?? [];
    if (methods.length === 0) return [];
    const wanted = new Map<number, CodeLine>();
    for (const m of methods) wanted.set(m.line, { n: m.line, text: (m.name.startsWith("new ") ? "" : "    ") + m.name + "(" + m.params.join(", ") + ")", skeleton: true, range: m.end > m.line ? "to line " + m.end : "" });
    const add = (n: number) => { if (n > 0 && !wanted.has(n)) wanted.set(n, { n, text: "", skeleton: true }); };
    for (const p of here.filter((c) => c.kind !== "exception")) { add(p.line); if (p.endLine > p.line) add(p.endLine); }
    if (sel) { add(sel.from); add(sel.to); }
    return [...wanted.values()].sort((a, b) => a.n - b.n);
  }, [source, outline, here, sel]);

  const numbers = useMemo(() => lines.map((l) => l.n), [lines]);

  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => onFocus(() => setFocusTick((t) => t + 1)), []);
  // A line asked for by another screen (the search list, a request that ran this line) opens selected, with nothing started. Wait until Lupa knows what lines this class shows.
  const known = source !== null && (source.found || outline !== null);
  useEffect(() => {
    const line = peekFocus(className);
    if (line === null || !known || !(numbers.includes(line) || !source?.found)) return;
    takeFocus(className);
    setSel(press(null, line, false).sel); setKb(line); setDragging(false);
    requestAnimationFrame(() => document.querySelector('.codebox [data-n="' + line + '"]')?.scrollIntoView({ block: "center" }));
  }, [focusTick, numbers, className, known]);
  useEffect(() => { if (source?.found && source.file) onInfo?.(className, { file: source.file.split("/").pop() }); }, [source, className]);
  useEffect(() => { if (outline?.methods) onInfo?.(className, { methods: outline.methods }); }, [outline, className]);
  useEffect(() => { onLine?.(sel ? sel.from : open ? open.line : null); }, [sel?.from, open?.id]);
  useEffect(() => () => onLine?.(null), []);

  const focusRow = (line: number) => requestAnimationFrame(() => document.querySelector<HTMLElement>('.codebox [data-n="' + line + '"]')?.focus());
  const onKey = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    // Only the line itself answers: a button or a chip inside it keeps its own Enter and Space.
    const target = event.target as HTMLElement;
    if (target.closest("button, a, input, textarea, select, [role=button]")) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === " ") {
      event.preventDefault();
      const next = navigate({ kb, sel }, event.key, event.shiftKey, numbers);
      setKb(next.kb); setSel(next.sel); focusRow(next.kb);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const line = kb || numbers[0];
      if (!sel && line) { setSel(press(null, line, false).sel); setKb(line); }
      // the watch bar appears with the selection, so wait for it
      requestAnimationFrame(() => requestAnimationFrame(() => inputRef.current?.focus()));
    } else if (event.key === "Escape") {
      setSel(null);
    }
  }, [kb, sel, numbers]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setSel(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  useEffect(() => { remember(app, className); }, [app, className]);
  useEffect(() => { setSel(null); }, [watchId]);

  useEffect(() => {
    const up = () => setDragging(false);
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);

  async function start(body: Record<string, unknown>) {
    body.app = app; body.class = className;
    try {
      const created = await api.send<{ id?: string }>("/probes", "POST", body);
      setSel(null); onStatus("");
      await onChanged();
      if (created?.id) onOpen(className, created.id);
    } catch (failure) { onStatus("Not started: " + (failure as Error).message); }
  }

  async function stop(p: Probe) {
    try { await api.send("/probes/" + encodeURIComponent(p.id), "DELETE"); if (watchId === p.id) onOpen(className, null); }
    catch (failure) { onStatus("Could not stop it: " + (failure as Error).message); }
    await onChanged();
  }

  const methods = outline?.methods ?? null;
  const holder = (line: number): Method | null => { const m = methodAt(methods, line); return m && !m.name.startsWith("new ") ? m : null; };
  const method: Method | null = sel && sel.from === sel.to
    ? (() => { const m = holder(sel.from); return m && m.end > m.line && m.end - m.line <= 60 ? m : null; })() : null;
  const index = run ? runs.indexOf(run) : -1;
  const fileName = source?.found && source.file ? source.file.split("/").pop() as string : shortClass(className);
  const exceptionOn = here.some((p) => p.kind === "exception" && !state(p).done);
  const openState = open ? state(open) : null;
  const heldBy = open ? holder(open.line) : null;
  const wholeMethod = heldBy && heldBy.end > heldBy.line && heldBy.end - heldBy.line <= 60 ? heldBy : null;
  const groupWords = (p: Probe): string => {
    if (!methods || kind(p) !== "blk") return "";
    const inside = methods.filter((m) => !m.name.startsWith("new ") && m.line <= p.endLine && m.end >= p.line);
    if (inside.length === 1 && inside[0].line === p.line && inside[0].end === p.endLine) return ", the whole method";
    return inside.length > 1 ? ", " + spelled(inside.length) + " methods" : "";
  };
  const thrownAt = useMemo(() => {
    const counts = new Map<number, number>();
    if (run && run.kind === "err") {
      const name = (r: Run) => String(r.what ?? "").split(":")[0];
      for (const r of runs) if (name(r) === name(run)) counts.set(r.frames[0].line, (counts.get(r.frames[0].line) ?? 0) + 1);
    }
    return counts;
  }, [runs, run]);

  useEffect(() => {
    if (!onBackLabel) return;
    onBackLabel(open && !run && !openState?.done ? fileName + ", pick a line" : open && run && kind(open) === "err" ? fileName + ", run " + (index + 1) : null);
  }, [open?.id, Boolean(run), index, fileName, openState?.done]);
  useEffect(() => () => onBackLabel?.(null), []);

  const newestAgo = runs.length ? ago(runs[runs.length - 1].time, Date.now(), true) : "";
  const limit = (open?.maxHits ?? 1000).toLocaleString("en-GB");
  const stops = open && stopsIn(open.expiresAt) ? stopsIn(open.expiresAt, Date.now(), true) : "";
  const neverRan = Boolean(open && !run && openState?.done && openState.key === "finished" && open.hits === 0);

  let barBody: React.ReactNode = null;
  if (open && !neverRan) {
    if (!me.write && !openState?.done) barBody = <><b>You can only look, so Stop is off.</b>{" You can read what others captured. Ask an administrator for the role Can look and change watches."}</>;
    else if (openState?.done && openState.key === "problem") barBody = <><b>{openState.word === "Problem" ? title(open, true) + " in " + shortClass(className) + ": could not start." : openState.word + "."}</b>{" " + openState.text}</>;
    else if (openState?.done) barBody = <><b>Done.</b>{" " + openState.text + (open.hits ? " " + plural(open.hits, "run") + " captured." : "")}</>;
    else if (open.hits > 0 && open.kind === "exception") barBody = <><b>{"Watching every error in " + fileName + "."}</b>{" Any error thrown in this class is caught here with its values. It stops at " + (open.maxHits ?? 200).toLocaleString("en-GB") + " errors: " + open.hits.toLocaleString("en-GB") + " so far" + (newestAgo ? ", newest " + newestAgo : "") + "."}</>;
    else if (open.hits > 0) barBody = <><b>Got values.</b>{(kind(open) === "blk" ? " Watching lines " + open.line + " to " + open.endLine + groupWords(open) + ". " + plural(open.hits, "run") + ", newest " + newestAgo + "." : " " + plural(open.hits, "run") + " so far" + (newestAgo ? ", newest " + newestAgo : "") + ". It stops at " + limit + " runs" + (stops ? " or in " + stops : "") + ".")}</>;
    else if (openState?.key === "waiting" && open.agents.length === 0) barBody = <><b>Waiting.</b>{" " + openState.text}</>;
    else barBody = <><b>{"Waiting for your code to run " + (open.kind === "exception" ? "in this class" : "line " + open.line) + "."}</b>{" " + (openState?.text ?? "")}</>;
  }
  const barKind = !open ? "" : openState?.done && openState.key === "problem" ? " bad" : openState?.done ? " done" : !me.write ? " look" : open.hits > 0 ? " got" : " wait";

  const legend = !me.write
    ? <span className="lookline"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4" y="9" width="12" height="8" rx="2" /><path d="M7 9V6a3 3 0 0 1 6 0v3" /></svg>You can only look, so there are no Watch buttons.</span>
    : sel ? null
    : open && run && kind(open) === "err" ? <><span><i className="lg tri" aria-hidden="true" />an error was thrown on this line</span><span><span className="nomarktext">no mark</span>no error seen</span></>
    : open && run && kind(open) === "blk" ? <><span><i className="lg dot" aria-hidden="true" />ran</span><span><i className="lg square" aria-hidden="true" />did not run (line dimmed)</span><span><i className="lg tint" aria-hidden="true" />lines you watch (tinted)</span></>
    : open && run ? <><span><i className="lg dot" aria-hidden="true" />ran in this run</span><span><b className="plus">+</b>click to watch</span><span><b className="q">?</b>Lupa is not sure.</span></>
    : open && !openState?.done && open.kind !== "exception" ? <><span><i className="lg ring" aria-hidden="true" />This line is watched and has not run yet</span><span><b>Click</b>{" another line to add a watch"}</span></>
    : <span>Click a line to watch it, or drag over several lines for a block.</span>;

  const valuesLabel = open && kind(open) === "err" ? "Errors seen" : "Values";
  const fold = <FoldButton which="runs" label={valuesLabel} onFold={() => setRunsFolded(true)} />;
  const pick = (r: Run) => { followRef.current = r.id === runs[runs.length - 1]?.id; setRunId(r.id); };

  return (
    <>
      <section className={"panel mid" + (open ? " watching" : "") + (sel ? " picking" : "")}>
        <div className="filehead">
          <nav className="crumbline" aria-label="Where this file is">
            <a href="#/" onClick={(e) => { e.preventDefault(); onGoHome?.(); }}>{app}</a>
            {packageOf(className) && <><span aria-hidden="true">/</span><a href="#/" title={"Search inside " + packageOf(className)} onClick={(e) => { e.preventDefault(); askFind(packageOf(className) + "."); }}>{packageOf(className)}</a></>}
            <span aria-hidden="true">/</span>
          </nav>
          <span className="fname">{fileName}</span>
          {source?.found && same === true && <span className="badge" title={commitNote(true)}><svg viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M2.5 7.5 5.5 10.5 11.5 3.5" /></svg><span>Same code as the running app</span></span>}
          {source?.found && same === false && <span className="badge warn"><svg viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M7 3.500v4.500M7 10.500v.010" /></svg><span>{commitNote(false)}</span></span>}
          {source && !source.found && <span className="badge plain">{source.connected ? "this class's source file was not found" : "source is not connected"}</span>}
          <span className="spacer" />
          <button type="button" disabled={exceptionOn || !me.write} onClick={() => start({ kind: "exception" })}>{exceptionOn ? "Errors are being caught" : "Watch every error in this class"}</button>
        </div>
        {open && barBody && (
          <div className={"watchbar" + barKind + (open.kind === "exception" ? " exc" : "")} role="status">
            <span className={"wdot " + (barKind.includes("bad") ? "bad" : barKind.includes("done") ? "done" : open.hits > 0 ? "got" : "wait")} aria-hidden="true" />
            <div className="grow">{barBody}</div>
            {me.write && !openState?.done && <span className="muted keeps">Your app keeps running.</span>}
            {!openState?.done && <button type="button" className={me.write ? "" : "dashed"} disabled={!me.write} onClick={() => stop(open)}>Stop this watch</button>}
          </div>
        )}
        {open && neverRan && (
          <div className="watchbar done card" role="status">
            <span className="wdot done" aria-hidden="true" />
            <div className="grow">
              <b>{"Done. Line " + open.line + " never ran" + (open.ttl ? " in " + span(open.ttl) : "") + "."}</b>
              <span className="sub">{"Nothing called " + (heldBy ? bare(heldBy.name) : "this code") + " while the watch was on, so there is nothing to show."}</span>
              <div className="doneacts">
                <button type="button" className="primary small" disabled={!me.write} onClick={() => start({ kind: "line", line: open.line, ...(open.endLine > open.line ? { endLine: open.endLine } : {}), ...(open.when ? { when: open.when } : {}), ...(open.ttl ? { ttl: open.ttl } : {}), expr: [] })}>{open.ttl ? "Watch again for " + span(open.ttl) : "Watch again"}</button>
                {wholeMethod && kind(open) === "mth" && <button type="button" className="small" disabled={!me.write} onClick={() => start({ kind: "line", line: wholeMethod.line, endLine: wholeMethod.end, expr: [] })}>Watch the whole method instead</button>}
              </div>
            </div>
          </div>
        )}
        <CodeBox lines={lines} className={className} python={python} watches={active} run={open ? run : null} sel={sel} kb={kb} dragging={dragging}
          empty={outline?.error ? outline.error : "Asking the application for this class…"}
          onPress={(n, shift) => { const r = press(sel, n, shift); setSel(r.sel); setDragging(r.dragging); setKb(n); }}
          onEnter={(n) => { if (dragging && sel) setSel(drag(sel, n)); }}
          openChips={openChips}
          onToggleChip={(key) => setOpenChips((cur) => { const next = new Set(cur); if (next.has(key)) next.delete(key); else next.add(key); return next; })}
          onKey={onKey} onFocusRow={setKb}
          onOpenWatch={(p) => onOpen(className, p.id)}
          thrown={thrownAt}
          unsure={open && run && run.kind === "mth" && heldBy ? { from: heldBy.line, to: Math.max(heldBy.end, heldBy.line), line: open.line, method: wholeMethod ? bare(wholeMethod.name) : null } : null}
          onWatchMethod={wholeMethod ? () => start({ kind: "line", line: wholeMethod.line, endLine: wholeMethod.end, expr: [] }) : undefined} />
        {sel && (
          <LineControl sel={sel} python={python} write={me.write} method={method} inputRef={inputRef}
            onWhen={(value) => setSel((s) => (s ? { ...s, when: value } : s))} onStart={start} onCancel={() => { setSel(null); focusRow(kb || sel.from); }}
            existing={here.find((p) => p.kind !== "exception" && !state(p).done && mine(p) && p.line === sel.from && (p.endLine || p.line) === (sel.to > sel.from ? sel.to : p.line)) ?? null}
            onOpenExisting={(p) => { setSel(null); onOpen(className, p.id); }} />
        )}
        {legend && <div className="legend">{legend}</div>}
      </section>

      {runsFolded && <Slim which="runs" label={valuesLabel} count={open ? runs.length.toLocaleString() : undefined} onOpen={() => setRunsFolded(false)} />}
      {!runsFolded && (!open || kind(open) === "mth"
        ? <Inspector probe={open} runs={runs} current={run} me={me} setStatus={onStatus} onPick={pick} methodName={heldBy ? bare(heldBy.name) : null} fold={fold} onClose={() => setRunsFolded(true)} />
        : <RunsPanel probe={open} runs={runs} current={run} className={className} me={me} onPick={pick} fold={fold} counts={run ? loaded.counts.get(run.id) : undefined}
            textOf={(n) => (source?.found ? source.lines[n - 1] : undefined)} scope={wholeMethod && wholeMethod.line === open.line && wholeMethod.end === open.endLine ? "method" : "block"} />)}
    </>
  );
}
