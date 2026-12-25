import { useCallback, useEffect, useState, type FormEvent } from "react";
import { themeChoice, type ThemeChoice } from "@lupa/core";
import { api, mem } from "./lupa";
import type { Shared } from "./shared";
import { PageTitle } from "./Shell";
import { ConfirmBox } from "./ConfirmBox";
import { SettingsMasking, type Rules } from "./SettingsMasking";

interface Person { name: string; apps: string[]; write?: boolean }

/** The server answers in lower case without a full stop: written as a sentence for the page. */
const sentence = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) + (/[.!?]$/.test(text) ? "" : ".") : text);

const signedWithPassword = (): boolean => { try { return (sessionStorage.getItem("lupa.session") ?? "").startsWith("s_"); } catch { return false; } };

function applyChoice(choice: ThemeChoice) {
  mem.set("lupa.theme", choice);
  if (choice === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = choice;
}

function Appearance() {
  const [choice, setChoice] = useState<ThemeChoice>(() => themeChoice(mem));
  return (
    <section className="ac-card setpart appearance" aria-label="Appearance">
      <h2>Appearance</h2>
      <p className="st-lead">Follow your system light or dark setting, or choose one. Your choice is remembered on this device.</p>
      <div className="st-seg">
        {([["system", "System"], ["light", "Light"], ["dark", "Dark"]] as [ThemeChoice, string][]).map(([value, text]) => (
          <button type="button" key={value} data-theme-choice={value} aria-pressed={choice === value} className={choice === value ? "primary" : ""} onClick={() => { applyChoice(value); setChoice(value); }}>{text}</button>
        ))}
      </div>
    </section>
  );
}

function Account({ name }: { name: string }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [result, setResult] = useState("");
  const [ok, setOk] = useState(false);
  return (
    <section className="ac-card setpart" aria-label="Your account">
      <h2>Your account</h2>
      <p className="st-lead">{"Signed in as " + name + ". Changing your password signs you out everywhere else."}</p>
      {!signedWithPassword() ? <div className="ac-none">You are signed in with a token that was given when the server started. It has no password to change here.</div> : (
        <>
          <form className="st-form" onSubmit={async (event: FormEvent) => {
            event.preventDefault();
            setOk(false);
            if (next !== again) { setResult("The two new passwords are not the same."); return; }
            try {
              await api.send("/me/password", "POST", { current, password: next });
              setCurrent(""); setNext(""); setAgain("");
              setOk(true);
              setResult("Your password is changed. Your other sessions are signed out.");
            } catch (failure) { setResult(sentence((failure as Error).message)); }
          }}>
            <label>Current password<input type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
            <label>New password (at least 8 characters)<input type="password" required minLength={8} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
            <label>New password again<input type="password" required minLength={8} autoComplete="new-password" aria-invalid={result && !ok && result.startsWith("The two") ? true : undefined} value={again} onChange={(e) => setAgain(e.target.value)} /></label>
            <button type="submit" className="primary">Change password</button>
          </form>
          <p className={"st-msg" + (ok ? " ok" : result ? " bad" : "")} id="account-result" role="status">{result}</p>
        </>
      )}
    </section>
  );
}

function ResetForm({ name, onDone }: { name: string; onDone(note: string): void }) {
  const [password, setPassword] = useState("");
  const [result, setResult] = useState("");
  return (
    <form className="st-reset resetform" onSubmit={async (event) => {
      event.preventDefault();
      try {
        await api.send("/people/" + encodeURIComponent(name) + "/password", "POST", { password });
        onDone("The password of " + name + " is changed. " + name + " is signed out everywhere.");
      } catch (failure) { setResult(sentence((failure as Error).message)); }
    }}>
      <label>{"New password for " + name}<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <div className="row"><button type="submit" className="primary">Set password</button><button type="button" onClick={() => onDone("")}>Cancel</button></div>
      <p className="st-lead">{name + " is signed out everywhere and signs in again with the new password."}</p>
      <p className="st-msg bad" role="status">{result}</p>
    </form>
  );
}

function People({ me, appNames, people, reload }: { me: Shared["me"]; appNames: string[]; people: Person[] | null; reload(): void }) {
  const [resetting, setResetting] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [result, setResult] = useState("");
  const [good, setGood] = useState(false);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("change");
  const [everything, setEverything] = useState(true);
  const [choose, setChoose] = useState<string[]>([]);
  const known = Array.from(new Set(appNames.concat((people || []).flatMap((person) => person.apps)))).sort();
  return (
    <section className="ac-card setpart" aria-label="People">
      <h2>People</h2>
      <p className="st-lead">Everyone who can sign in here with a name and a password. You cannot remove yourself or set your own password here.</p>
      <div className="peoplelist">
        {!people ? <div className="ac-none">Loading…</div> : (
          <table className="hx-table st-people">
            <thead><tr><th scope="col">Name</th><th scope="col">Applications</th><th scope="col">Can</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {people.map((person) => (
                <PersonRows key={person.name} person={person} me={me} resetting={resetting === person.name} removing={removing === person.name}
                  onReset={() => { setRemoving(null); setResetting(resetting === person.name ? null : person.name); }}
                  onRemove={() => { setResetting(null); setRemoving(person.name); }}
                  onKeep={() => setRemoving(null)}
                  onGone={async () => {
                    try { await api.send("/people/" + encodeURIComponent(person.name), "DELETE"); setGood(true); setResult(person.name + " is removed and signed out everywhere."); } catch (failure) { setGood(false); setResult(sentence((failure as Error).message)); }
                    setRemoving(null); reload();
                  }}
                  onDone={(note) => { setResetting(null); if (note) { setGood(true); setResult(note); } reload(); }} />
              ))}
            </tbody>
          </table>
        )}
      </div>
      <hr className="st-rule" />
      <h3>Add a person</h3>
      <form className="st-add-person" onSubmit={async (event) => {
        event.preventDefault();
        setGood(false);
        if (!everything && choose.length === 0) { setResult("Pick at least one application, or choose every application."); return; }
        try {
          await api.send("/people", "POST", { name: name.trim(), password, write: role === "change", apps: everything ? [] : choose });
          setResult(""); setName(""); setPassword("");
          reload();
        } catch (failure) { setResult(sentence((failure as Error).message)); }
      }}>
        <div className="st-three">
          <label>Name<input required autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Password (at least 8 characters)<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <label>Role<select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="change">Can look and change watches</option>
            <option value="look">Can only look</option>
          </select></label>
        </div>
        <fieldset className="st-access">
          <legend>Access</legend>
          <label className="check"><input type="radio" name="access" checked={everything} onChange={() => setEverything(true)} /> Every application, including ones that connect later (with the role Can look and change watches, this person is an administrator)</label>
          <label className="check"><input type="radio" name="access" checked={!everything} onChange={() => setEverything(false)} /> Only these applications <span className="muted">{choose.length ? choose.length + " selected" : "none selected"}</span></label>
          <div className="applist" hidden={everything}>
            {known.length === 0 && <span className="muted">No application has connected yet.</span>}
            {known.map((application) => (
              <label className="check" key={application}>
                <input type="checkbox" checked={choose.includes(application)} onChange={(e) => setChoose(e.target.checked ? choose.concat(application) : choose.filter((item) => item !== application))} /> {application}
              </label>
            ))}
          </div>
        </fieldset>
        <button type="submit" className="primary">Add person</button>
      </form>
      <p className={"st-msg" + (result ? (good ? " ok" : " bad") : "")} id="people-result" role="status">{result}</p>
    </section>
  );
}

function PersonRows({ person, me, resetting, removing, onReset, onRemove, onKeep, onGone, onDone }: {
  person: Person; me: Shared["me"]; resetting: boolean; removing: boolean; onReset(): void; onRemove(): void; onKeep(): void; onGone(): void; onDone(note: string): void;
}) {
  const self = person.name === me.name;
  return (
    <>
      <tr>
        <th scope="row">{person.name}</th>
        <td>{person.apps.length ? person.apps.join(", ") : "every application"}</td>
        <td>{person.write === false ? "look only" : "look and change watches"}</td>
        <td className="st-actions">
          <button type="button" className={self ? "st-self" : ""} disabled={self} aria-label={"Set a new password for " + person.name} aria-expanded={resetting} onClick={onReset}>Set password</button>
          <button type="button" className={self ? "st-self" : ""} disabled={self} aria-label={"Remove " + person.name} onClick={onRemove}>Remove</button>
        </td>
      </tr>
      {(resetting || removing) && (
        <tr className="st-extra"><td colSpan={4}>
          {resetting && <ResetForm name={person.name} onDone={onDone} />}
          {removing && <ConfirmBox title={"Remove " + person.name + "?"} keepLabel={"Keep " + person.name} confirmLabel={"Remove " + person.name} onKeep={onKeep} onConfirm={onGone}>They are signed out everywhere.</ConfirmBox>}
        </td></tr>
      )}
    </>
  );
}

const Lock = () => <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.5" y="9" width="11" height="8" rx="2" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" /></svg>;

export function Settings(props: Shared) {
  const { me, apps } = props;
  const admin = Boolean((me as { allApplications?: boolean }).allApplications && me.write);
  const [tab, setTab] = useState<"masking" | "people" | "account">("masking");
  const [rules, setRules] = useState<Rules | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [failure, setFailure] = useState("");

  const load = useCallback(async () => {
    setFailure("");
    try { setRules(await api.get<Rules>("/settings/masking")); } catch (f) { setFailure("Could not load: " + (f as Error).message); }
    if (admin) { try { setPeople(await api.get<Person[]>("/people")); } catch { setPeople([]); } }
  }, [admin]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="ac-page st-page" id="settings-page">
      <PageTitle title="Settings" pill="All apps" />
      <div className="st-tabs" role="tablist" aria-label="Settings">
        {([["masking", "What is hidden"], ["people", "People"], ["account", "Your account"]] as const).map(([value, text]) => (
          <button type="button" role="tab" className={"settab" + (tab === value ? " primary" : "")} key={value} aria-selected={tab === value} onClick={() => setTab(value)}>{text}</button>
        ))}
      </div>
      {!me.write && <div className="ap-look" role="note"><Lock /><span><b>You can only look.</b> Settings can be read, not changed. Ask an administrator for the role Can look and change watches.</span></div>}
      <div className="st-col">
        <Appearance />
        {tab === "people"
          ? (admin ? <People me={me} appNames={apps.map((item) => item.app)} people={people} reload={load} />
            : <section className="ac-card setpart"><h2>People</h2><p className="st-lead">Everyone who can sign in here with a name and a password.</p><div className="ac-none dashed">Only someone who can see and change every application manages people.</div></section>)
          : tab === "account" ? <Account name={me.name} />
          : <SettingsMasking admin={admin} write={me.write} rules={rules} failure={failure} onRules={setRules} />}
      </div>
    </div>
  );
}
