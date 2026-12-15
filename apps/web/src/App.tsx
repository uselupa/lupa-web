import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { View } from "@lupa/core";
import { newestWatch, shortClass, themeChoice, toHash, type ThemeChoice } from "@lupa/core";
import { api, mem, setToken, type AppInfo, type Me, type Method, type Probe } from "./lupa";
import { SignIn, SignInWaiting } from "./SignIn";
import { ClassView } from "./ClassView";
import { Home } from "./Home";
import { Requests } from "./Requests";
import { AllWatches } from "./AllWatches";
import { Connect } from "./Connect";
import { Settings } from "./Settings";
import { Drawer } from "./Drawer";
import { historyHash, readAddress } from "./historyRoute";
import { Rail } from "./Rail";
import { FoldButton, Slim, useFold } from "./Fold";
import { MenuPanel, PageFrame, TopBar, placeOf, type PlaceKey } from "./Shell";
import { recentClasses } from "./recent";
import { giveMethods } from "./describe";
import { askFocusNow } from "./focus";
import type { Shared } from "./shared";

function applyTheme(choice: ThemeChoice) {
  if (choice === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = choice;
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
  const [view, setView] = useState<View>(() => readAddress(location.hash).view);
  const [status, setStatus] = useState("");
  const [inHistory, setInHistory] = useState(() => readAddress(location.hash).inHistory);
  const [menu, setMenu] = useState(false);
  const obscuredBefore = useRef(false);
  const historyOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const parts = Array.from(document.querySelectorAll<HTMLElement>("main.view, header .shellcrumbs, nav[aria-label='Watches and classes']"));
    const obscured = menu || inHistory;
    for (const el of parts) el.toggleAttribute("inert", obscured);
    if (obscuredBefore.current && !obscured) {
      const opener = historyOpener.current;
      (opener?.isConnected ? opener : document.querySelector<HTMLElement>(".menubtn"))?.focus();
      historyOpener.current = null;
    }
    obscuredBefore.current = obscured;
  }, [menu, inHistory, view]);
  const [railOpen, setRailOpen] = useState(false);
  const [from, setFrom] = useState<View | null>(null);
  const [files, setFiles] = useState<Record<string, string>>({});
  const [outline, setOutline] = useState<{ className: string; methods: Method[] } | null>(null);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [railFolded, setRailFolded] = useFold("rail", false);
  const narrow = useNarrow();
  const shown = useRef<View>(view);

  useEffect(() => applyTheme(themeChoice(mem)), []);

  // Where the person came from, for the Back button.
  useEffect(() => {
    if (!sameView(shown.current, view)) { setFrom(shown.current); shown.current = view; }
  }, [view]);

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

  // Menu, rail and History use a browser history step so Back closes the layer.
  useEffect(() => {
    const on = () => {
      const address = readAddress(location.hash);
      setView(address.view); setInHistory(address.inHistory);
      const layer = (history.state as { layer?: string } | null)?.layer;
      setMenu(!address.inHistory && layer === "menu");
      setRailOpen(!address.inHistory && layer === "rail");
    };
    window.addEventListener("popstate", on);
    window.addEventListener("hashchange", on);
    return () => { window.removeEventListener("popstate", on); window.removeEventListener("hashchange", on); };
  }, []);

  const openLayer = useCallback((layer: "menu" | "rail") => {
    const address = readAddress(location.hash);
    if (address.inHistory && history.state?.layer === "history") history.replaceState({ layer }, "", toHash(address.view));
    else history.pushState({ layer }, "", address.inHistory ? toHash(address.view) : location.href);
    setInHistory(false);
    setMenu(layer === "menu"); setRailOpen(layer === "rail");
  }, []);
  const closeLayer = useCallback(() => {
    if ((history.state as { layer?: string } | null)?.layer) history.back();
    else { setMenu(false); setRailOpen(false); }
  }, []);

  const go = useCallback((next: View) => {
    const hash = toHash(next);
    const inLayer = Boolean((history.state as { layer?: string } | null)?.layer);
    if (inLayer) history.replaceState(null, "", hash);   // the layer's step is used up: choosing something leaves it
    else if (location.hash !== hash) history.pushState(null, "", hash);
    setMenu(false); setRailOpen(false); setInHistory(false); setSerial((n) => n + 1);
    setView(next);
  }, []);

  const closeHistory = useCallback(() => {
    if (!readAddress(location.hash).inHistory) return;
    if (history.state?.layer === "history") history.back();
    else {
      // Direct/shared links have no underlying History step in this tab.
      history.replaceState(null, "", toHash(readAddress(location.hash).view));
      setInHistory(false);
    }
  }, []);

  const app = apps.some((a) => a.app === chosen) ? chosen : apps[0]?.app ?? "";

  // A link to a watch opens the application that owns the watch, so the chip and the page agree. A link to a class that only another application has does the same.
  const wanted = view.name === "class" ? view.watchId : null;
  const wantedClass = view.name === "class" ? view.className : "";
  useEffect(() => {
    if (!me || !appsLoaded || !probesLoaded) return;
    if (!wantedClass) { setLinkNote(""); return; }
    if (wanted) {
      const owner = probes.find((p) => p.id === wanted);
      if (owner) { setLinkNote(""); if (owner.app !== app) setApp(owner.app); return; }
      setLinkNote("There is no watch with the id " + wanted + " on this server. It may have been removed, or the link may be wrong. The class is shown without it.");
      return;
    }
    setLinkNote("");
    if (!app || probes.some((p) => p.app === app && p.class === wantedClass)) return;
    const other = probes.find((p) => p.app !== app && p.class === wantedClass);
    if (other) { setApp(other.app); return; }
    const tried = app + "|" + wantedClass;
    if (looked.current === tried) return;
    looked.current = tried;
    const has = async (name: string) => { try { const found = await api.get<{ found?: boolean }>("/source?app=" + encodeURIComponent(name) + "&class=" + encodeURIComponent(wantedClass)); return Boolean(found && found.found); } catch { return false; } };
    let live = true;
    (async () => {
      if (await has(app)) return;
      for (const a of apps) if (a.app !== app && await has(a.app)) { if (live) setApp(a.app); return; }
    })();
    return () => { live = false; };
  }, [me, appsLoaded, probesLoaded, wanted, wantedClass, probes, apps, app, setApp]);

  if (token && !me && restoring) return <SignInWaiting text="Checking your session" />;
  if (!token || !me) return <SignIn message={message} onToken={(value) => { setMessage(""); setTokenState(value); }} />;

  // app is "" only while no program is connected; hasApp says so, so a page never prints an empty name.
  const hasApp = apps.length > 0 && app !== "";
  const shared: Shared = { app: hasApp ? app : "", hasApp, setApp, me, probes, apps, go, setStatus, refresh };
  const fileOf = (className: string) => files[className] ?? shortClass(className);
  const label = (v: View): string => v.name === "home" ? "Home" : v.name === "class" ? fileOf(v.className) : v.name === "all" ? "All watches" : v.name === "requests" ? "Requests" : v.name === "connect" ? "Apps and connect" : "Settings";
  const here = view.name === "class" && runLabel ? runLabel : label(view);
  const backLabel = railOpen ? (view.name === "class" ? "the code" : here) : menu || inHistory ? here : view.name === "home" ? null : from && !sameView(from, view) ? label(from) : "Home";
  const onBack = () => {
    if (inHistory) closeHistory();
    else if (menu || railOpen) closeLayer();
    else go(from && !sameView(from, view) ? from : { name: "home" });
  };

  const openClass = (className: string, watchId: string | null) => go({ name: "class", className, watchId });
  const place = (key: PlaceKey) => {
    if (key === "history") {
      if (inHistory) return;
      historyOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const hash = historyHash(view);
      // Selecting History in Menu consumes that step, so Back returns straight to the page.
      if (history.state?.layer) history.replaceState({ layer: "history" }, "", hash);
      else history.pushState({ layer: "history" }, "", hash);
      setMenu(false); setRailOpen(false); setInHistory(true);
      return;
    }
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
      <TopBar shared={shared} apps={apps} me={me} view={view} backLabel={backLabel} onBack={onBack}
        onPickApp={(next) => { setApp(next); go({ name: "home" }); }}
        menuOpen={menu} onMenu={() => (menu ? closeLayer() : openLayer("menu"))}
        rail={narrow && hasRail ? { open: railOpen, onToggle: () => (railOpen ? closeLayer() : openLayer("rail")) } : null} narrow={narrow} />
      {menu && <MenuPanel app={app} me={me} current={placeOf(view)} from={here} onPlace={place} onClose={closeLayer} onSignOut={() => { setMenu(false); signOut(); }} />}
      {railOpen && <RailLayer from={here} onClose={closeLayer} />}
      {inHistory && <Drawer {...shared} onClose={closeHistory} />}
      <p className="problem bar" role="status" aria-live="polite">{status || linkNote}</p>
      <main className="view" aria-label={pageName}>
        {view.name === "class" ? (
          <div className="cls">
            {rail}
            <ClassView key={app + "/" + view.className} app={app} className={view.className} watchId={view.watchId} me={me} probes={probes} apps={apps}
              onOpen={openClass}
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
