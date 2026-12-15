import { useState, type ReactNode } from "react";
import { ago as since } from "./describe";
import { api } from "./lupa";
import { PageTitle } from "./Shell";
import type { C, Req } from "./RequestsState";

function plainNote(note: string | undefined): string {
  const text = (note || "").trim();
  if (/^[A-Za-z.]*Exception\b/.test(text)) return "The target did not answer. Check that it is running and that the address is right.";
  return text;
}

export const PAGE = 50;
export const DAY_MS = 86400000;

export const plural = (count: number, word: string): string => count.toLocaleString() + " " + word + (count === 1 ? "" : "s");
export const shortClass = (name: string): string => String(name).split(".").pop() ?? "";
export const clock = (iso: string): string => { const date = new Date(iso); return isNaN(date.getTime()) ? String(iso || "") : date.toLocaleTimeString([], { hour12: false }); };
export const dayLabel = (iso: string): string => new Date(iso).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
export const dateTime = (date: Date): string => date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) + ", " + date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

export function statusClass(request: Req): string { return request.error || request.status >= 500 ? "err" : request.status >= 400 ? "mth" : "off"; }

export function ago(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return Math.floor(seconds / 60) + " min ago";
  if (seconds < 86400) return Math.floor(seconds / 3600) + " h ago";
  return Math.floor(seconds / 86400) + " d ago";
}

export function inDays(iso: string, days: number): string {
  const left = new Date(iso).getTime() + days * DAY_MS - Date.now();
  if (left <= 0) return "expiring";
  if (left < 3600000) return "in " + Math.max(1, Math.round(left / 60000)) + " min";
  if (left < DAY_MS) return "in " + Math.round(left / 3600000) + " h";
  return "in " + Math.round(left / DAY_MS) + " days";
}

export const keptUntil = (request: Req, info: Req): Date => new Date(new Date(request.received || request.time).getTime() + (info ? info.days : 5) * DAY_MS);

export function prettyBody(text: string): string {
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
}

/** What the server says about the person; the shared type does not list every field. */
export const everywhere = (me: { write: boolean }): boolean => Boolean((me as { allApplications?: boolean }).allApplications) && me.write;

export function Badge({ text, tone }: { text: string; tone?: string }) {
  return <span className={"rbadge" + (tone ? " " + tone : "")}>{text}</span>;
}


/** The words of one request in the list and on its page: "Worked 200", "Failed in your app 500", "Not found 404". */
export function resultOf(request: Req): { word: string; code: string; tone: "ok" | "bad" | "warn" } {
  const code = String(request.status || "-");
  if (request.error || request.status >= 500) return { word: "Failed in your app", code, tone: "bad" };
  if (request.status === 404) return { word: "Not found", code, tone: "warn" };
  if (request.status >= 400) return { word: "Refused", code, tone: "warn" };
  return { word: "Worked", code, tone: "ok" };
}

export const failed = (request: Req): boolean => Boolean(request.error || request.status >= 500);

export const OUTCOMES: Record<string, [string, string]> = {
  exact: ["Exact", "ok"], diverged: ["Diverged", "warn"], notReproduced: ["Could not reproduce", "ok"],
  unreachable: ["Target did not answer", "err"], blocked: ["Not sent", "warn"]
};
const outcome = (name: string): [string, string] => OUTCOMES[name] || [name, ""];

/** True when the app shell says a program is connected: its flag when it has one, else a chosen application. */
export const hasApp = (shared: { app: string }): boolean => { const flag = (shared as { hasApp?: boolean }).hasApp; return typeof flag === "boolean" ? flag : Boolean(shared.app); };

/** What a page of this application shows when no program is connected: a clear sentence and the way to connect one. */
export function NoProgram({ title, lead, what, go, kept }: { title: string; lead: string; what: string; go(view: { name: "connect" }): void; kept?: number }) {
  return (
    <div className="rq">
      <PageTitle title={title} lead={lead} />
      <section className="rq-card rq-nop" aria-label="No program is connected">
        <div>
          <h2 className="rq-h">No program connected</h2>
          <p className="rq-p">{kept
            ? "No program is connected now. " + (kept === 1 ? "One watch is" : plural(kept, "watch").replace("watchs", "watches") + " are") + " still kept by the server. " + (kept === 1 ? "It reads" : "They read") + " values again when the program is connected, and " + (kept === 1 ? "ends" : "end") + " when " + (kept === 1 ? "its" : "their") + " time runs out."
            : "No program is connected yet, so there are no " + what + " to show. They appear here as soon as you connect one."}</p>
        </div>
        <div className="rq-actions"><button type="button" className="primary" onClick={() => go({ name: "connect" })}>Connect a program</button></div>
      </section>
    </div>
  );
}

