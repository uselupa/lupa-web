import { useEffect, useState } from "react";
import type { Probe, Run } from "@lupa/core";
import { agentNotes, movedTo, asContainer, asObject, cutSentence, positionWords, state } from "@lupa/core";
import { api, type Me } from "./lupa";
import { ago, canon, span } from "./describe";
import { ValueTree, unchangedLeaves, type Compare } from "./ValueTree";

const plural = (count: number, one: string, many: string): string => count.toLocaleString("en-GB") + " " + (count === 1 ? one : many);

export const stamp = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? iso : d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }); };

/** What the server hides today, read once, for the note at the foot of every values panel. */
function useHidden(): { names: string[]; none: boolean } | null {
  const [rules, setRules] = useState<{ names: string[]; none: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    api.get<{ names?: string[]; bodyNames?: string[] }>("/settings/masking").then((r) => {
      if (!live) return;
      const names = Array.from(new Set((r.names ?? []).concat(r.bodyNames ?? [])));
      setRules({ names, none: names.length === 0 });
    }).catch(() => {});
    return () => { live = false; };
  }, []);
  return rules;
}

/** The note under the values: what is hidden on this server, true only for what Settings holds. */
export function HiddenNote() {
  const rules = useHidden();
  if (!rules || (!rules.none && rules.names.length === 0)) return null;
  return (
    <div className="hiddennote">
      <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4" y="9" width="12" height="8" rx="2" /><path d="M7 9V6a3 3 0 0 1 6 0v3" /></svg>
      {rules.none
        ? <span><b>Nothing is hidden on this server.</b> Choose what to hide in <a href="#/settings">Settings</a>.</span>
        : <span><b>Hidden:</b> names on the list, like {rules.names[0]}, show as ***. <a href="#/settings">Settings</a></span>}
    </div>
  );
}

/** A person who can only look: opening values is written to History, and the board says so under the hidden note. */
export function RecordedNote({ me }: { me: Me }) {
  return me.write ? null : <p className="note recorded">Opening values here is recorded in History.</p>;
}

/** What the agent itself says about the watch, for example that the class was built without -g, so its variables have no names. */
export function AgentNotes({ probe }: { probe: Probe }) {
  return <>{agentNotes(probe).map((text) => <p className="note agentnote" key={text}><b>From the agent:</b> {text}</p>)}</>;
}

type Noun = "Capture" | "Run" | "Error";

/** Earlier, Later and Newest, the line that says which one this is, and the sentences that say what an end means. */
export function Stepper({ noun, index, count, run, listed, partial, onMove, children }: {
  noun: Noun; index: number; count: number; run: Run; listed?: number; /** The one sentence that says only part of the runs can be shown. */ partial?: string; onMove(index: number): void; children?: React.ReactNode;
}) {
  const word = noun.toLowerCase();
  const last = count - 1;
  // `listed` is how many the server counted (captures, errors) or line hits (a block): the sentence names what was cut.
  const cut = listed !== undefined ? cutSentence(word as "capture" | "run" | "error", count, listed) : null;
  const what = noun === "Capture" ? "A capture is one time your code went through this line." : noun === "Run" ? "A run is one time your code went through this block." : "An error is one time something was thrown in this class.";
  return (
    <div className="stepper">
      <div className="stepbtns">
        <button type="button" className="stp" disabled={index <= 0} onClick={() => onMove(index - 1)}>
          {index > 0 && <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>}Earlier
        </button>
        <button type="button" className="stp" disabled={index >= last} onClick={() => onMove(index + 1)}>Later</button>
        <button type="button" className="stp" disabled={index >= last} onClick={() => onMove(last)}>Newest</button>
      </div>
      <p className="capline"><b>{positionWords(word as "capture" | "run" | "error", index, count) + (partial ? " held" : "")}</b>{" "}<span className="muted">{stamp(run.time) + (run.host ? " on host " + run.host : "")}</span></p>
      {count === 1 && <p className="note">{"There is only one " + word + " so far, so Earlier and Later are off."}</p>}
      {count > 1 && index === 0 && <p className="note">{"This is " + word + " 1, the oldest. There is nothing earlier."}</p>}
      {count > 1 && index === last && <p className="note">{"This is the newest " + word + ", so there is no later one. New ones show up here by themselves."}</p>}
      <p className="note what">{what + (partial ? "" : " " + noun + " 1 is the oldest" + (count > 1 ? ", " + word + " " + count.toLocaleString() + " is the newest." : "."))}</p>
      {run.cut && <p className="note cutnote">The watch reached its limit during this run, so the end of the run may be missing.</p>}
      {(partial || cut) && <p className="note cutnote">{partial ?? cut}</p>}
      {children}
    </div>
  );
}

/** The first later capture that holds a different value, and the name of the value that differs. */
function nextDiffering(runs: Run[], index: number): { run: Run; name: string } | null {
  const now = runs[index].frames[0].vals;
  for (let i = index + 1; i < runs.length; i++) {
    const later = runs[i].frames[0].vals;
    for (const name of new Set([...now.keys(), ...later.keys()])) if (name !== "this" && canon(now.get(name)) !== canon(later.get(name))) return { run: runs[i], name };
  }
  return null;
}

