import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { View } from "@lupa/core";
import { fromHash, newestWatch, shortClass, themeChoice, toHash, type ThemeChoice } from "@lupa/core";
import { api, mem, setToken, type AppInfo, type Me, type Method, type Probe } from "./lupa";
import { SignIn, SignInWaiting } from "./SignIn";
import { ClassView } from "./ClassView";
import { Home } from "./Home";
import { Requests } from "./Requests";
import { AllWatches } from "./AllWatches";
import { Connect } from "./Connect";
import { Settings } from "./Settings";
import { HistoryOverlay } from "./Drawer";
import { Rail } from "./Rail";
import { FoldButton, Slim, useFold } from "./Fold";
import { MenuPanel, PageFrame, TopBar, placeOf, type PlaceKey } from "./Shell";
import { recentClasses } from "./recent";
import { giveMethods } from "./describe";
import { askFocusNow, focusHeading } from "./focus";
import type { Shared } from "./shared";

function applyTheme(choice: ThemeChoice) {
  if (choice === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = choice;
}

/** A typed address #/history opens the page behind first (Home), then the overlay as one step on top, so Back and Close have somewhere to go. */
if (typeof location !== "undefined" && location.hash === "#/history") {
  history.replaceState(null, "", "#/");
  history.pushState({ layer: "history" }, "", "#/history");
}

const NARROW = 1100;
const CHOSEN = "lupa.app";
const sameView = (a: View | null, b: View | null) => a !== null && b !== null && toHash(a) === toHash(b);

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth <= NARROW);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth <= NARROW);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return narrow;
}

