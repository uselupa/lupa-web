import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./lupa";
import type { Shared } from "./shared";
import { askFocus } from "./focus";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Req = any;

export interface Filters { status: string; method: string; q: string; within: string }
export interface TargetForm { name: string; url: string; token: string; allowChanges: boolean; testEnvironment: boolean }

const emptyForm = (): TargetForm => ({ name: "", url: "", token: "", allowChanges: false, testEnvironment: false });
/** The page opens on the last 24 hours, like the board. An empty `within` is "Everything kept". */
export const DEFAULT_WITHIN = "86400000";
const NONE: Filters = { status: "", method: "", q: "", within: DEFAULT_WITHIN };
export const PAGE_STEP = 200;
export const SERVER_MAX = 500;

/** The sentences shown under the fields of "Test environments for <app>". The first is the board's own. */
export const ADDRESS_SENTENCE = "use only the address of the server, like https://orders-test.internal:8080, without a path";
export const NAME_SENTENCE = "give the test environment a name of up to 60 characters";
export const BOX_SENTENCE = "tick the box to confirm that this is a test environment, not production";
export type FormField = "name" | "url" | "box" | "";

/** True when the address is only the address of a server, as the server wants it: http or https, a host, no login, no path, no query. */
export function plainAddress(text: string): boolean {
  try {
    const uri = new URL(text.trim());
    return (uri.protocol === "http:" || uri.protocol === "https:") && uri.hostname !== "" && uri.username === "" && uri.password === "" && uri.pathname.length <= 1 && uri.search === "";
  } catch { return false; }
}

