import { useEffect, useMemo, useRef, useState } from "react";
import { asContainer, asObject, shortType } from "@lupa/core";
import { api, type Me } from "./lupa";
import { canon } from "./describe";
import { ConfirmBox } from "./ConfirmBox";
import { OffButton } from "./ReadOnly";

interface Shared { me: Me; setStatus(text: string): void }

const matchesAll = (hay: string, words: string[]) => words.every((w) => hay.includes(w));

/** Does this value, or anything inside it, contain every word? */
function contains(name: string, value: string, words: string[]): boolean {
  if (matchesAll((name + " " + value).toLowerCase(), words)) return true;
  const kids = kidsOf(value);
  return Boolean(kids && kids.items.some(([n, v]) => contains(n, v, words)));
}

const plural = (count: number, one: string, many: string) => count.toLocaleString("en-GB") + " " + (count === 1 ? one : many);
const moreCount = (more: string | boolean): number => { const m = typeof more === "string" ? /(\d+)\s+more/.exec(more) : null; return m ? Number(m[1]) : 0; };

function kidsOf(text: string) {
  const object = asObject(text);
  const box = object ? null : asContainer(text);
  if (object) {
    const left = moreCount(object.more);
    return { items: object.fields, more: object.more, type: object.type, noun: "field", left,
      count: left > 0 ? plural(object.fields.length + left, "field", "fields") + ", " + object.fields.length + " shown" : plural(object.fields.length, "field", "fields") + (object.more ? "+" : "") };
  }
  if (box) {
    const noun = box.map ? "entry" : "item";
    return { items: box.items, more: box.more, type: box.type, noun, left: Math.max(0, box.size - box.items.length),
      count: box.map ? plural(box.size, "entry", "entries") : plural(box.size, "item", "items") };
  }
  return null;
}