/** Shown in place of the values when the server answered with no events for a watch that counted hits. */
export function GoneNote() {
  return (
    <div className="gonenote" role="status">
      <p className="note"><b>The server no longer holds these values.</b></p>
      <p className="note">It keeps a limited number of events for all watches together, so the oldest ones are dropped first.</p>
    </div>
  );
}

interface Props {
  probe: Probe | null;
  /** The server holds no events for this watch although it counted hits. */
  gone?: boolean;
  runs: Run[];
  current: Run | null;
  me: Me;
  setStatus(text: string): void;
  onPick(run: Run): void;
  /** The name of the method that holds the watched line, when the outline is known. */
  methodName?: string | null;
  python?: boolean;
  fold?: React.ReactNode;
  /** Esc on the tree of values folds the panel away. */
  onClose?(): void;
}

/** The Values panel of a line watch: everything the chosen capture holds, one capture at a time. */
export function Inspector({ probe, gone, runs, current, me, setStatus, onPick, methodName, fold, onClose, python }: Props) {
  const hidden = useHidden();
  const [query, setQuery] = useState("");
  const [openAll, setOpenAll] = useState<{ n: number; open: boolean } | null>(null);
  // "Show only what changed": the capture on screen against the previous one, the one the person came from, or the newest.
  const [changesOnly, setChangesOnly] = useState(false);
  const [against, setAgainst] = useState<"previous" | "came" | "newest">("previous");
  const [showSame, setShowSame] = useState(false);
  const [trail, setTrail] = useState<{ now: string | null; from: string | null }>({ now: null, from: null });
  const nowId = current ? current.id : null;
  useEffect(() => { setTrail((t) => (t.now === nowId ? t : { now: nowId, from: t.now })); }, [nowId]);
  const head = <div className="ptitle"><h2>Values</h2>{fold}</div>;

  if (!probe) {
    return (
      <aside className="panel runs inspector values">
        {head}
        <p className="note">Nothing to show yet. After you start a watch, the values from each run of your code appear here, one run at a time.</p>
        <div className="sample"><p>When values arrive you will see:</p><p>the name, the value, and where in the code it was set.</p></div>
        <HiddenNote /><RecordedNote me={me} />
      </aside>
    );
  }
  if (runs.length === 0 || !current) {
    const s = state(probe);
    const waiting = !s.done && probe.hits === 0;
    const length = probe.ttl ?? Math.max(1, Math.round((new Date(probe.expiresAt).getTime() - Date.now()) / 1000));
    const line = movedTo(probe) ?? probe.line;
    const where = methodName ? methodName : "this code";
    return (
      <aside className="panel runs inspector values">
        {head}
        {waiting ? (
          <>
            <p className="waitline"><span className="wdot wait" aria-hidden="true" />No runs yet. This fills in by itself, no refresh.</p>
            <AgentNotes probe={probe} />
            <h3>Why it can take a while</h3>
            <div className="reason"><b>{"Nothing has reached line " + line + " yet"}</b><span>{"Line " + line + " only runs when something calls " + where + ". Use your application so it runs."}</span></div>
            <div className="reason"><b>{where + " may be running right now"}</b><span>{"It has not reached line " + line + " yet. Wait a moment."}</span></div>
            {probe.when && <div className="reason"><b>You set a condition and it has not been true</b><span>{"The condition is " + probe.when + ". Press Stop, then watch again without the condition."}</span></div>}
            <p className="note">{"If nothing runs it for " + span(length) + ", the watch ends by itself."}</p>
          </>
        ) : gone ? <GoneNote />
        : probe.hits > 0 && !s.done
          ? <p className="note">Loading what the watch captured…</p>
          : <p className="note">{s.done && probe.hits === 0 ? "Nothing to show. " + s.text : s.text}</p>}
        <HiddenNote /><RecordedNote me={me} />
      </aside>
    );
  }

  const index = runs.indexOf(current);
  const differs = runs.length > 1 ? nextDiffering(runs, index) : null;
  const newest = index === runs.length - 1;
  const frame = current.frames[0];
  const nested = [...frame.vals].some(([k, v]) => k !== "this" && Boolean(asObject(v) || asContainer(v))) || frame.vals.has("this");
  const many = nested || frame.vals.size > 8;
  // The switch is drawn on the Values-changes board only: a capture whose objects hold other objects, where the previous capture held something different.
  const nestedObjects = (value: string): boolean => { const o = asObject(value); const c = o ? null : asContainer(value); return Boolean((o && o.fields.some(([, v]) => asObject(v) || asContainer(v))) || (c && c.items.some(([, v]) => asObject(v) || asContainer(v)))); };
  const before = index > 0 ? runs[index - 1].frames[0].vals : null;
  const canCompare = changesOnly || Boolean(before && [...frame.vals].some(([k, v]) => nestedObjects(v) && canon(before.get(k)) !== canon(v)));
  const fromIndex = trail.from ? runs.findIndex((r) => r.id === trail.from) : -1;
  const refIndex = against === "previous" ? index - 1 : against === "newest" ? runs.length - 1 : fromIndex >= 0 ? fromIndex : index - 1;
  const refRun = refIndex >= 0 && refIndex !== index ? runs[refIndex] : null;
  const compare: Compare | null = changesOnly && refRun ? { before: new Map([...refRun.frames[0].vals].map(([k, v]) => [k, String(v)])), word: "run " + (refIndex + 1), showSame } : null;
  const unchanged = compare ? unchangedLeaves([...frame.vals].map(([k, v]) => [k, String(v)] as [string, string]), compare.before) : [];
  return (
    <aside className="panel runs inspector values">
      {head}
      <Stepper noun="Capture" index={index} count={runs.length} run={current} listed={probe.hits} onMove={(i) => onPick(runs[i])}>
        <AgentNotes probe={probe} />
        {current.request && <p className="cause">{"Caused by request " + current.request.method + " " + current.request.path + ", " + ago(current.request.time)}</p>}
        {runs.length > 1 && (
          <p className="nextrow">
            <button type="button" className="stp" disabled={!differs} onClick={() => differs && onPick(differs.run)}>
              {differs ? "Next run where " + differs.name + " differs" : "No later run differs"}
            </button>
          </p>
        )}
        <p className="follow">
          {newest ? <><span className="fdot on" aria-hidden="true" />Following the newest capture.</> : (
            <><span className="fdot" aria-hidden="true" />Not following the newest capture. <button type="button" className="linkish" onClick={() => onPick(runs[runs.length - 1])}>Follow newest</button></>
          )}
        </p>
      </Stepper>
      {many && (
        <div className="ttools">
          <input className="tsearch" type="search" placeholder="Find a variable or a value" aria-label="Find a variable or a value" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button type="button" className="small" onClick={() => setOpenAll((c) => ({ n: (c?.n ?? 0) + 1, open: true }))}>Open all</button>
          <button type="button" className="small" onClick={() => setOpenAll((c) => ({ n: (c?.n ?? 0) + 1, open: false }))}>Close all</button>
        </div>
      )}
      {canCompare && <div className="cmpbar">
        <div className="cmpswitch">
          <button type="button" role="switch" aria-label="Show only what changed" aria-checked={changesOnly} onClick={() => { setChangesOnly(!changesOnly); setShowSame(false); }}><i aria-hidden="true" /></button>
          <span>Show only what changed</span>
        </div>
        {!changesOnly && <p className="note">Off: every value shows, with no mark.</p>}
        {changesOnly && (
          <>
            <div className="cmpwith"><span className="note">Compare with</span>
              <div className="seg" role="radiogroup" aria-label="Compare with">
                {([["previous", "previous run"], ["came", "run you came from"], ["newest", "newest"]] as const).map(([key, text]) => (
                  <button key={key} type="button" role="radio" aria-checked={against === key} className={against === key ? "on" : ""} onClick={() => { setAgainst(key); setShowSame(false); }}>{text}</button>
                ))}
              </div>
            </div>
            <p className="note">
              {(fromIndex >= 0 && Math.abs(fromIndex - index) > 1 ? "Jump from run " + (fromIndex + 1) + " to run " + (index + 1) + ": " : "Run " + (index + 1) + ": ")
                + (index > 0 ? "previous run is run " + index : "there is no run before it") + (fromIndex >= 0 && fromIndex !== index ? ", run you came from is run " + (fromIndex + 1) : "") + "."}
            </p>
            {!refRun && <p className="note">{refIndex < 0 ? "Run 1 has nothing before it, so nothing is compared." : "This is the newest run, so there is nothing newer to compare it with."}</p>}
            {refRun && <p className="note legendline"><span className="was">was <s>2</s></span> the old value, struck through.</p>}
          </>
        )}
      </div>}
      {!nested && <div className="thead2" aria-hidden="true"><span>Name</span><span>Value</span></div>}
      <ValueTree python={python} rootId={probe.id + "/" + current.id} vals={[...frame.vals]} query={query} me={me} setStatus={setStatus} command={openAll} hiddenNames={hidden?.names ?? []} kept onClose={onClose} compare={compare} />
      {compare && unchanged.length > 0 && !showSame && (
        <p className="note">{plural(unchanged.length, "unchanged value is", "unchanged values are") + " hidden: " + unchanged.slice(0, 4).join(", ") + (unchanged.length > 4 ? " and more" : "") + ". "}<button type="button" className="linkish" onClick={() => setShowSame(true)}>Show</button></p>
      )}
      <p className="note">{"Values before line " + frame.line + " ran."}</p>
      <HiddenNote /><RecordedNote me={me} />
    </aside>
  );
}