/** What the server says about sending a request again, as a plain sentence: never a name of a field of its interface. */
export function plainReplay(message: string): { field: FormField; text: string } {
  const said = String(message || "");
  if (/testEnvironment/.test(said)) return { field: "box", text: BOX_SENTENCE };
  if (/address of the server|address is not valid/i.test(said)) return { field: "url", text: ADDRESS_SENTENCE };
  if (/name of up to 60/i.test(said)) return { field: "name", text: NAME_SENTENCE };
  if (/'app' is required/i.test(said)) return { field: "", text: "no program is chosen, so nothing can be added" };
  if (/no such (request|target)/i.test(said)) return { field: "", text: "this request or test environment is not kept any more. Go back to the list and try another" };
  if (/['"][A-Za-z]+['"]\s*[:=]/.test(said)) return { field: "", text: "that did not work. Check the fields and try again" };
  return { field: "", text: said };
}

/** Everything the Requests screen keeps: the list, the open request, the filters, the replay and check panels, the trace. */
export function useRequests(props: Shared) {
  const { app, me, go } = props;
  const write = me.write;
  /** "" is the list (or the open request), "storage" the Request storage page, "send" the Send again page of the open request. */
  const [screen, setScreenState] = useState<"" | "storage" | "send">("");
  const [filters, setFiltersState] = useState<Filters>(NONE);
  const fref = useRef<Filters>(NONE);
  const [list, setList] = useState<Req[]>([]);
  const [info, setInfo] = useState<Req>(null);
  const [open, setOpen] = useState<Req>(null);
  const [loaded, setLoaded] = useState(false);
  const [failure, setFailure] = useState("");
  const [page, setPage] = useState(0);
  const [tab, setTab] = useState("");
  const [frame, setFrame] = useState(0);
  const [level, setLevel] = useState("");
  const [logq, setLogq] = useState("");
  const [traceCmd, setTraceCmd] = useState<Req>(null);
  const [traceTick, setTraceTick] = useState(0);
  const [src, setSrc] = useState<Record<string, Req>>({});
  const seq = useRef(0);
  /** How many of the newest requests are asked for: 200 first, 200 more each time "Load 200 older" is pressed, never more than the server gives (500). */
  const want = useRef(PAGE_STEP);
  const [wanted, setWanted] = useState(PAGE_STEP);

  // sending requests again to a test environment
  const [targets, setTargets] = useState<Req[] | null>([]);
  const [targetId, setTargetId] = useState("");
  const [result, setResult] = useState<Req>(null);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<Req>(null);
  const [days, setDays] = useState(5);
  const [form, setForm] = useState<TargetForm>(emptyForm());
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [formField, setFormField] = useState<FormField>("");
  /** Why "Watch line N" could not open the code, in words. */
  const [watchNote, setWatchNote] = useState("");

  // the database queries of the application, put together
  const [qsOpen, setQsOpen] = useState(false);
  const [qsList, setQsList] = useState<Req[] | null>(null);
  const [qsFor, setQsFor] = useState("");

  const setFilters = (next: Filters) => { fref.current = next; setFiltersState(next); };

  const load = useCallback(async (f: Filters = fref.current) => {
    if (!app) return;
    const mine = ++seq.current;
    const since = f.within ? "&since=" + encodeURIComponent(new Date(Date.now() - Number(f.within)).toISOString()) : "";
    // A status number typed in the search box ("500") means that status. The server also finds it in addresses, so those are left out here.
    const code = /^[1-5][0-9][0-9]$/.test(f.q.trim()) ? f.q.trim() : "";
    const base = "app=" + encodeURIComponent(app) + "&limit=" + want.current + (f.method ? "&method=" + f.method : "") + (f.q ? "&q=" + encodeURIComponent(f.q.trim()) : "") + since;
    try {
      const settings = await api.get<Req>("/requests/settings?app=" + encodeURIComponent(app));
      let rows: Req[];
      if (f.status === "failed") {
        // "Only failures": the ones that ended in an exception and the ones that answered 5xx, newest first.
        const [errors, server] = await Promise.all([api.get<Req[]>("/requests?" + base + "&status=error"), api.get<Req[]>("/requests?" + base + "&status=5xx")]);
        const seen = new Set<string>();
        rows = [...errors, ...server].filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true))).sort((x, y) => String(y.time).localeCompare(String(x.time)));
      } else {
        rows = await api.get<Req[]>("/requests?" + base + (f.status ? "&status=" + f.status : ""));
      }
      if (f.q && !code) {
        // The server searches the address only. The class of a failure is searched here, among the newest requests, and put with what the server found.
        const word = f.q.trim().toLowerCase();
        const plain = "app=" + encodeURIComponent(app) + "&limit=" + want.current + (f.method ? "&method=" + f.method : "") + since;
        const near = (await api.get<Req[]>("/requests?" + plain + (f.status && f.status !== "failed" ? "&status=" + f.status : "")))
          .filter((r) => String(r.error || "").toLowerCase().includes(word) && (f.status !== "failed" || r.error || r.status >= 500));
        const have = new Set(rows.map((r) => r.id));
        rows = [...rows, ...near.filter((r) => !have.has(r.id))].sort((x, y) => String(y.time).localeCompare(String(x.time)));
      }
      if (code) rows = rows.filter((r) => String(r.status) === code);
      let found: Req[] | null;
      try { found = await api.get<Req[]>("/replay/targets?app=" + encodeURIComponent(app)); } catch { found = null; }
      if (mine !== seq.current) return;
      setInfo(settings); setList(rows); setTargets(found); setFailure("");
    } catch (problem) {
      if (mine !== seq.current) return;
      const status = (problem as { status?: number }).status;
      setFailure(status === 403 ? "You are not allowed to see this application's requests." : status === 404 ? "This server does not keep requests." : "Could not load the requests: " + (problem as Error).message);
    }
    setLoaded(true);
  }, [app]);

  // The application changed: start clean. Then read now and again every few seconds, like the rest of the app.
  useEffect(() => {
    if (!app) return;
    want.current = PAGE_STEP; setWanted(PAGE_STEP); setFrame(0); setList([]); setInfo(null); setOpen(null); setScreenState(""); steps.current = 0; setLoaded(false); setFailure(""); setPage(0);
    setFilters({ ...fref.current, within: DEFAULT_WITHIN });
    load();
    const timer = setInterval(() => { load(); }, 4000);
    return () => { clearInterval(timer); seq.current++; };
  }, [app, load]);

  useEffect(() => {
    const on = (event: PopStateEvent) => {
      const st = event.state as { rq?: { n: number; open: string | null; screen: string }; layer?: string } | null;
      if (st && st.layer) return;
      const r = st && st.rq;
      steps.current = r ? r.n : 0;
      shown.current = r ? { open: r.open, screen: r.screen } : { open: null, screen: "" };
      setScreenState((r ? r.screen : "") as "" | "storage" | "send");
      if (!r || !r.open) { setOpen(null); return; }
      setOpen((now: Req) => {
        if (now && now.id === r.open) return now;
        api.get<Req>("/requests/" + encodeURIComponent(r.open as string)).then((found) => { if (shown.current.open === found.id) setOpen(found); }).catch(() => setOpen(null));
        return now;
      });
    };
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);

  // Coming back to this page with the browser's Back (from the code, say) finds the request that was open in the history step.
  useEffect(() => {
    const r = (history.state as { rq?: { n: number; open: string | null; screen: string } } | null)?.rq;
    if (!r || !app) return;
    let live = true;
    steps.current = r.n;
    shown.current = { open: r.open, screen: r.screen };
    setScreenState(r.screen as "" | "storage" | "send");
    if (r.open) api.get<Req>("/requests/" + encodeURIComponent(r.open)).then((found) => { if (live) setOpen(found); }).catch(() => { /* the list stays */ });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app]);

  const changeFilters = (next: Filters) => { setFilters(next); setPage(0); return load(next); };
  const loadOlder = () => { want.current = Math.min(SERVER_MAX, want.current + PAGE_STEP); setWanted(want.current); return load(); };
  const setFilter = (field: keyof Filters, value: string) => changeFilters({ ...fref.current, [field]: value });
  const toggleFilter = (field: keyof Filters, value: string) => changeFilters({ ...fref.current, [field]: fref.current[field] === value ? "" : value });
  const clearFilters = () => changeFilters(NONE);
  const search = (q: string) => changeFilters({ ...fref.current, q });

  // Each step into a request, Send again or Request storage is one step of the browser history, so Back goes one step out.
  const steps = useRef(0);
  const shown = useRef<{ open: string | null; screen: string }>({ open: null, screen: "" });
  const push = (open: string | null, screen: string) => {
    steps.current += 1;
    shown.current = { open, screen };
    try { history.pushState({ rq: { n: steps.current, open, screen } }, "", location.href); } catch { /* the page still works without the history step */ }
    try { window.scrollTo(0, 0); } catch { /* the page stays where it is */ }
  };
  const setScreen = (next: "" | "storage" | "send") => {
    if (next === "") { leave(); return; }
    setScreenState(next); push(open ? open.id : null, next);
  };
  /** One step out: back to the request from Send again, back to the list from a request or the storage page. */
  const leave = () => {
    if (steps.current > 0) { history.back(); return; }
    setOpen(null); setScreenState("");
  };

  const openRequest = async (summary: { id: string }) => {
    try {
      const found = await api.get<Req>("/requests/" + encodeURIComponent(summary.id));
      const sameOne = open && open.id === found.id;
      setOpen(found); setTab(""); setScreenState(""); setWatchNote("");
      if (!sameOne && !open) push(found.id, "");
      else if (!sameOne) { shown.current = { open: found.id, screen: "" }; try { history.replaceState({ rq: { n: steps.current, open: found.id, screen: "" } }, "", location.href); } catch { /* nothing to replace */ } }
    } catch (problem) { setOpen(null); setFailure("Could not open the request: " + (problem as Error).message); }
  };

  const target = targets && targets.some((t) => t.id === targetId) ? targetId : targets && targets[0] ? targets[0].id : "";

  const setCapture = async (capture: boolean) => {
    try { setInfo(await api.send<Req>("/requests/settings", "POST", { app, capture })); } catch (problem) { setFailure((problem as Error).message); }
  };

  const sendAgain = async (request: Req, confirmWrites: boolean) => {
    setBusy(true);
    if (!confirmWrites) { setResult(null); setError(""); }
    try { setResult(await api.send("/replay", "POST", { request: request.id, target, confirmWrites })); } catch (problem) { setError(sentence(plainReplay((problem as Error).message).text)); }
    setBusy(false);
  };

  const removeTarget = async (id: string) => {
    try { await api.send("/replay/targets/remove", "POST", { app, id }); } catch (problem) { setError(sentence(plainReplay((problem as Error).message).text)); }
    await load();
  };

  const addTarget = async () => {
    const fail = (field: FormField, text: string) => { setFormField(field); setFormError(text); };
    // The address is looked at first, then the name, then the box; the sentence stands under the field it is about.
    if (!plainAddress(form.url)) { fail("url", ADDRESS_SENTENCE); return; }
    if (form.name.trim() === "" || form.name.trim().length > 60) { fail("name", NAME_SENTENCE); return; }
    if (!form.testEnvironment) { fail("box", BOX_SENTENCE); return; }
    try {
      await api.send("/replay/targets", "POST", Object.assign({ app }, form));
      setShowForm(false); setForm(emptyForm()); setFormError(""); setFormField("");
    } catch (problem) { const said = plainReplay((problem as Error).message); fail(said.field, said.text); }
    await load();
  };

  const startCheck = async () => {
    setError("");
    try { setCheck(await api.send("/replay/check", "POST", { app, target, days })); } catch (problem) { setError(sentence(plainReplay((problem as Error).message).text)); }
  };

  // The check is asked about once a second while it runs. The effect is cleaned up when the check or the screen goes away.
  const checkId = check && check.id, checkState = check && check.state, checkDone = check && check.done;
  useEffect(() => {
    if (!checkId || checkState !== "running") return;
    let live = true;
    const timer = setTimeout(async () => {
      try { const next = await api.get<Req>("/replay/check/" + checkId); if (live) setCheck(next); } catch { /* the check stops being asked about */ }
    }, checkDone === undefined || checkDone === 0 ? 800 : 1000);
    return () => { live = false; clearTimeout(timer); };
  }, [checkId, checkState, checkDone, check]);

  const armTrace = async (request: Req, mode: string, node: Req) => {
    const body: Req = { app, endpoint: request.trace ? request.trace.endpoint : endpointShape(request), mode };
    if (mode === "lines") { body.class = node[1]; body.method = node[2]; body.from = node[3]; body.to = node[4]; }
    try { setTraceCmd(await api.send("/requests/trace", "POST", body)); setFailure(""); } catch (problem) { setFailure((problem as Error).message); }
    setTraceTick((n) => n + 1);
  };

  // While the next request like this one is awaited, ask every two seconds. Cleaned up when it arrives, expires or the screen goes away.
  useEffect(() => {
    if (!app || !traceCmd || traceCmd.state !== "waiting") return;
    let live = true;
    const timer = setTimeout(async () => {
      try { const next = await api.get<Req>("/requests/trace?app=" + encodeURIComponent(app)); if (live) setTraceCmd(next); } catch { /* the next poll tries again */ }
      if (live) setTraceTick((n) => n + 1);
    }, 2000);
    return () => { live = false; clearTimeout(timer); };
  }, [app, traceCmd, traceTick]);

  /** "Watch line N" opens the class with line N selected and starts nothing: the watch starts on the button in the code. */
  const watchLine = async (className: string, line: number) => {
    setWatchNote("");
    let found: Req;
    try { found = await api.get<Req>("/source?app=" + encodeURIComponent(app) + "&class=" + encodeURIComponent(className)); } catch { found = { found: false, connected: false }; }
    if (!found || !found.found || !Array.isArray(found.lines)) {
      setWatchNote("Line " + line + " cannot be shown: " + (found && found.connected ? "this class's source file was not found" : "source is not connected") + ".");
      return;
    }
    if (line < 1 || line > found.lines.length) { setWatchNote("Line " + line + " is not in " + String(found.file || className).split("/").pop() + " as Lupa has it, so it cannot be selected."); return; }
    askFocus(className, line);
    go({ name: "class", className, watchId: null });
  };

  const sourceOf = (className: string) => src[app + "|" + className];
  const wantSource = (className: string) => {
    const key = app + "|" + className;
    if (key in src) return;
    setSrc((now) => (key in now ? now : { ...now, [key]: null }));
    api.get<Req>("/source?app=" + encodeURIComponent(app) + "&class=" + encodeURIComponent(className))
      .then((found) => setSrc((now) => ({ ...now, [key]: found })))
      .catch(() => setSrc((now) => ({ ...now, [key]: { found: false } })));
  };

  const toggleQueries = async () => {
    const next = !qsOpen;
    setQsOpen(next);
    if (next && qsFor !== app) {
      try { setQsList(await api.get<Req[]>("/requests/queries?app=" + encodeURIComponent(app))); setQsFor(app); } catch (problem) { setQsList([]); setFailure((problem as Error).message); }
    }
  };

  return {
    app, me, write, screen, setScreen, watchLine, filters, list, info, open, setOpen, loaded, failure, setFailure, page, setPage, tab, setTab, frame, setFrame, level, setLevel, logq, setLogq,
    traceCmd, load, loadOlder, wanted, setFilter, toggleFilter, clearFilters, search, openRequest, leave, armTrace, sourceOf, wantSource,
    targets, target, setTargetId, result, busy, check, days, setDays, form, setForm, showForm, setShowForm, error, setError, formError, setFormError, formField, watchNote,
    setCapture, sendAgain, removeTarget, addTarget, startCheck, qsOpen, qsList, toggleQueries
  };
}

export type C = ReturnType<typeof useRequests>;

/** A sentence from the server or this file, started with a capital and ended with a full stop. */
export const sentence = (text: string): string => { const t = String(text || "").trim(); return t === "" ? t : t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : "."); };

export function endpointShape(request: Req): string {
  return request.method + " " + String(request.path).replace(/\/[0-9]+(?=\/|$)/g, "/{id}").replace(/\/[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}(?=\/|$)/g, "/{id}");
}
