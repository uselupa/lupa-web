import { useEffect, useState } from "react";
import { native, serverBase, setToken, url } from "./lupa";
import { Logo } from "./Logo";

/** Which field a failed sign-in is about. The server's own words are shown under that field. */
type Field = "password" | "code" | "token" | "form";

/** The card with only the logo and one short line: shown while the saved session is checked on page load and while the server is asked whether it has an account, so the form is never half drawn. */
export function SignInWaiting({ text }: { text: string }) {
  return (
    <main className="signin" aria-label="Sign in to Lupa" aria-busy="true">
      <div className="sirow">
        <section className="door siwaiting" aria-label={text}>
          <div className="brand big"><Logo /></div>
          <p className="siwait" role="status"><i aria-hidden="true" />{text}</p>
        </section>
      </div>
    </main>
  );
}

/** Sign in, create the first account, or sign in with a token. One card; while the server has no account it also shows the terminal line that carries the setup code. */
export function SignIn({ onToken, message }: { onToken: (token: string) => void; message: string }) {
  const [firstAccount, setFirstAccount] = useState(false);   // the server has no account yet
  const [wantsSignIn, setWantsSignIn] = useState(false);     // "Already have an account? Sign in"
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [raw, setRaw] = useState("");
  const [problem, setProblem] = useState<{ field: Field; text: string } | null>(null);
  const [signing, setSigning] = useState<null | "password" | "token">(null);
  const [server, setServer] = useState(serverBase());
  const [needAddress, setNeedAddress] = useState(() => serverBase() !== "" || native());   // true once the address must be asked for: lupa.server is set, the app is native, or the server did not answer; on a normal same-origin load it never shows. It stays true so the field does not vanish while it is typed in.
  const [reached, setReached] = useState(true);
  const [asked, setAsked] = useState(false);   // the server has answered (or not) whether it has an account: until then only the logo is drawn, so the heading does not change under the person
  const setup = firstAccount && !wantsSignIn;
  const address = server || window.location.origin;

  useEffect(() => {
    setReached(true);
    fetch(url("/session")).then((r) => r.json()).then((first) => { setFirstAccount(Boolean(first.firstAccountNeeded)); if (serverBase() !== "") setNeedAddress(true); setReached(true); setAsked(true); })
      .catch(() => { setNeedAddress(true); setReached(false); setAsked(true); });
  }, [server]);

  const unreachable = (failure: unknown) => "Could not reach the server at " + address + ": " + (failure as Error).message + ". Check that the server is running.";
  const here = (field: Field) => (problem && problem.field === field ? problem.text : "");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (signing) return;
    const body: Record<string, string> = { name: name.trim(), password };
    if (setup) body.setupCode = code.trim();
    setProblem(null);
    setSigning("password");
    try {
      const response = await fetch(url("/session"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const answer = await response.json().catch(() => ({}));
      if (!response.ok) {
        const text = response.status === 401 ? "the name or the password is not right" : String(answer.error || "the server answered " + response.status);
        if (response.status === 403) { setFirstAccount(true); setWantsSignIn(false); }
        setProblem({ field: response.status === 401 ? "password" : response.status === 403 ? "code" : "form", text });
        setSigning(null);
        return;
      }
      setPassword("");
      setToken(answer.token);
      onToken(answer.token);
    } catch (failure) { setProblem({ field: "form", text: unreachable(failure) }); setSigning(null); }
  }

  async function useToken(event: React.FormEvent) {
    event.preventDefault();
    const token = raw.trim();
    if (!token || signing) return;
    setProblem(null);
    setSigning("token");
    try {
      const response = await fetch(url("/me"), { headers: { Authorization: "Bearer " + token } });
      if (!response.ok) { setProblem({ field: "token", text: response.status === 401 ? "That token was not accepted." : "the server answered " + response.status }); setSigning(null); return; }
      setToken(token);
      onToken(token);
    } catch (failure) { setProblem({ field: "token", text: unreachable(failure) }); setSigning(null); }
  }

  const tokenOpen = Boolean(message && message.includes("token")) || problem?.field === "token";
  const field = (which: Field, extra?: string) => ({ "aria-invalid": here(which) ? true : undefined, "aria-describedby": here(which) ? "si-err-" + which : undefined, className: extra });
  const note = (which: Field) => here(which) ? <div className="sierr" id={"si-err-" + which} role="alert">{here(which)}</div> : null;

  if (!asked) return <SignInWaiting text="Contacting the server" />;

  return (
    <main className="signin" aria-label="Sign in to Lupa">
      <div className="sirow">
        <section className="door" aria-label={setup ? "Create the first account" : "Sign in"}>
          <div className="brand big"><Logo /></div>
          <h1>{setup ? "Create the first account" : "Sign in"}</h1>
          {setup && <p className="sub">This server has no accounts yet. The account you make now can see and change every application.</p>}
          {message && !problem && <p className="sinote" role="status">{message}</p>}
          <form onSubmit={submit} noValidate className={setup ? "setup" : undefined}>
            <label><b>Name</b><input value={name} placeholder="Your name" onChange={(e) => setName(e.target.value)} autoComplete="username" required /></label>
            <label><b>Password</b><input type="password" value={password} placeholder="A password" onChange={(e) => setPassword(e.target.value)} autoComplete={setup ? "new-password" : "current-password"} required {...field("password")} />{note("password")}</label>
            {setup && (
              <label><b>Setup code, printed in the server's output</b>
                <input value={code} placeholder="From the server output" onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} {...field("code", "mono")} />
                {note("code")}
                <span className="sihelp">Look in the terminal where you started the Lupa server. It printed one line: no account yet, open the web screen and create the first one with this setup code. The code is at the end of that line.</span>
              </label>
            )}
            {signing === "password"
              ? <span className="sibusy" role="status"><i aria-hidden="true" />Signing in...</span>
              : <button type="submit" className="primary wide">{setup ? "Create account and sign in" : "Sign in"}</button>}
            {note("form")}
          </form>
          {setup && <p className="siswitch">Already have an account? <button type="button" className="linkbtn" onClick={() => { setWantsSignIn(true); setProblem(null); }}>Sign in</button>, or use an access token.</p>}
          <details className="sitoken" open={tokenOpen || undefined}>
            <summary>Use an access token instead</summary>
            <form onSubmit={useToken}>
              <label><b>Access token</b><input type="password" value={raw} placeholder="Paste the token" onChange={(e) => setRaw(e.target.value)} autoComplete="off" {...field("token")} />{note("token")}</label>
              <span className="sihelp">A token is a long key given when the server started (the --user name:token option). It signs you in without a password.</span>
              <div className="sibtns">
                <button type="submit" className="primary" aria-disabled={signing === "token" || undefined}>Sign in with the token</button>
                {signing === "token" && <span className="sidash" role="status">Signing in...</span>}
              </div>
              {signing === "token" && <div className="sibusyline" role="status"><i aria-hidden="true" />Signing in. If this takes more than 10 seconds, check that the server is running.</div>}
            </form>
          </details>
          {needAddress && <details className="siserver" open>
            <summary>Server address</summary>
            <label><span className="muted">The Lupa server this page signs in to.</span>
              <input value={server} className="mono" placeholder="http://127.0.0.1:7500" aria-label="Lupa server address" autoComplete="off"
                onChange={(e) => { const v = e.target.value.trim().replace(/\/+$/, ""); setServer(v); try { localStorage.setItem("lupa.server", v); } catch { /* kept for this visit only */ } }} />
            </label>
          </details>}
        </section>
        {setup && (
          <aside className="siterm" aria-label="Where to find the setup code">
            <div className="sitermhead">Terminal where you started the server</div>
            <div>$ java -jar lupa-server.jar</div>
            <div>{"Lupa server started on " + address}</div>
            <div className="amber">no account yet: open the web screen and create the first one with this setup code: <span className="sitermcode">the setup code</span></div>
            <div className="sitermfoot">Your server prints its own code in this place. Type the code at the end of that line into the <span className="wide-only">box on the left.</span><span className="narrow-only">Setup code box.</span></div>
          </aside>
        )}
      </div>
    </main>
  );
}
