import { useEffect, useState } from "react";
import type { Probe } from "@lupa/core";
import { kind, state } from "@lupa/core";
import { shortClass } from "@lupa/core";
import { Finder } from "./Finder";
import { OffButton } from "./ReadOnly";
import { lastOpened } from "./recent";
import { Wrapped } from "./names";
import { watchPhrase } from "./describe";
import { mem } from "./lupa";
import type { Shared } from "./shared";
import type { Me } from "./lupa";

export { recentClasses, remember } from "./recent";

/** Every class this person could pick up: the ones opened lately, then the ones they watch (newest first), without repeats. */
function pickable(app: string, probes: Probe[], me: string): string[] {
  let list: string[] = [];
  try { list = JSON.parse(mem.get("lupa.recent." + app) || "[]"); } catch { list = []; }
  for (const p of probes.filter((q) => q.app === app && q.createdBy === me).reverse()) if (!list.includes(p.class)) list.push(p.class);
  return list;
}

interface Props {
  /** True once the first answer about connected programs has arrived. */
  loaded?: boolean;
  shared: Shared;
  app: string;
  probes: Probe[];
  me: Me;
  onOpen(className: string, watchId: string | null): void;
  /** Kept for the screens that open it from here; Home itself links to the places through shared.go. */
  onAll?(): void;
  onRequests?(): void;
  onStop?(probe: Probe): void;
}

const STEPS = [
  "Open a class and click a line, or drag over a block.",
  "Use your application so that code runs.",
  "The values show up next to the code. Nothing in your app is changed or restarted."
];

/** The same three steps for a person who can only look: nothing here asks them to do what they cannot do. */
const LOOK_STEPS = [
  "Open a class that somebody watches. All watches lists them.",
  "Step through the runs to see the values each one had.",
  "To start a watch yourself, ask an administrator for the role Can look and change watches."
];
const NO_CONNECT = "You can only look, so connecting is off. Ask an administrator for the role Can look and change watches.";

const SAYS: Record<string, string> = { capturing: "has values", waiting: "is waiting for your code to run", ready: "is ready, nothing has run through it yet", problem: "has a problem", finished: "is finished" };

/** "Your watch on line 49 has values." for the newest watch this person has on the class, or "" when they have none. */
const byStart = (a: Probe, b: Probe) => (Date.parse(a.createdAt ?? "") || 0) - (Date.parse(b.createdAt ?? "") || 0) || a.id.localeCompare(b.id, undefined, { numeric: true });

function watchSentence(probes: Probe[], app: string, className: string, me: string): string {
  const own = probes.filter((p) => p.app === app && p.class === className && p.createdBy === me).sort(byStart);
  const p = own[own.length - 1];
  if (!p) return "";
  const where = p.kind === "exception" ? "Your error watch" : p.label ? "Your watch on what comes into " + p.label : kind(p) === "blk" ? "Your watch on lines " + p.line + " to " + p.endLine : "Your watch on line " + p.line;
  return where + " " + (SAYS[state(p).key] ?? "is set") + ".";
}

const arrow = <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12M11 5l5 5-5 5" /></svg>;

export function Home({ loaded, shared, app, probes, me, onOpen }: Props) {
  // The list of programs is empty until the first answer arrives; "Connect a program to start" is shown only once it has stayed empty.
  const firstRun = shared.apps.length === 0;
  if (firstRun && !loaded) return <div className="home" aria-busy="true" />;
  if (firstRun) {
    return (
      <div className="home firstrun">
        <section className="hero">
          <h1>Connect a program <span>to start</span></h1>
          <p className="lead">Lupa watches a program that is already running. Watching changes nothing in your program. A Java program that is already running is joined with no restart. A Python program, or a program you start new, is started once with lupa run.</p>
          <div className="herorow">{me.write ? <button type="button" className="primary" onClick={() => shared.go({ name: "connect" })}>Connect a program</button> : <p>{NO_CONNECT}</p>}</div>
        </section>
        <section className="card"><div className="dashnote">No program is connected yet, so there are no classes and no watches to show. They appear on the left as soon as you connect one.</div></section>
      </div>
    );
  }
  const every = pickable(app, probes, me.name);
  const names = every.slice(0, 3);
  // The same watches and the same words as the top of the rail.
  const mineWatches = probes.filter((p) => p.app === app && (!me.write || p.createdBy === me.name));
  const mineCount = mineWatches.length;
  const opened = lastOpened(app);
  return (
    <div className="home">
      <section className="hero">
        <h1>Which class do you <span>suspect?</span></h1>
        <Finder {...shared} variant="big" slash />
        <div className="herorow">
          <p>{me.write ? "Lupa opens the real source. You pick lines. No new build and no restart." : "Lupa opens the real source and shows what others captured. " + NO_CONNECT}</p>
          {me.write ? <button type="button" onClick={() => shared.go({ name: "connect" })}>+ Connect another program</button> : <OffButton reason={NO_CONNECT}>+ Connect another program</OffButton>}
        </div>
      </section>
      <div className="homecards">
        <section className="card pickup">
          <h2>Pick up where you left off</h2>
          {names.length === 0 && <div className="dashnote">Nothing opened yet. Search for a class above to open it.</div>}
          {names.map((name) => {
            const sentence = (name === opened ? "Last opened. " : "") + (watchSentence(probes, app, name, me.name) || (name === opened ? "" : "You have no watch on it yet."));
            const watch = probes.filter((p) => p.app === app && p.class === name).sort(byStart);
            const own = watch.filter((p) => p.createdBy === me.name).pop() ?? watch.pop();
            return (
              <button type="button" key={name} className="pick" aria-label={name + ". " + sentence.trim()} onClick={() => onOpen(name, own ? own.id : null)}>
                <span className="grow"><b><Wrapped name={shortClass(name)} /></b><span className="mono">{name}</span><span className="said">{sentence.trim()}</span></span>
                {arrow}
              </button>
            );
          })}
          {mineCount > 0 && <p className="pickmore">{watchPhrase(mineWatches) + " in " + app + "."}</p>}
          {every.length > names.length && <p className="pickmore">{names.length + " of " + every.length.toLocaleString("en-GB") + " classes. Open the rail for the rest."}</p>}
        </section>
        <section className="card how">
          <h2>{me.write ? "How a watch works" : "What you can do here"}</h2>
          <ol>{(me.write ? STEPS : LOOK_STEPS).map((s) => <li key={s}>{s}</li>)}</ol>
        </section>
      </div>
    </div>
  );
}
