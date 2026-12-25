import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Run } from "@lupa/core";
import { asContainer, asObject, compactValue } from "@lupa/core";
import { VarTable } from "./ValueGrid";
import { kind, shortClass, title } from "@lupa/core";
import type { Selection } from "@lupa/core";
import type { Probe } from "./lupa";
import { CASE_LINE, IF_LINE, LAMBDA_LINE, canon, lambdaRan } from "./describe";

const JAVA = new Set("abstract boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new null package private protected public record return short static super switch synchronized this throw throws transient try var void volatile while true false".split(" "));
const PY = new Set("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case self".split(" "));

export function Highlight({ text, python }: { text: string; python: boolean }) {
  const pattern = python
    ? /(#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_]\w*)\b/g
    : /(\/\/.*$|\/\*.*?\*\/|^\s*\*.*$)|("(?:[^"\\]|\\.)*")|\b(\d+(?:\.\d+)?[dDfFlL]?)\b|\b([A-Za-z_]\w*)\b/g;
  const words = python ? PY : JAVA;
  const parts: React.ReactNode[] = [];
  let at = 0, match: RegExpExecArray | null, key = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > at) parts.push(text.slice(at, match.index));
    at = match.index + match[0].length;
    const style = match[1] ? "com" : match[2] ? "str" : match[3] ? "lit" : words.has(match[4]) ? "kw" : null;
    parts.push(style ? <i key={key++} className={style}>{match[0]}</i> : match[0]);
  }
  if (at < text.length) parts.push(text.slice(at));
  return <span className="src">{parts}</span>;
}

export interface CodeLine { n: number; text: string; skeleton?: boolean; range?: string }


