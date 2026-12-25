import type { Probe, Run } from "@lupa/core";
import { linesWithin, partialRuns, partialSentence, plural, state } from "@lupa/core";
import { compactValue } from "@lupa/core";
import { ago, lambdaTimes, lineList, valuesByLine } from "./describe";
import { AgentNotes, GoneNote, HiddenNote, RecordedNote, Stepper } from "./Inspector";
import type { Me } from "./lupa";

interface Props {
  probe: Probe;
  /** The server holds no events for this watch although it counted hits. */
  gone?: boolean;
  runs: Run[];
  /** How many events the server returned for this watch (fewer than its line hits means only part of the runs can be shown). */
  held?: number;
  /** The line hits the watch had when those events were read. */
  heldOf?: number;
  current: Run | null;
  className: string;
  me: Me;
  onPick(run: Run): void;
  fold?: React.ReactNode;
  /** How often each lambda line reported in the run on screen. */
  counts?: Map<number, number>;
  /** The source text of a line, when the file is known. */
  textOf?(line: number): string | undefined;
  /** Whether the watched block is a whole method. */
  scope?: "method" | "block";
}

/** "once", "4 times": how often a line ran in one run. A line in a loop reports each time. */
export const timesRan = (run: Run, line: number): string => {
  const n = run.frames.filter((f) => f.line === line && !f.lambda).length;
  return n <= 1 ? "once" : n.toLocaleString("en-GB") + " times";
};

const unpack = (name: string): string => name.replace(/^([a-z][\w$]*\.)+/, "");