export function App() {
  const [token, setTokenState] = useState<string | null>(() => { try { return sessionStorage.getItem("lupa.session"); } catch { return null; } });
  const [message, setMessage] = useState("");
  const [restoring, setRestoring] = useState(() => { try { return Boolean(sessionStorage.getItem("lupa.session")); } catch { return false; } });   // a saved session is being checked on page load: the sign-in form is not drawn until it is known
  const [me, setMe] = useState<Me | null>(null);
  const [apps, setApps] = useState<AppInfo[]>([]);
  const [serial, setSerial] = useState(0);
  const [appsLoaded, setAppsLoaded] = useState(false);
  const [runLabel, setRunLabel] = useState<string | null>(null);
  const [probes, setProbes] = useState<Probe[]>([]);
  // The application the person chose. It is kept for this tab, so a reload does not go back to the first one, and it is not forgotten
  // when the program is missing from one answer: `app` below is the chosen one while it is listed, else the first listed.
  const [chosen, setChosen] = useState<string>(() => { try { return sessionStorage.getItem(CHOSEN) ?? ""; } catch { return ""; } });
  const [probesLoaded, setProbesLoaded] = useState(false);
  const [linkNote, setLinkNote] = useState("");
  const looked = useRef("");
  const setApp = useCallback((next: string) => {
    setChosen(next);
    try { sessionStorage.setItem(CHOSEN, next); } catch { /* stays for this page only */ }
  }, []);
  const [view, setView] = useState<View>(() => fromHash(location.hash));
  const [status, setStatus] = useState("");
  const [historyOpen, setHistoryOpen] = useState(() => location.hash === "#/history");
  const [menu, setMenu] = useState(false);
  const menuWas = useRef(false);
  /** Set when a place was chosen in the Menu: the focus then goes to the heading of the new page, not back to the Menu button. */
  const wantHeading = useRef(false);
  useEffect(() => {
    // While the Menu is open the page behind and the top bar take no Tab and are not read out (a click on the top bar closes the Menu).
    const parts = Array.from(document.querySelectorAll<HTMLElement>("main.view, .shellcrumbs, nav[aria-label='Watches and classes'], header.top"));
    for (const el of parts) { if (menu) el.setAttribute("inert", ""); else if (menuWas.current) el.removeAttribute("inert"); }
    if (menuWas.current && !menu && !wantHeading.current) document.querySelector<HTMLElement>(".menubtn")?.focus();
    menuWas.current = menu;
  }, [menu, view]);
  const [railOpen, setRailOpen] = useState(false);
  const railWas = useRef(false);
  useEffect(() => {
    // The list sheet closed (Esc, Back, the dim layer): the focus goes back to the list button in the top bar, unless a page took it.
    if (railWas.current && !railOpen) {
      const active = document.activeElement;
      if (!active || active === document.body) document.querySelector<HTMLElement>(".railbtn")?.focus();
    }
    railWas.current = railOpen;
  }, [railOpen]);
  const [from, setFrom] = useState<View | null>(null);
  const [files, setFiles] = useState<Record<string, string>>({});
  const [outline, setOutline] = useState<{ className: string; methods: Method[] } | null>(null);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [railFolded, setRailFolded] = useFold("rail", false);
  const narrow = useNarrow();
  const shown = useRef<View>(view);

  useEffect(() => applyTheme(themeChoice(mem)), []);

  // Where the person came from, for the Back button. Another watch of the class that is open is not another place:
  // "Back to X" while X is on the screen says nothing.
  const arrived = (at: View) => {
    const was = shown.current;
    if (sameView(was, at)) return;
    shown.current = at;
    if (!(was.name === "class" && at.name === "class" && was.className === at.className)) setFrom(was);
  };
  useEffect(() => arrived(view), [view]);

  const signOut = useCallback((text?: string) => {
    setToken(null); setTokenState(null); setMe(null); setMessage(text ?? "");
    try { sessionStorage.removeItem("lupa.session"); sessionStorage.removeItem(CHOSEN); } catch { /* nothing kept */ }
    setChosen("");
  }, []);

  const known = useRef<Set<string> | null>(null);
  const viewName = useRef("");
  viewName.current = view.name;
  const refresh = useCallback(async () => {
    try {
      const list = await api.get<AppInfo[]>("/apps");
      setApps(list); setAppsLoaded(true);
      const fresh = known.current ? list.filter((a) => !known.current!.has(a.app)) : [];
      known.current = new Set(list.map((a) => a.app));
      const joined = viewName.current === "connect" || viewName.current === "home" ? fresh[fresh.length - 1]?.app : undefined;
      if (joined) setApp(joined);
      setProbes(await api.get<Probe[]>("/probes"));
      setProbesLoaded(true);
      setStatus("");
    } catch (failure) {
      if ((failure as { status?: number }).status === 401) { signOut("Please sign in again."); return; }
      setStatus("Lost contact with the server: " + (failure as Error).message);
    }
  }, [signOut, setApp]);

  useEffect(() => {
    if (!token) return;
    setToken(token);
    let live = true;
    api.get<Me>("/me").then((who) => {
      if (!live) return;
      setMe(who); setRestoring(false);
      try { sessionStorage.setItem("lupa.session", token); } catch { /* stays for this page only */ }
      refresh();
    }).catch((failure) => { if (live) { setRestoring(false); signOut(failure.status === 401 ? "That token was not accepted." : "Could not reach the server: " + failure.message); } });
    const timer = setInterval(refresh, 4000);
    return () => { live = false; clearInterval(timer); };
  }, [token, refresh, signOut]);

  // The Menu and the narrow-screen rail are one step in the browser history each: Back closes them.
  useEffect(() => {
    const on = () => {
      const overlay = location.hash === "#/history";
      setHistoryOpen(overlay);
      if (!overlay) setView(fromHash(location.hash));   // the page behind the overlay keeps its place
      const layer = (history.state as { layer?: string } | null)?.layer;
      setMenu(layer === "menu");
      setRailOpen(layer === "rail");
    };
    window.addEventListener("popstate", on);
    window.addEventListener("hashchange", on);
    return () => { window.removeEventListener("popstate", on); window.removeEventListener("hashchange", on); };
  }, []);

  const openLayer = useCallback((layer: "menu" | "rail") => {
    history.pushState({ layer }, "", location.href);
    setMenu(layer === "menu"); setRailOpen(layer === "rail");
  }, []);
  const closeLayer = useCallback(() => {
    if ((history.state as { layer?: string } | null)?.layer) history.back();
    else { setMenu(false); setRailOpen(false); }
  }, []);
  const closeHistory = useCallback(() => {
    if ((history.state as { layer?: string } | null)?.layer === "history") history.back();
    else { history.replaceState(null, "", "#/"); setHistoryOpen(false); setView(fromHash("#/")); }
  }, []);

  /** What `go` needs to know now: which application is open, and who owns a watch. */
  const now = useRef<{ app: string; probes: Probe[] }>({ app: "", probes: [] });
  /** The address of a class names its application, so a reload, a second tab or a colleague opens the same one. */
  const withApp = (next: View): View => {
    if (next.name !== "class" || next.app) return next;
    const owner = next.watchId ? now.current.probes.find((p) => p.id === next.watchId)?.app : undefined;
    const name = owner ?? now.current.app;
    return name ? { ...next, app: name } : next;
  };
  const go = useCallback((wantedView: View) => {
    const next = withApp(wantedView);
    const hash = toHash(next);
    const inLayer = Boolean((history.state as { layer?: string } | null)?.layer);
    if (inLayer) history.replaceState(null, "", hash);   // the layer's step is used up: choosing something leaves it
    else if (location.hash !== hash) history.pushState(null, "", hash);
    setMenu(false); setRailOpen(false); setHistoryOpen(false); setSerial((n) => n + 1);
    setView(next);
  }, []);

  useEffect(() => {
    if (!wantHeading.current) return;
    wantHeading.current = false;
    focusHeading();
  }, [serial]);

  // An application that was disconnected leaves the list, but its watches and their values stay: a watch of it can still be opened.
  const openWatch = view.name === "class" && view.watchId ? probes.find((p) => p.id === view.watchId) : undefined;
  const left = openWatch && !apps.some((a) => a.app === openWatch.app) ? openWatch.app : null;
  // The application the address names comes first, already in the first drawing: a class must not open in another one for a moment.
  const named = view.name === "class" ? view.app ?? "" : "";
  const app = left ?? [named, chosen].find((name) => apps.some((a) => a.app === name)) ?? apps[0]?.app ?? "";
  now.current = { app, probes };

  // An address opens the application it names; one to a watch opens the application that owns the watch, so the chip and the page
  // agree. One that names none (typed by hand, or an old link) opens the class where it is: in the chosen application if that has
  // it, else in another one that does. Then the address says which.
  const wanted = view.name === "class" ? view.watchId : null;
  const wantedClass = view.name === "class" ? view.className : "";
  useEffect(() => {
    if (!me || !appsLoaded || !probesLoaded) return;
    if (!wantedClass) { setLinkNote(""); return; }
    const owner = wanted ? probes.find((p) => p.id === wanted) : undefined;
    const settle = (name: string) => {
      if (name !== app) setApp(name);
      if (name === named) return;
      const next: View = { name: "class", className: wantedClass, watchId: wanted, app: name };
      history.replaceState(history.state, "", toHash(next));
      shown.current = next;   // the same place, so Back keeps saying where the person came from
      setView(next);
    };
    if (owner) { setLinkNote(""); settle(owner.app); return; }
    setLinkNote(wanted ? "There is no watch with the id " + wanted + " on this server. It may have been removed, or the link may be wrong. The class is shown without it." : "");
    if (named) {
      if (apps.some((a) => a.app === named)) { if (named !== chosen) setApp(named); }
      else if (!wanted) setLinkNote("The application " + named + " of this address is not connected now" + (app ? ", so the class is looked for in " + app : "") + ".");
      return;
    }
    if (!app) return;
    if (probes.some((p) => p.app === app && p.class === wantedClass)) { settle(app); return; }
    const tried = app + "|" + wantedClass;
    if (looked.current === tried) return;
    looked.current = tried;
    const has = async (name: string) => {
      const at = "?app=" + encodeURIComponent(name);
      try { if ((await api.get<string[]>("/classes" + at + "&q=" + encodeURIComponent(wantedClass))).includes(wantedClass)) return true; } catch { /* asked for its source instead */ }
      try { return Boolean((await api.get<{ found?: boolean }>("/source" + at + "&class=" + encodeURIComponent(wantedClass)))?.found); } catch { return false; }
    };
    let live = true;
    (async () => {
      const watching = new Set(probes.filter((p) => p.class === wantedClass).map((p) => p.app));
      const others = apps.map((a) => a.app).filter((name) => name !== app).sort((a, b) => Number(watching.has(b)) - Number(watching.has(a)));
      for (const name of [app, ...others]) {
        if (await has(name)) { if (live) settle(name); else looked.current = ""; return; }
      }
    })();
    return () => { live = false; };
  }, [me, appsLoaded, probesLoaded, wanted, wantedClass, named, probes, apps, app, chosen, setApp]);

  if (token && !me && restoring) return <SignInWaiting text="Checking your session" />;
  if (!token || !me) return <SignIn message={message} onToken={(value) => { setMessage(""); setTokenState(value); }} />;

  // app is "" only while no program is connected; hasApp says so, so a page never prints an empty name.
  const hasApp = apps.length > 0 && app !== "";
  const shared: Shared = { app: hasApp ? app : "", hasApp, setApp, me, probes, apps, go, setStatus, refresh };
  const fileOf = (className: string) => files[className] ?? shortClass(className);
  const label = (v: View): string => v.name === "home" ? "Home" : v.name === "class" ? fileOf(v.className) : v.name === "all" ? "All watches" : v.name === "requests" ? "Requests" : v.name === "connect" ? "Apps and connect" : "Settings";
  const here = view.name === "class" && runLabel ? runLabel : label(view);
  const backLabel = railOpen ? (view.name === "class" ? "the code" : here) : menu ? here : view.name === "home" ? null : from && !sameView(from, view) ? label(from) : "Home";
  const onBack = () => {
    if (menu || railOpen) closeLayer();
    else go(from && !sameView(from, view) ? from : { name: "home" });
  };

  const openClass = (className: string, watchId: string | null) => go({ name: "class", className, watchId });
  const showWatch = (className: string, watchId: string) => {
    const next = withApp({ name: "class", className, watchId });
    history.replaceState(history.state, "", toHash(next));
    arrived(next);   // asked for by the class while it opens, so before this page has noted where the person came from
    setView(next);
  };
  const place = (key: PlaceKey) => {
    if (key === "history") {
      // The Menu's own step becomes the History step: one step in the browser history, address #/history.
      if ((history.state as { layer?: string } | null)?.layer) history.replaceState({ layer: "history" }, "", "#/history");
      else history.pushState({ layer: "history" }, "", "#/history");
      setMenu(false); setRailOpen(false); setHistoryOpen(true);
      return;
    }
    wantHeading.current = true;
    if (key === "workspace") {
      const last = recentClasses(app, probes, me.name)[0];
      go(last && app ? { name: "class", className: last, watchId: newestWatch(probes, app, last, me.name) } : { name: "home" });
      return;
    }
    go({ name: key === "all" ? "all" : key === "apps" ? "connect" : key });
  };
  const hasRail = view.name === "home" || view.name === "class";
  const currentClass = view.name === "class" ? view.className : undefined;
  const methods = outline && outline.className === currentClass ? outline.methods : undefined;

  const rail = hasRail && (
    railFolded && !narrow ? <Slim which="rail" label="Classes and watches" onOpen={() => setRailFolded(false)} /> :
    narrow && !railOpen ? null : (
      <Rail app={app} me={me} probes={probes} className={currentClass} methods={methods} watchId={view.name === "class" ? view.watchId : null} activeLine={view.name === "class" ? activeLine : null}
        drawer={narrow} onOpen={openClass} onAll={() => go({ name: "all" })}
        onMethod={(className, method) => { askFocusNow(className, method.line); if (className !== currentClass) openClass(className, null); else if (railOpen) closeLayer(); }}
        fold={narrow ? undefined : <FoldButton which="rail" label="Classes and watches" onFold={() => setRailFolded(true)} />} />
    )
  );

  const pageName = label(view);
  const frame = (child: ReactNode) => <PageFrame current={placeOf(view)} app={app} page={pageName} onPlace={place} onHome={() => go({ name: "home" })}>{child}</PageFrame>;

  return (
    <div className="app">
      {view.name === "class" && !menu && !railOpen && !historyOpen && (
        <a className="skip-code" href="#workspace-code" onClick={(event) => {
          event.preventDefault(); // Keep the current hash route and watch selection.
          const code = document.getElementById("workspace-code");
          (code?.querySelector<HTMLElement>('[tabindex="0"][role="option"]') ?? code)?.focus();
        }}>Skip to the code</a>
      )}
      <TopBar shared={shared} apps={apps} me={me} view={view} backLabel={backLabel} onBack={onBack}
        onPickApp={(next) => { setApp(next); go({ name: "home" }); }}
        menuOpen={menu} onMenu={() => (menu ? closeLayer() : openLayer("menu"))}
        rail={narrow && hasRail ? { open: railOpen, onToggle: () => (railOpen ? closeLayer() : openLayer("rail")) } : null} narrow={narrow} />
      {menu && <MenuPanel app={app} me={me} current={placeOf(view)} from={here} onPlace={place} onClose={closeLayer} onSignOut={() => { setMenu(false); signOut(); }} />}
      {railOpen && <RailLayer from={here} onClose={closeLayer} />}
      {historyOpen && <HistoryOverlay to={view.name === "class" ? "the code" : here} onClose={closeHistory} />}
      <p className="problem bar" role="status" aria-live="polite">{status || linkNote}</p>
      <main className="view" aria-label={pageName}>
        {view.name === "class" ? (
          <div className="cls">
            {rail}
            <ClassView key={app + "/" + view.className} app={app} className={view.className} watchId={view.watchId} me={me} probes={probes} apps={apps}
              onOpen={openClass} onShow={showWatch}
              onChanged={refresh} onStatus={setStatus} onAll={() => go({ name: "all" })}
              onInfo={(className, info) => {
                if (info.file) setFiles((cur) => (cur[className] === info.file ? cur : { ...cur, [className]: info.file as string }));
                if (info.methods) { giveMethods(app, className, info.methods); setOutline((cur) => (cur && cur.className === className && cur.methods === info.methods ? cur : { className, methods: info.methods as Method[] })); }
              }}
              onBackLabel={setRunLabel} onLine={setActiveLine} onGoHome={() => go({ name: "home" })} />
          </div>
        ) : view.name === "home" ? (
          <div className="cls homewrap">
            {rail}
            <Home loaded={appsLoaded} shared={shared} app={app} probes={probes} me={me} onOpen={openClass}
              onAll={() => go({ name: "all" })} onRequests={() => go({ name: "requests" })}
              onStop={async (p) => { try { await api.send("/probes/" + encodeURIComponent(p.id), "DELETE"); } catch (f) { setStatus("Could not stop it: " + (f as Error).message); } await refresh(); }} />
          </div>
        ) : view.name === "requests" ? frame(<Requests key={serial} {...shared} />)
          : view.name === "all" ? frame(<AllWatches {...shared} />)
          : view.name === "connect" ? frame(<Connect {...shared} />)
          : frame(<Settings {...shared} />)}
      </main>
    </div>
  );
}

/** Narrow screens: the dim layer behind the rail drawer, with the note that says how to leave it. */
function RailLayer({ from, onClose }: { from: string; onClose(): void }) {
  useEffect(() => {
    const on = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", on, true);
    return () => document.removeEventListener("keydown", on, true);
  }, [onClose]);
  return (
    <>
      <div className="menuscrim" onClick={onClose} />
      <div className="raillayernote" role="note"><b>Esc or Back closes this list.</b>{" You are back at " + from + ", with nothing lost."}</div>
    </>
  );
}