/** A value is set where a statement ends, which can be several lines below where it starts. Show it on the first line, where the name is written. */
function statementStart(textOf: Map<number, string>, at: number, name: string): number {
  const ends = (line: string) => { const t = line.trim(); return t === "" || /[;{}]\s*(\/\/.*)?$/.test(t) || /^(\/\/|\/\*|\*|@)/.test(t); };
  let start = at;
  for (let step = 0; step < 12; step++) {
    const above = textOf.get(start - 1);
    if (above === undefined || ends(above)) break;
    start--;
  }
  const written = new RegExp("(^|[^\\w$.])" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*=[^=]");
  return start < at && written.test(textOf.get(start) || "") ? start : at;
}

export function name(n: number, classes: { sel: boolean; watched: string | null; thrown: boolean; ran: boolean; unsure?: boolean }): string {
  const parts = classes.watched ? ["Lines " + classes.watched + ", watched"] : ["Line " + n];
  if (classes.sel) parts.push("selected");
  if (classes.thrown) parts.push("error in this run");
  else if (classes.ran) parts.push("ran in this run");
  else if (classes.unsure) parts.push("no mark, Lupa is not sure whether it ran");
  return parts.join(", ") + ". ";
}

interface Props {
  lines: CodeLine[];
  className: string;
  python: boolean;
  watches: Probe[];
  run: Run | null;
  sel: Selection | null;
  kb: number;
  dragging: boolean;
  empty: string;
  onPress(n: number, shift: boolean): void;
  onEnter(n: number): void;
  onKey(event: React.KeyboardEvent<HTMLDivElement>): void;
  /** A line took the keyboard focus: the arrow keys go on from there. */
  onFocusRow(n: number): void;
  onOpenWatch(probe: Probe): void;
  openChips: Set<string>;
  onToggleChip(key: string): void;
  /** A single line is watched and a capture is shown: the other lines of its method say nothing, and a hover says why. */
  unsure?: { from: number; to: number; line: number; method: string | null } | null;
  /** Starts a watch on the whole method that holds the watched line. */
  onWatchMethod?(): void;
  /** How many errors of the shown kind were thrown on each line. */
  thrown?: Map<number, number>;
  /** Lines of the block that belong to other methods than the shown run. */
  elsewhere?: Set<number>;
}

const stripComment = (text: string) => text.replace(/\/\/.*$/, "");

/** The variables a line reads, with their values: what is on the right of an assignment, or the whole line. */
export function referenced(text: string, vals: Map<string, string>): [string, string][] {
  const code = stripComment(text);
  const cut = /^[^=]*?[^=!<>+\-*/%&|^]=(?!=)(.*)$/.exec(code);
  const right = cut ? cut[1] : code;
  const words = new Set(right.match(/[A-Za-z_$][\w$]*/g) ?? []);
  return [...vals].filter(([k]) => k !== "this" && words.has(k)).slice(0, 3);
}

const exceptionName = (what: string | undefined): string => String(what ?? "").split(":")[0].replace(/^([a-z][\w$]*\.)+/, "");

export function CodeBox(p: Props) {
  const kbRow = useRef<HTMLDivElement | null>(null);
  useEffect(() => { kbRow.current?.scrollIntoView?.({ block: "nearest" }); }, [p.kb]);
  const box = useRef<HTMLDivElement | null>(null);
  const shown = p.run ? p.run.id : "";
  // A note that does not fit on its line, at the width the code has now, goes under the line. Measured, not guessed.
  const [width, setWidth] = useState(0);
  const [pushed, setPushed] = useState<{ key: string; rows: Set<number> }>({ key: "", rows: new Set() });
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => setWidth(Math.round(el.clientWidth)));
    watch.observe(el);
    setWidth(Math.round(el.clientWidth));
    return () => watch.disconnect();
  }, [p.lines.length > 0]);
  const pushKey = [shown, width, p.lines.length, p.openChips.size, p.sel ? 1 : 0].join("|");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || pushed.key === pushKey) return;
    const over = new Set<number>();
    el.querySelectorAll<HTMLElement>(".crow[data-inline-notes]").forEach((row) => {
      const notes = row.querySelector<HTMLElement>(":scope > .chips");
      if (notes && notes.offsetLeft + notes.offsetWidth > row.clientWidth - 6) over.add(Number(row.dataset.n));
    });
    setPushed({ key: pushKey, rows: over });
  });
  const pushedRows = pushed.key === pushKey ? pushed.rows : null;
  // One line is in the Tab order at a time (the one the arrow keys last reached); Up and Down move it.
  const stop = p.lines.some((l) => l.n === p.kb) ? p.kb : p.lines[0]?.n ?? 0;
  useEffect(() => {
    const target = box.current?.querySelector(".crow.hot, .crow.wline");
    if (target && box.current) box.current.scrollTop = Math.max(0, (target as HTMLElement).offsetTop - box.current.clientHeight / 2);
  }, [shown, p.lines.length]);
  if (p.lines.length === 0) return <div className="codebox" id="workspace-code" tabIndex={-1}><div className="empty">{p.empty}</div></div>;

  const run = p.run;
  const simple = shortClass(p.className).split("$")[0];
  const errFrames = run && run.kind === "err" ? run.frames.filter((f) => f.where.split(".")[0] === simple) : [];
  const first = run && run.kind === "blk" ? run.path![0] : 0;
  const last = run && run.kind === "blk" ? run.path![run.path!.length - 1] : 0;
  const textOf = new Map(p.lines.map((l) => [l.n, l.text]));
  const moved = new Map<number, { name: string; value: string; was: string | null }[]>();
  if (run && run.kind === "blk") {
    for (const [at, list] of run.changes!) for (const change of list) {
      if (change.was !== null && canon(change.was) === canon(change.value)) continue;
      const target = statementStart(textOf, at, change.name);
      if (!moved.has(target)) moved.set(target, []);
      moved.get(target)!.push(change);
    }
  }

  return (
    <div className="codebox" id="workspace-code" ref={box} role="listbox" aria-multiselectable="true" onKeyDown={p.onKey}
      aria-label="Source code. Tab goes to a line. Up and Down move between lines, Space selects the line, Shift with Up or Down takes a block, Enter goes to the watch bar.">
      {p.lines.map((line) => {
        const n = line.n;
        const block = p.watches.find((c) => c.endLine > c.line && n >= c.line && n <= c.endLine);
        const inSel = Boolean(p.sel && n >= p.sel.from && n <= p.sel.to);
        const ran = Boolean(run && run.kind === "blk" && run.path!.includes(n));
        const frame = errFrames.find((f) => f.line === n);
        const thrown = Boolean(frame && run && run.frames[0] === frame);
        const hot = Boolean((run && run.kind === "blk" && run.focal && run.focal.line === n) || thrown || (run && run.kind === "mth" && run.frames[0].line === n));
        const ranHere = ran || Boolean(frame && !thrown) || Boolean(run && run.kind === "mth" && run.frames[0].line === n);
        const skipped = Boolean(run && run.kind === "blk" && n >= first && n <= last && !ran && !p.elsewhere?.has(n) && !/^\s*(\/\/.*)?$/.test(line.text));
        const unsure = Boolean(p.unsure && run && run.kind === "mth" && n >= p.unsure.from && n <= p.unsure.to && n !== p.unsure.line && line.text.trim() !== "");
        const classes = ["crow"];
        if (skipped) classes.push("skipped");
        if (unsure) classes.push("unsure");
        if (line.skeleton) classes.push("skel");
        if (block) classes.push("watched");
        if (ranHere) classes.push("ran");
        if (hot) classes.push("hot");
        if (thrown) classes.push("thrown");
        if (inSel) classes.push("sel");
        if (p.kb === n) classes.push("kb");
        const starting = run ? [] : p.watches.filter((c) => c.line === n);
        if (starting.length > 0) classes.push("wline");
        const changes = moved.get(n) ?? [];
        const reads = run && run.kind === "mth" && run.frames[0].line === n ? referenced(line.text, run.frames[0].vals) : [];
        const thrownTimes = thrown ? (p.thrown?.get(n) ?? 1) : 0;
        const expandedHere = changes.filter((c) => p.openChips.has(n + "/" + c.name) && (asObject(c.value) || asContainer(c.value))).map((c) => [c.name, c.value] as [string, string]);
        const branches: { yes: boolean; text: string; why: string }[] = [];
        if (run && run.kind === "blk" && ran) {
          if (IF_LINE.test(line.text)) {
            let next = n + 1;
            while (next <= last && /^\s*(\/\/.*)?$/.test(textOf.get(next) || "")) next++;
            if (next <= last) { const went = run.path!.includes(next); branches.push({ yes: went, text: went ? "went in" : "skipped", why: went ? "The condition was true in this run, so the lines inside this if ran." : "The condition was false in this run, so the lines inside this if did not run." }); }
          }
          if (LAMBDA_LINE.test(line.text) && !CASE_LINE.test(line.text)) {
            const called = lambdaRan(run, n, (line) => textOf.get(line));
            if (called || !run.cut) branches.push({ yes: called, text: called ? "lambda called" : "lambda not called", why: called ? "The function written on this line was called in this run." : "This line ran, but the function written on it was not called in this run." });
          }
        }
        const hasNotes = changes.length > 0 || branches.length > 0 || reads.length > 0 || thrown;
        const below = hasNotes && Boolean(pushedRows && pushedRows.has(n));
        const chipRow = hasNotes && (
          <span className={"chips" + (below ? " below" : "")}>
            {thrown && <span className="thrownote">{exceptionName(run!.what) + " thrown here" + (thrownTimes > 1 ? ", " + thrownTimes + " times" : "")}</span>}
            {reads.map(([k, v]) => <span key={k} className="chip" title={k + " = " + v}><i>{k} = </i>{compactValue(v)}</span>)}
            {branches.map((b) => <span key={b.text} className={"branch " + (b.yes ? "yes" : "no")} title={b.why}>{b.text}</span>)}
            {changes.map((c) => {
              const key = n + "/" + c.name;
              const expandable = Boolean(asObject(c.value) || asContainer(c.value));
              return (
                <Fragment key={c.name}>
                  <span className={"chip" + (expandable ? " expandable" : "") + (expandable && p.openChips.has(key) ? " openchip" : "")} title={expandable ? "Click to see every field" : c.name + " = " + c.value}
                    role={expandable ? "button" : undefined} tabIndex={expandable ? 0 : undefined}
                    onMouseDown={expandable ? (e) => e.stopPropagation() : undefined}
                    onClick={expandable ? (e) => { e.stopPropagation(); p.onToggleChip(key); } : undefined}
                    onKeyDown={expandable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); p.onToggleChip(key); } } : undefined}>
                    <i>{c.name} = </i>{compactValue(c.value)}
                  </span>
                  {c.was !== null && <span className="was">was {c.was}</span>}
                </Fragment>
              );
            })}
          </span>
        );
        const underPath = Boolean(run && run.kind === "blk" && n < last);
        const pathGut = <span className="gut">{underPath && <span className="path" />}</span>;
        return (
          <Fragment key={n}>
            <div className={classes.join(" ")} data-n={n} data-block={block ? block.line + " to " + block.endLine : undefined}
              data-inline-notes={hasNotes && !below ? "" : undefined}
              role="option" aria-selected={inSel} tabIndex={n === stop ? 0 : -1}
              ref={p.kb === n ? kbRow : undefined}
              onFocus={(e) => { if (e.target === e.currentTarget && p.kb !== n) p.onFocusRow(n); }}
              title="Click to watch this line; drag or shift-click to watch a block"
              onMouseDown={(e) => { if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return; e.preventDefault(); p.onPress(n, e.shiftKey); }}
              onMouseEnter={() => p.onEnter(n)}>
              <span className="sr">{name(n, { sel: inSel, watched: block ? block.line + " to " + block.endLine : null, thrown, ran: ranHere, unsure })}</span>
              <span className="gut" title={ranHere ? undefined : "Select this line to watch it"}>
                {run && run.kind === "blk" && n >= first && n <= last && <span className={"path" + (n === first ? " start" : n === last ? " end" : "")} />}
                {thrown ? <span className="tri" aria-hidden="true" /> : ranHere && <span className={"pdot" + (hot ? " big" : "")} />}
                {skipped && <span className="nomark" aria-hidden="true" />}
                {starting.length === 1 && (
                  <button type="button" className={"ring " + kind(starting[0])} title={starting[0].createdBy ? "by " + starting[0].createdBy : undefined}
                    aria-label={"Open " + title(starting[0])} onClick={() => p.onOpenWatch(starting[0])} />
                )}
                {starting.length > 1 && <span className="count" title={starting.length + " watches start here"}>{starting.length}</span>}
              </span>
              <span className="num">{n}</span>
              <Highlight text={line.text} python={p.python} />
              {!below && chipRow}
              {line.range && <span className="chips"><span className="was">{line.range}</span></span>}
              {unsure && p.unsure && (
                <span className="tip" role="tooltip" onMouseDown={(e) => e.stopPropagation()}>
                  <b>{"Line " + n + ":"}</b>{" it has no mark. Lupa is not sure whether it ran in this run, because only line " + p.unsure.line + " is watched, so it says nothing. "}
                  {p.unsure.method && p.onWatchMethod && <button type="button" className="linkish" onClick={p.onWatchMethod}>Watch the whole method</button>}
                  {p.unsure.method && p.onWatchMethod && " to see it."}
                </span>
              )}
            </div>
            {below && <div className="under">{pathGut}<div className="body">{chipRow}</div></div>}
            {run && run.kind === "blk" && n === first && run.frames[0].vals.size > 0 && [...run.frames[0].vals].some(([k]) => k !== "this") && (
              <div className="under">{pathGut}<div className="body"><div className="vals"><span className="lbl">Coming in, before this block ran</span><VarTable vals={run.frames[0].vals} /></div></div></div>
            )}
            {expandedHere.length > 0 && (
              <div className="under">{pathGut}<div className="body"><div className="vals">{run && <span className="lbl">Values before line {n} ran.</span>}<VarTable vals={expandedHere} /></div></div></div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
