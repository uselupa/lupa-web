import { useRef, useState, type FormEvent } from "react";
import { api } from "./lupa";

export interface Rules { names: string[]; bodyNames: string[]; showOnly?: unknown; shapes: Record<string, boolean>; defaults: { names: string[]; bodyNames: string[]; shapes: Record<string, boolean> } }
const merged = (rules: { names: string[]; bodyNames: string[] }) => Array.from(new Set(rules.names.concat(rules.bodyNames)));

/** The six shapes the server can hide, in the board's order (two columns, left to right). */
const SHAPES: [string, string][] = [
  ["email", "E-mail addresses"], ["phone", "Phone numbers"], ["card", "Payment card numbers"], ["iban", "Bank account numbers (IBAN)"],
  ["token", "Web tokens and Bearer or Basic credentials"], ["urlLogin", "Name and password inside a web address"]
];

const same = (a: string[], b: string[]) => a.length === b.length && a.every((item, i) => item === b[i]);

function ListEditor({ admin, items, onChange }: { admin: boolean; items: string[]; onChange(next: string[]): void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="listed st-listed">
      <h3>Hidden names</h3>
      {items.length === 0 ? <p className="st-none">Nothing in this list.</p> : (
        <div className="chips">
          {items.map((name) => (
            <span className="chip" key={name}>{name}
              {admin && <button type="button" className="chipx" aria-label={"Remove " + name} onClick={() => onChange(items.filter((item) => item !== name))}>×</button>}
            </span>
          ))}
        </div>
      )}
      {admin && (
        <form className="addrow st-add" noValidate onSubmit={(event: FormEvent) => {
          event.preventDefault();
          const typed = text.split(",").map((part) => part.trim()).filter(Boolean);
          if (typed.length === 0) { setError("Type a name to hide first, for example salary."); input.current?.focus(); return; }
          const already = typed.filter((part) => items.some((item) => item.toLowerCase() === part.toLowerCase()));
          const added = typed.filter((part) => !already.includes(part));
          if (already.length) { setError(already.join(", ") + (already.length === 1 ? " is" : " are") + " already in the list."); if (added.length === 0) { input.current?.focus(); return; } }
          else setError("");
          if (added.length) onChange(items.concat(added));
          setText("");
          input.current?.focus();
        }}>
          <div className="st-field">
            <input ref={input} placeholder="password, salary, passport number" aria-label="Hidden names" autoComplete="off" value={text}
              aria-invalid={error ? true : undefined} aria-describedby={error ? "mask-error" : undefined} className={error ? "bad" : ""}
              onChange={(e) => { setText(e.target.value); if (error) setError(""); }} />
            {error && <p className="st-error" id="mask-error" role="alert">{error}</p>}
          </div>
          <button type="submit">Add</button>
        </form>
      )}
    </div>
  );
}

export function SettingsMasking({ admin, rules, failure, onRules }: { admin: boolean; rules: Rules | null; failure: string; onRules(rules: Rules): void }) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const [note, setNote] = useState("");
  const [bad, setBad] = useState(false);
  const [saving, setSaving] = useState(false);
  const names = rules ? draft ?? merged(rules) : [];
  // This server hides by name only: the shapes are sent back exactly as the server has them, so Save never pretends to change them.
  const dirty = Boolean(rules) && draft !== null && !same(draft, merged(rules!));
  const changed = (text = "Not saved yet.") => { setNote(text); setBad(false); };

  return (
    <>
      <section className="ac-card setpart" aria-label="What is hidden">
        <h2>What is hidden</h2>
        <p className="st-lead">A value whose name contains one of these shows as *** everywhere: variables, fields, headers and request bodies, for every connected application. Only the names in this list are hidden; a value under any other name is shown, whatever it looks like. Short names (under 5 letters) must match a whole word: "pin" hides user_pin, not shipping.</p>
        {!rules ? <div className="ac-none">{failure || "Loading…"}</div> : (
          <>
            <ListEditor admin={admin} items={names} onChange={(next) => { setDraft(next); changed(); }} />
            {admin && (
              <>
                <div className="saverow st-save">
                  <button type="button" className="st-savebtn" id="mask-save" disabled={!dirty || saving} onClick={async () => {
                    setSaving(true);
                    try {
                      const saved = await api.send<Rules>("/settings/masking", "POST", { names, bodyNames: names, showOnly: rules.showOnly, shapes: rules.shapes });
                      onRules({ ...saved, defaults: saved.defaults ?? rules.defaults }); setDraft(null);
                      changed("Saved. Connected applications pick it up within a few seconds.");
                    } catch (failureNow) { setBad(true); setNote((failureNow as Error).message); }
                    setSaving(false);
                  }}>Save</button>
                  <button type="button" onClick={() => { setDraft(merged(rules.defaults)); changed(); }}>Show everything</button>
                  <span className={"st-note" + (bad ? " bad" : "")} id="mask-note" role="status">{note}</span>
                </div>
                <p className="st-lead">Nothing is hidden except the names in this list. Removing a name shows its values. An agent that has not reached this server yet hides sensitive-looking names until it does.</p>
              </>
            )}
          </>
        )}
      </section>
      {rules && (
        <section className="ac-card setpart st-shapes" aria-label="Hide by shape">
          <h2>Hide by shape <span className="ap-new">New</span></h2>
          <p className="st-lead">The server can also hide values by how they look.</p>
          <p className="st-lead st-byname" id="shape-why" role="note"><b>This server hides by name only.</b> The six switches are shown so you can see what a newer server will offer. They cannot be changed here.</p>
          <div className="st-switches">
            {SHAPES.map(([id, text]) => (
              <label className="st-switch" key={id}>
                <button type="button" role="switch" aria-checked={Boolean(rules.shapes[id])} aria-label={text} aria-describedby="shape-why" disabled data-shape={id}><i aria-hidden="true" /></button>
                <span>{text}</span>
              </label>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