export const LOCK_ICON = <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4" y="9" width="12" height="8" rx="2" /><path d="M7 9V6a3 3 0 0 1 6 0v3" /></svg>;
export const LOOK_TEXT = "Ask an administrator for the role Can look and change watches.";

function TargetPicker({ c }: { c: C }) {
  return (
    <select aria-label="Test environment" value={c.target} onChange={(e) => c.setTargetId(e.target.value)}>
      {(c.targets || []).map((t) => <option key={t.id} value={t.id}>{t.name + " " + t.url}</option>)}
    </select>
  );
}

/** "POST /orders  Failed in your app, 500" with its button: the head of the Send again page. */
export function RequestHead({ request, right }: { request: Req; right: ReactNode }) {
  const r = resultOf(request);
  return (
    <section className="rq-card rq-idrow" aria-label="The request">
      <span className={"rq-mark " + r.tone} aria-hidden="true">{r.tone === "bad" ? "!" : ""}</span>
      <b className="rq-id mono">{request.method + " " + request.path}</b>
      <span className={"rq-say " + r.tone}>{r.word + ", " + r.code}</span>
      <span className="rq-right">{right}</span>
    </section>
  );
}

function ReplayResult({ result }: { result: Req }) {
  const [label, tone] = outcome(result.outcome);
  return (
    <div className="rq-result" role="status">
      <div className="rq-resulttop"><Badge text={label} tone={tone} /><span>{plainNote(result.note)}</span></div>
      {result.nowStatus !== undefined && (
        <>
          <div className="rq-strip">
            {([["Status then", String(result.wasStatus)], ["Status now", String(result.nowStatus)], ["Took", result.ms + " ms"], ["Target", result.target]] as [string, string][]).map(([name, value]) => (
              <div key={name}><small className="muted">{name}</small><b className="mono">{value}</b></div>
            ))}
          </div>
          {result.caution && <div className="rq-note">{result.caution}</div>}
          {result.nowBody && (
            <>
              <div className="rbodyhead">Answer now</div>
              <pre className="stackbox">{prettyBody(result.nowBody)}</pre>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** The card "Send this request again": the test environment, the button, what came back. */
export function SendCard({ c, request }: { c: C; request: Req }) {
  const targets = c.targets;
  const admin = everywhere(c.me);
  const result = c.result;
  return (
    <section className="rq-card" aria-label="Send this request again">
      <h2 className="rq-h">Send this request again</h2>
      <p className="rq-p">To a test environment from the list, never to production. Hidden values are sent as ***.</p>
      {targets === null ? (
        <div className="rq-box">This server does not replay requests.</div>
      ) : targets.length === 0 ? (
        <div className="rq-box">
          <span>{admin
            ? "No test environment is listed for this application yet. Add one below; requests are only ever sent to places on this list."
            : "No test environment is listed for this application yet. An administrator adds one; requests are only ever sent to places on that list."}</span>
          {admin && <button type="button" onClick={() => c.setShowForm(true)}>Add one</button>}
        </div>
      ) : (
        <>
          <label className="rq-field"><span>Test environment</span>
            <span className="rq-pickrow">
              <TargetPicker c={c} />
              <button type="button" className={c.me.write ? "primary" : "dashed"} disabled={c.busy || !c.me.write} onClick={() => c.sendAgain(request, false)}>{c.busy ? "Sending..." : "Send again"}</button>
            </span>
          </label>
          <p className="rq-p">A request is only ever sent to a place on the list below.</p>
          {!c.me.write && <p className="rq-lookline" role="status">{"You can only look, so Send again is off. " + LOOK_TEXT}</p>}
        </>
      )}
      {c.error && <div className="rq-error" role="alert">{c.error}</div>}
      {targets && targets.length > 0 && result && result.request === request.id && (
        <>
          <ReplayResult result={result} />
          {result.writes && <div><button type="button" disabled={!c.me.write} onClick={() => c.sendAgain(request, true)}>Send anyway, I know it changes data there</button></div>}
        </>
      )}
    </section>
  );
}

/** The card "Test environments for <app>": the list, and the form that adds one. Only for administrators. */
export function TargetsCard({ c }: { c: C }) {
  if (!everywhere(c.me) || c.targets === null) return null;
  const { form, setForm, formError, formField } = c;
  const bad = (which: string) => formError !== "" && formField === which;
  const field = (label: string, key: "name" | "url" | "token", type: string, hint?: string) => (
    <div>
      <label className="rq-field"><span>{label}</span><input aria-label={label} type={type} value={form[key]} placeholder={hint || ""} className={bad(key) ? "bad" : undefined} aria-invalid={bad(key) || undefined} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>
      {bad(key) && <div className="rq-fielderror" role="alert">{formError}</div>}
    </div>
  );
  const box = (label: string, key: "allowChanges" | "testEnvironment") => (
    <label className="rq-check"><input type="checkbox" checked={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.checked })} /><span>{label}</span></label>
  );
  return (
    <section className="rq-card" aria-label="Test environments">
      <div className="rq-cardhead">
        <h2 className="rq-h">{"Test environments for " + c.app}</h2><span className="rq-pill info">administrator</span>
        <button type="button" className="rq-right" onClick={() => c.setShowForm(!c.showForm)}>{c.showForm ? "Close" : "Add one"}</button>
      </div>
      {(c.targets || []).map((t) => (
        <div className="rq-target" key={t.id}>
          <b>{t.name}</b>
          <span className="mono">{t.url}</span>
          <span className={t.allowChanges ? "ok" : "muted"}>{t.allowChanges ? "can receive changes" : "reads only"}</span>
          <button type="button" onClick={() => c.removeTarget(t.id)}>Remove</button>
        </div>
      ))}
      {(c.targets || []).length === 0 && <p className="rq-p">Nothing listed yet.</p>}
      {c.showForm && (
        <div className="rq-form">
          <div className="rq-formgrid">
            {field("Name", "name", "text", "staging")}
            {field("Address", "url", "text", "https://orders-test.internal:8080")}
            {field("Token the test environment expects (optional)", "token", "password")}
          </div>
          {box("This is a test environment, not production", "testEnvironment")}
          {bad("box") && <div className="rq-fielderror" role="alert">{formError}</div>}
          {box("It has its own test data, so POST, PUT and DELETE may be sent to it", "allowChanges")}
          {formError && formField === "" && <div className="rq-error" role="alert">{formError}</div>}
          <div><button type="button" className="primary" onClick={() => c.addTarget()}>Add test environment</button></div>
        </div>
      )}
    </section>
  );
}

/** The card "Check a fix against real failures": every request that ended in an exception is sent again to a test environment. */
export function CheckCard({ c }: { c: C }) {
  const [days, setDays] = useState(String(c.days));
  if (!c.targets || c.targets.length === 0 || !c.info || !c.info.exceptions) return null;
  const running = c.check && c.check.state === "running";
  return (
    <section className="rq-card" aria-label="Check a fix against real failures">
      <h2 className="rq-h">Check a fix against real failures</h2>
      <p className="rq-p">Sends every request that ended in an exception again to a test environment and counts what is fixed.</p>
      <div className="rq-pickrow">
        <TargetPicker c={c} />
        <span>failures of the last</span>
        <input type="number" min="1" max="14" value={days} aria-label="Days back" onChange={(e) => { setDays(e.target.value); c.setDays(Number(e.target.value) || 5); }} />
        <span>days</span>
        <button type="button" className={c.me.write ? "primary" : "dashed"} disabled={Boolean(running) || !c.me.write} onClick={() => c.startCheck()}>{running ? "Checking..." : "Check"}</button>
      </div>
      {!c.me.write && <p className="rq-lookline" role="status">{"You can only look, so Check is off. " + LOOK_TEXT}</p>}
      {c.error && <div className="rq-error" role="alert">{c.error}</div>}
      {c.check && c.check.app === c.app && <CheckResult check={c.check} />}
    </section>
  );
}

function CheckResult({ check }: { check: Req }) {
  const total = check.total || 0;
  const title = check.state === "running" ? "Checked " + check.done + " of " + total + "..." : check.state === "failed" ? "The check failed. " + (check.note || "") : total === 0 ? "No request ended in an exception in these days." : "Of " + total + " that threw an exception in the last " + check.days + " days:";
  const facts: [string, number][] = [["Fixed", check.fixed], ["Still wrong", check.stillWrong], ["Diverged", check.diverged], ["Could not check", check.couldNotCheck]];
  return (
    <div className="rq-result" role="status">
      <div className="rq-resulttop"><b>{title}</b></div>
      {total > 0 && (
        <>
          <div className="rq-strip">{facts.map(([name, value]) => <div key={name}><small className="muted">{name}</small><b className="mono">{String(value)}</b></div>)}</div>
          {(check.results || []).map((result: Req, index: number) => {
            const [label, tone] = outcome(result.outcome);
            return <div className="rq-target" key={index}><Badge text={label} tone={tone} /><b className="mono">{result.method + " " + result.path}</b><span className="muted">{plainNote(result.note)}</span></div>;
          })}
        </>
      )}
    </div>
  );
}

export function QueriesPanel({ c }: { c: C }) {
  const list = c.qsList;
  return (
    <section className="rq-card" aria-label="Database queries">
      <div className="rq-cardhead">
        <h2 className="rq-h">{"Database queries of " + c.app}</h2>
        <span className="rq-p">Every query the stored requests ran, put together, worst first.</span>
        <button type="button" className="rq-right" aria-expanded={c.qsOpen} onClick={() => c.toggleQueries()}>{c.qsOpen ? "Hide" : "Show"}</button>
      </div>
      {c.qsOpen && (!list || list.length === 0
        ? <div className="rq-box">No database calls were recorded yet. They appear for requests served after Lupa connected.</div>
        : list.slice(0, 15).map((query, index) => (
          <div className="rquery" key={index}>
            <div className="rq-resulttop">
              <b className="mono">{query.totalMs + " ms in " + plural(query.calls, "call")}</b>
              <span className="muted">{"slowest " + query.maxMs + " ms, in " + plural(query.requests, "request")}</span>
              {query.oneByOne && <Badge text={"One query per row, up to " + query.mostInOneRequest + " in one request"} tone="err" />}
            </div>
            <div className="mono">{query.sql}</div>
            <small className="muted mono">{(query.site ? query.site + "   " : "") + (query.endpoints || []).join(", ")}</small>
          </div>
        )))}
    </section>
  );
}

function Num({ value, label, min, max, onChange, disabled }: { value: string; label: string; min: number; max: number; onChange(v: string): void; disabled?: boolean }) {
  return <input type="number" min={String(min)} max={String(max)} value={value} aria-label={label} disabled={disabled} onChange={(e) => onChange(e.target.value)} />;
}

const sendSettings = (body: Record<string, unknown>) => api.send("/requests/settings", "POST", body);
const inRange = (text: string, min: number, max: number): boolean => { const n = Number(text); return text.trim() !== "" && Number.isInteger(n) && n >= min && n <= max; };

/** The page "Request storage": two cards, the limits of this application and the rule for every application. */
export function StoragePage({ c, info }: { c: C; info: Req }) {
  const [slow, setSlow] = useState(String(info.slowMs || 800));
  const [space, setSpace] = useState(String(info.maxMb || 2048));
  const [limit, setLimit] = useState(String(info.perMinute || 60));
  const [days, setDays] = useState(String(info.days));
  const [busy, setBusy] = useState("");
  const [saved, setSaved] = useState("");
  const [problem, setProblem] = useState("");
  const [capturing, setCapturing] = useState(false);
  const admin = everywhere(c.me), write = c.me.write;
  const same = (fresh: Req) => { setSlow(String(fresh.slowMs || 800)); setSpace(String(fresh.maxMb || 2048)); setLimit(String(fresh.perMinute || 60)); setDays(String(fresh.days)); };
  const mineOk = inRange(slow, 1, 600000) && inRange(space, 1, 102400) && inRange(limit, 1, 10000);
  const allOk = inRange(days, 1, 14);
  const save = async (which: string, body: Record<string, unknown>) => {
    setBusy(which); setProblem(""); setSaved("");
    try {
      // The server takes the limit of requests a minute on its own, apart from the other two.
      const { perMinute, ...rest } = body;
      if (Object.keys(rest).some((key) => key !== "app")) await sendSettings(rest);
      if (perMinute !== undefined) await sendSettings({ app: c.app, perMinute });
      await c.load();
      setSaved(which);
    } catch (failure) { setProblem((failure as Error).message); await c.load(); }
    setBusy("");
  };
  const flip = async () => { setCapturing(true); await c.setCapture(!info.capturing); setCapturing(false); };
  const off = !write ? "You can only look, so Save is off. " + LOOK_TEXT : "";
  return (
    <div className="rq">
      <PageTitle title="Request storage" pill={<>This app only: <b>{c.app}</b></>} lead={"What is kept for " + c.app + ", and for how many days for every app."} />
      {!write && <div className="rq-look" role="status">{LOCK_ICON}<span><b>You can only look.</b> {"Request storage can be read, not changed. " + LOOK_TEXT}</span></div>}
      <section className="rq-card" aria-label={"Storage for " + c.app}>
        <div className="rq-cardhead"><h2 className="rq-h">{"Storage for " + c.app}</h2><span className="rq-pill">{"This app only: "}<b>{c.app}</b></span></div>
        <p className="rq-p">Only this app. Limits for this application only. Picked requests stay.</p>
        <div className={"rq-banner" + (info.capturing ? "" : " off")}>
          <span className="rq-bannertext">
            <b>{info.capturing ? "Requests are stored for this app" : "Requests are not stored right now"}</b>
            <span>{info.capturing ? "Passwords, tokens, cookies and keys are never kept. Bodies are kept only when the application turns that on (lupa.capture.bodies), and then with sensitive values hidden." : "Older requests stay until their date. Start storing and new requests show up here."}</span>
          </span>
          <button type="button" className={info.capturing ? "" : "primary"} disabled={capturing || !write} onClick={flip}>{info.capturing ? "Stop storing" : "Start storing requests"}</button>
        </div>
        <div className="rq-limit"><span>Store at most</span><Num value={limit} label="Requests stored per minute" min={1} max={10000} onChange={setLimit} disabled={!write} /><span>requests a minute from this application; the rest are counted and dropped. (1 to 10,000)</span></div>
        <div className="rq-limit"><span>Slow from</span><Num value={slow} label="Slow from milliseconds" min={1} max={600000} onChange={setSlow} disabled={!write} /><span>ms (1 to 600,000)</span></div>
        <div className="rq-limit"><span>Use at most</span><Num value={space} label="Megabytes this application may use" min={1} max={102400} onChange={setSpace} disabled={!write} /><span>{"MB, " + Math.round((info.usedKb || 0) / 1024 * 10) / 10 + " MB used (1 to 102,400)"}</span></div>
        <p className="rq-p">Per-app retention days <span className="rq-pill info">Later</span></p>
        {off && <p className="rq-lookline">{off}</p>}
        <div className="rq-actions">
          <button type="button" className={write ? "primary" : "dashed"} disabled={!write || busy === "mine" || !mineOk}
            onClick={() => save("mine", { app: c.app, slowMs: Number(slow), maxMb: Number(space), perMinute: Number(limit) })}>Save</button>
          <button type="button" disabled={!write} onClick={() => same(info)}>Cancel</button>
          {saved === "mine" && <span className="rq-saved" role="status">Saved.</span>}
        </div>
      </section>
      <section className="rq-card" aria-label="Storage rules for every app">
        <div className="rq-cardhead"><h2 className="rq-h">Storage rules for every app</h2><span className="rq-pill">All apps</span></div>
        <p className="rq-p">How long requests are kept, for every connected app.</p>
        <div className="rq-limit"><span>Keep for</span><Num value={days} label="Days to keep requests" min={1} max={14} onChange={setDays} disabled={!admin} /><span>days (1 to 14)</span></div>
        {!admin && <p className="rq-lookline">{write ? "Only an administrator changes the rule for every app." : off}</p>}
        <div className="rq-actions">
          <button type="button" className={admin ? "primary" : "dashed"} disabled={!admin || busy === "all" || !allOk} onClick={() => save("all", { days: Number(days) })}>Save</button>
          <button type="button" disabled={!admin} onClick={() => same(info)}>Cancel</button>
          {saved === "all" && <span className="rq-saved" role="status">Saved.</span>}
        </div>
      </section>
      {problem && <div className="rq-error" role="alert">{problem}</div>}
      <div><button type="button" onClick={() => c.setScreen("")}>Back to requests</button></div>
    </div>
  );
}

export { since };