/** The runs of a block watch, or the errors of an exception watch, one at a time. */
export function RunsPanel({ probe, gone, runs, held, heldOf, current, me, onPick, fold, counts, textOf, scope = "block" }: Props) {
  const block = probe.kind !== "exception" && probe.endLine > probe.line;
  // The runs are counted and remembered for the lists in ClassView, as soon as the events arrive, also while this panel is folded.
  const heading = block ? "Values" : "Errors seen";
  const head = <div className="ptitle"><h2>{heading}</h2>{fold}</div>;
  if (runs.length === 0 || !current) {
    const s = state(probe);
    return (
      <aside className="panel runs values">
        {head}
        {gone ? <GoneNote /> : <p className="note">{s.done && probe.hits === 0 ? "Nothing to show. " + s.text : probe.hits > 0 && !s.done ? "Loading what the watch captured…" : s.text}</p>}
        <HiddenNote /><RecordedNote me={me} />
      </aside>
    );
  }
  const index = runs.indexOf(current);
  const pick = (i: number) => onPick(runs[i]);

  if (block) {
    const rows = valuesByLine(current);
    const part = held !== undefined && partialRuns({ ...probe, hits: heldOf ?? probe.hits }, held) ? partialSentence(held, heldOf ?? probe.hits) : undefined;
    const inside = rows.some((r) => r.inside);
    const lambdas = textOf ? lambdaTimes(current, counts, textOf, probe.line, probe.endLine) : null;
    const groups = new Map<string, Run[]>();
    for (const run of runs) { const list = groups.get(run.key!) ?? []; list.push(run); groups.set(run.key!, list); }
    const label = (run: Run) => {
      const union = linesWithin(runs, run);
      const skipped = union.filter((n) => !run.path!.includes(n));
      return skipped.length === 0 ? (union.length === 1 ? "Line " + union[0] + " ran" : "All " + union.length + " lines ran") : (skipped.length === 1 ? "Line " : "Lines ") + skipped.join(", ").replace(/, (\d+)$/, " and $1") + " did not run";
    };
    const ordered = [...groups.values()].sort((a, b) => b.length - a.length);
    return (
      <aside className="panel runs values">
        {head}
        <Stepper noun="Run" index={index} count={runs.length} run={current} listed={probe.hits} partial={part} onMove={pick} />
        {groups.size > 1 && (
          <>
            <p className="note">{"Different ways through this " + scope + ":"}</p>
            {ordered.map((members) => {
              const here = members[0].key === current.key;
              const newest = members[members.length - 1];
              return (
                <div key={members[0].key} className={"route" + (here ? " here" : "")} aria-current={here}>
                  <span className="radio" aria-hidden="true" />
                  <div className="grow"><b>{label(members[0])}</b><span>{plural(members.length, "run") + (here ? ". This is the run you are looking at." : ".")}</span></div>
                  {!here && <button type="button" onClick={() => onPick(newest)}>Jump to newest</button>}
                </div>
              );
            })}
          </>
        )}
        {lambdas && (lambdas.ran.length > 0 || lambdas.never.length > 0) && (
          <section className="runtimes" aria-label="Ran how many times">
            <h3>Ran how many times</h3>
            <p className="note">
              {lambdas.ran.map((l, i) => "Line " + l.line + " ran " + (l.times === 1 ? "once" : l.times + " times") + (i === 0 ? " in this run." : ".")).join(" ")}
              {lambdas.ran.length > 0 && lambdas.never.length > 0 ? " " : ""}
              {lambdas.never.length > 0 && (lambdas.never.length === 1 ? "Line " : "Lines ") + lineList(lambdas.never) + " never ran."}
            </p>
          </section>
        )}
        <section className="byline" aria-label="Values by line">
          <h3>Values by line</h3>
          <p className="note">
            {inside ? "A value read inside a lambda says its line. The others are what the value was before that line ran."
              : (current.focal ? "Line " + current.focal.line + " ran " + timesRan(current, current.focal.line) + " in this run. " : "") + "Each value is what it was before that line ran."}
          </p>
          <AgentNotes probe={probe} />
          {rows.length === 0 ? <p className="note">No local variables were visible in this run.</p> : (
            <div className="vtab" role="table" aria-label="Values by line">
              <div className="vrow vhead" role="row"><span role="columnheader">Name</span><span role="columnheader">Value</span><span role="columnheader">Line it was read at</span></div>
              {rows.map((r, i) => (
                <div className="vrow" role="row" key={r.name + "/" + i}>
                  <span className="vk" role="cell">{r.name}</span>
                  <span className={"vv" + (r.value === "***" ? " masked" : r.value === "null" ? " nul" : "")} role="cell" title={r.value}>{compactValue(r.value)}</span>
                  <span className="vline" role="cell">{(r.inside ? "line " : "before line ") + r.line}</span>
                </div>
              ))}
            </div>
          )}
        </section>
        <HiddenNote /><RecordedNote me={me} />
      </aside>
    );
  }

  const same = runs.filter((r) => r.what === current.what);
  const newest = same[same.length - 1];
  const where = current.frames.map((f) => ({ name: unpack(f.where.split(":")[0]), line: f.line, vals: [...f.vals].filter(([k]) => k !== "this") }));
  return (
    <aside className="panel runs values">
      {head}
      <div className="errcard"><b>{unpack(current.what ?? "")}</b><span>{"Passed through " + plural(where.length, "place") + ", newest " + ago(newest.time) + "."}</span></div>
      <Stepper noun="Error" index={index} count={runs.length} run={current} listed={probe.hits} onMove={pick} />
      <div className="passed">
        <p className="note">The error passed through, in order. Last place last.</p>
        {where.map((w, i) => (
          <div key={w.name + w.line} className={"place" + (i === 0 ? " first" : "")}>
            <div><b className="mono">{w.name}</b><span className="muted">{"line " + w.line}</span></div>
            {w.vals.length > 0 && <div className="mono">{w.vals.map(([k, v]) => k + " = " + v).join(", ")}</div>}
          </div>
        ))}
      </div>
      <p className="note">Only methods of your own code are listed. Stack trace and causes are not available yet.</p>
      <HiddenNote /><RecordedNote me={me} />
    </aside>
  );
}