/** What the text of a value looks like. Lupa only ever holds one line of text per value, so this is a guess. */
export function guess(value: string): string {
  if (value === "***") return "";
  if (value === "null" || value === "None") return "no value";
  if (value === '""') return "empty text";
  if (/^".*"$/s.test(value)) return "guess: text";
  if (/^-?\d+\.\d+([eE][-+]?\d+)?$/.test(value)) return "decimal number";
  if (/^-?\d+([eE][-+]?\d+)?$/.test(value)) return "guess: number";
  if (/^(true|false|True|False)$/.test(value)) return "yes or no";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return "date, zone";
  if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(value)) return "date";
  if (/^[A-Z][A-Z0-9_]+$/.test(value)) return "one of a fixed set";
  if (/^[^\s\d"'{}\[\]()]$/.test(value)) return "one character";
  return "";
}

/** A value Lupa did not or could not show whole, said in a word and a sentence, the way the Values-limits board draws them. All of it is read off the text the agent wrote. */
interface Flag { word: string; tone: "cut" | "hidden" | "depth" | "unread" | "retry"; note?: string; link?: boolean }
export function flagOf(name: string, value: string, hiddenNames: string[], python = false): Flag | null {
  if (value === "***") {
    const listed = hiddenNames.some((n) => n.toLowerCase() === name.toLowerCase());
    return { word: "hidden", tone: "hidden", link: true, note: listed ? "The name " + name + " is on the hidden names list. " : "A rule in Settings hides this value. " };
  }
  if (/^[\w$.]+\(not read\)$/.test(value)) return { word: "never read", tone: "unread", note: "This is a type of your own code. Reading it could run your code, for example a database query, so Lupa never opens it." };
  if (value === "<unreadable>" || /^[\w$.]+\(unreadable\)$/.test(value)) return { word: "never read", tone: "unread", note: "Java does not allow Lupa to look inside it." };
  if (value === "<changed while it was read>") return { word: "try the next run", tone: "retry", note: "Another thread was changing it. Not permanent." };
  if (/^[A-Za-z_$][\w$]*@[0-9a-f]{1,8}$/.test(value)) return { word: "depth limit", tone: "depth" };
  const text = /^"([\s\S]*)\.\.\."$/.exec(value);
  if (text) {
    // Python slices Unicode code points; Java and JavaScript use UTF-16 code units.
    const length = python ? Array.from(text[1]).length : text[1].length;
    if (length === 200 || (!python && length === 2000)) {
      const watchLimit = !python && length === 200 ? " On a watch you set the cut comes at 2,000." : "";
      return { word: "cut after " + length.toLocaleString("en-GB") + " characters", tone: "cut", note: "Lupa does not know how long the whole text was." + watchLimit };
    }
  }
  return null;
}

function HideButton({ name, me, setStatus, onHead }: { name: string; me: Me; setStatus(text: string): void; onHead?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  if (name === "this" || /^\d+$/.test(name)) return null;
  if (!me.write) return <OffButton className={"thide" + (onHead ? " onhead" : "")} label={"Hide " + name + ", off"} reason="Hiding a name needs the role Can look and change watches.">Hide</OffButton>;
  if (!me.allApplications) return null;
  const hide = async () => {
    setSaving(true); setFailed(false);
    try {
      const rules = await api.get<{ names: string[]; bodyNames: string[]; showOnly: unknown }>("/settings/masking");
      const names = Array.from(new Set(rules.names.concat(name)));
      const body = Array.from(new Set(rules.bodyNames.concat(name)));
      await api.send("/settings/masking", "POST", { names, bodyNames: body, showOnly: rules.showOnly });
      setAsking(false);
      setStatus("\"" + name + "\" is hidden from now on.");
    } catch { setFailed(true); }
    setSaving(false);
  };
  return (
    <>
      <button type="button" className={"thide" + (onHead ? " onhead" : "")} title="Hide this name from now on" aria-label={"Hide " + name} onClick={() => { setFailed(false); setAsking(true); }}>Hide</button>
      {asking && (
        <ConfirmBox title={"Hide every value called \"" + name + "\"?"} keepLabel="Keep showing it" confirmLabel={failed ? "Try again" : "Hide it everywhere"} busy={saving} busyLabel="Hiding..."
          error={failed ? "Could not save. Nothing was hidden. Check the server and try again." : undefined} onKeep={() => setAsking(false)} onConfirm={hide}>
          {"Every variable or field called \"" + name + "\" shows as *** in new captures, in every application. Earlier captures keep what they held. You can take the name off again in Settings."}
        </ConfirmBox>
      )}
    </>
  );
}

/** Copies what Lupa read, or the path that reaches it, and says so. The copy is what Lupa holds, which is cut when the value was cut. */
function CopyButtons({ value, expr, setStatus, head }: { value: string; expr: string; setStatus(text: string): void; head?: boolean }) {
  const copy = (what: string, text: string) => {
    const done = () => setStatus("Copied " + what + ".");
    try { navigator.clipboard.writeText(text).then(done, () => setStatus("The browser did not allow copying.")); } catch { setStatus("The browser did not allow copying."); }
  };
  return (
    <span className={"tcopy" + (head ? " onhead" : "")}>
      <button type="button" className="small" onClick={() => copy("the value", value)}>Copy value</button>
      <button type="button" className="small" onClick={() => copy("the path " + expr, expr)}>Copy path</button>
    </span>
  );
}

/** Comparing a capture with another: the values the other one held, by name, and what to call it ("run 1"). */
export interface Compare { before: Map<string, string>; word: string; showSame: boolean }

const kidMap = (text: string | undefined): Map<string, string> | null => { const k = text === undefined ? null : kidsOf(text); return k ? new Map(k.items) : null; };

/** The unchanged values that "Show only what changed" leaves out, by name. An unchanged object is shown as one line, so it is not counted. */
export function unchangedLeaves(vals: Iterable<[string, string]>, before: Map<string, string>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [name, value] of vals) {
    if (name === "this" && !prefix && !before.has("this")) continue;
    const old = before.get(name);
    if (old !== undefined && canon(old) === canon(value)) { if (!kidsOf(value)) out.push(prefix + name); continue; }
    const kids = kidsOf(value);
    const kidsBefore = kidMap(old);
    if (kids && kidsBefore) out.push(...unchangedLeaves(kids.items, kidsBefore, prefix + name + "."));
  }
  return out;
}

interface NodeProps extends Shared {
  path: string; name: string; value: string; depth: number; words: string[]; opened: Set<string>; toggle(path: string): void;
  withGuess: boolean; expr: string; hiddenNames: string[]; kept: boolean; python: boolean;
  /** What this value held in the capture it is compared with; undefined when it did not exist there. Only set while comparing. */
  before?: string; compare?: Compare | null;
}

const subExpr = (parent: string, key: string): string => /^\[\d+\]$/.test(key) ? parent + key : /^[A-Za-z_$][\w$]*$/.test(key) ? parent + "." + key : parent + "[" + key + "]";

function Node({ path, name, value, depth, words, opened, toggle, me, setStatus, withGuess, expr, hiddenNames, kept, before, compare, python }: NodeProps) {
  const kids = kidsOf(value);
  const [peek, setPeek] = useState(false);
  const comparing = Boolean(compare);
  const changed = comparing ? before === undefined || canon(before) !== canon(value) : false;
  if (!kids) {
    if (words.length && !matchesAll((name + " " + value).toLowerCase(), words)) return null;
    if (comparing && !changed && !compare!.showSame) return null;
    const flag = flagOf(name, value, hiddenNames, python);
    return (
      <div className={"trow" + (depth === 0 ? " lead" : "") + (changed ? " changed" : "")} data-vrow="" tabIndex={-1}>
        <span className="vk">{name}</span>
        <span className={"vv" + (value === "***" ? " masked" : value === "null" || value === "None" ? " nul" : "")} aria-label={value === "***" ? "Hidden value" : undefined} title={value === "***" ? "Hidden: its name is on the hidden list" : undefined}>
          {value}{flag && <span className={"vflag " + flag.tone}>{flag.word}</span>}
          {changed && before !== undefined && <span className="was">{"was "}<s>{before}</s></span>}
        </span>
        {(depth > 0 || withGuess) && guess(value) && !flag && <span className="vguess">{guess(value)}</span>}
        {flag && flag.note !== undefined && <span className="vnote">{flag.note}{flag.link && <a href="#/settings">Change the list in Settings.</a>}</span>}
        <span className="tact">
          <CopyButtons value={value} expr={expr} setStatus={setStatus} />
          {value !== "***" && <HideButton name={name} me={me} setStatus={setStatus} />}
        </span>
      </div>
    );
  }
  if (words.length && !contains(name, value, words)) return null;
  const same = comparing && !changed;
  const beforeKids = comparing && changed ? kidMap(before) : null;
  const changedKids = beforeKids ? kids.items.filter(([n, v]) => canon(beforeKids.get(n)) !== canon(v) || !beforeKids.has(n)).length : 0;
  const open = same ? peek : words.length ? true : opened.has(path);
  const label = same ? "same as " + compare!.word : beforeKids ? kids.count.replace(/ shown$/, "").replace(/, \d+$/, "") + ", " + changedKids + " changed" : kids.count;
  const first = kids.items.find(([, v]) => !kidsOf(v));
  const preview = !open && !asContainer(value) && first ? "{ " + first[0] + "=" + (first[1].length > 24 ? first[1].slice(0, 24) + "…" : first[1]) + (kids.items.length > 1 || kids.left > 0 ? ", …" : "") + " }" : "";
  return (
    <div className={"tn" + (open ? " open" : "")}>
      <button type="button" className={"thead" + (changedKids > 0 ? " changed" : "")} aria-expanded={open} onClick={() => (same ? setPeek(!peek) : toggle(path))} data-vrow="" data-path={path}>
        <span className="caret" aria-hidden="true">▸</span><span className="vk">{name}</span><span className="ttype">{shortType(kids.type)}</span>
        {preview && <span className="vpre">{preview}</span>}
        <small className="tcount">{label}</small>
      </button>
      <div className="tbody">
        {kids.items.map(([n, v]) => <Node key={n} path={path + "/" + n} name={n} value={v} depth={depth + 1} words={words} opened={opened} toggle={toggle} me={me} setStatus={setStatus} withGuess={true} expr={subExpr(expr, n)} hiddenNames={hiddenNames} kept={kept} python={python}
          compare={beforeKids ? compare : null} before={beforeKids ? beforeKids.get(n) : undefined} />)}
        {kids.more && (
          <div className="tmore">
            {kids.more === true && /\.\.\.$/.test(value) && (value.length === 503 || value.length === 30003) && <span className="vflag cut">{"cut after " + (value.length - 3).toLocaleString("en-GB") + " characters"}</span>}
            {kids.left > 0 && kids.noun === "item" && kept ? "First " + kids.items.length.toLocaleString("en-GB") + " kept, " + kids.left.toLocaleString("en-GB") + " more items not shown."
              : kids.left > 0 ? kids.left.toLocaleString("en-GB") + " more " + kids.noun + "s not shown." + (kids.noun === "item" ? " Lupa cannot read more of this list. Set a watch on one item to read it." : "")
              : kids.more === true ? "Fields after this point were not read." : String(kids.more).replace(/^\+/, "") + " not shown"}
          </div>
        )}
        {kids.items.length === 0 && !kids.more && <div className="tmore">empty</div>}
      </div>
      <span className="tact onhead">
        <CopyButtons value={value} expr={expr} setStatus={setStatus} head />
        <HideButton name={name} me={me} setStatus={setStatus} onHead />
      </span>
    </div>
  );
}

/** Everything a capture holds, as a tree. A small object opens by itself the first time it is seen. */
export function ValueTree({ rootId, vals, query, me, setStatus, command, hiddenNames = [], kept = true, onClose, compare = null, python = false }: {
  rootId: string; vals: [string, string][]; query: string; me: Me; setStatus(text: string): void; command: { n: number; open: boolean } | null;
  /** The names on the server's hidden list, to say why a value shows as ***. */
  hiddenNames?: string[];
  /** The capture comes from a watch the person set, which keeps more of a long list than an automatic one. */
  kept?: boolean;
  /** Esc on the tree. */
  onClose?(): void;
  /** Show what changed since another capture, and leave out what did not. */
  compare?: Compare | null;
  /** Python captures clip text by Unicode code point. */
  python?: boolean;
}) {
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const [seen] = useState<Set<string>>(() => new Set());
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const ordered = useMemo(() => vals.filter(([n]) => n !== "this").concat(vals.filter(([n]) => n === "this")), [vals]);
  const effective = useMemo(() => {
    const next = new Set(opened);
    for (const [name, value] of ordered) {
      const key = rootId + "/" + name;
      const kids = kidsOf(String(value));
      if (kids && !seen.has(key)) { seen.add(key); if (kids.items.length <= 12) next.add(key); }
    }
    return next;
  }, [opened, ordered, rootId, seen]);
  useEffect(() => {
    if (!command) return;
    const next = new Set<string>();
    const walk = (path: string, value: string) => {
      const kids = kidsOf(value);
      if (!kids) return;
      if (command.open) next.add(path);
      for (const [n, v] of kids.items) walk(path + "/" + n, v);
    };
    for (const [name, value] of ordered) walk(rootId + "/" + name, String(value));
    setOpened(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command?.n]);
  const toggle = (path: string) => setOpened(() => { const next = new Set(effective); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  const box = useRef<HTMLDivElement | null>(null);
  /** Up and Down move between rows, Right opens a row, Left closes it (or goes to the row above it), Esc closes the panel. */
  const onKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // Tab from the head of an object goes to its Copy and Hide buttons. They are drawn only while the head or they have the focus, and the
    // browser would find them hidden at the moment the head loses the focus, so the focus is handed over here and the buttons are kept drawn.
    if (event.key === "Tab" && !event.shiftKey && target.classList.contains("thead")) {
      const act = target.parentElement?.querySelector<HTMLElement>(":scope > .tact");
      const first = act?.querySelector<HTMLElement>("button");
      if (act && first) {
        event.preventDefault();
        act.style.display = "flex";
        act.addEventListener("focusout", (out) => { if (!act.contains(out.relatedTarget as Node | null)) act.style.display = ""; });
        first.focus();
        return;
      }
    }
    if (target.closest("input, textarea, select, .tact")) return;
    const rows = [...(box.current?.querySelectorAll<HTMLElement>("[data-vrow]") ?? [])].filter((r) => r.offsetParent !== null);
    const at = rows.indexOf(target.closest<HTMLElement>("[data-vrow]") as HTMLElement);
    if (event.key === "Escape") { if (onClose) { event.preventDefault(); onClose(); } return; }
    if (at < 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const head = rows[at];
      const path = head.dataset.path;
      if (!path) return;
      event.preventDefault();
      const isOpen = head.getAttribute("aria-expanded") === "true";
      if ((event.key === "ArrowRight") !== isOpen) head.click();
    }
  };
  if (ordered.length === 0) return <div className="tree"><div className="empty">No local variables here.</div></div>;
  const withGuess = ordered.some(([, value]) => kidsOf(String(value)));
  return (
    <div ref={box} className={"tree" + (withGuess ? "" : " flat")} onKeyDown={onKey}>
      {ordered.map(([name, value]) => (
        <Node key={name} path={rootId + "/" + name} name={name} value={String(value)} depth={0} words={words} opened={effective} toggle={toggle} me={me} setStatus={setStatus} withGuess={withGuess} expr={name} hiddenNames={hiddenNames} kept={kept} python={python}
          compare={compare} before={compare ? compare.before.get(name) : undefined} />
      ))}
    </div>
  );
}
