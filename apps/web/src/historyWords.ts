/** What the history says, in words. The server keeps short codes, older versions of it too, so the words are made here. */
const DID: Record<string, string> = {
  "probe.create": "started watching", "probe.delete": "stopped watching", "events.read": "looked at captured values",
  "account.create": "added a person", "account.delete": "removed a person", "masking.update": "changed what is hidden",
  "account.password": "changed a password", "app.connect": "connected a program", "app.disconnect": "disconnected a program",
  "session.open": "signed in", "session.refused": "gave a wrong password", "session.locked": "is locked out",
  "requests.read": "looked at requests", "requests.open": "opened a request", "requests.queries": "looked at database queries",
  "requests.start": "started keeping requests", "requests.stop": "stopped keeping requests", "requests.limit": "changed request storage",
  "requests.retention": "changed how long requests are kept", "requests.trace": "asked for a trace",
  "requests.pick": "marked a request to keep", "requests.unpick": "unmarked a request",
  "replay.target.add": "added a test environment", "replay.target.remove": "removed a test environment",
  "replay.send": "sent a request again", "replay.check": "checked stored requests again"
};
export const did = (action: string): string => DID[action] ?? action;

/** The value of "key=" in a detail such as "app=orders probe=p3 limit=100". */
const part = (detail: string, key: string): string => new RegExp("(?:^| )" + key + "=(\\S*)").exec(detail)?.[1] ?? "";
const many = (n: string, word: string): string => n + " " + word + (n === "1" ? "" : "s");
const time = (seconds: number): string => seconds % 3600 === 0 ? many(String(seconds / 3600), "hour") : seconds % 60 === 0 ? many(String(seconds / 60), "minute") : many(String(seconds), "second");
const app = (name: string): string => (name === "*" ? "every application" : name);

export function details(action: string, detail: string): string {
  if (action.startsWith("session.")) return detail.replace(/^(too many )?wrong passwords?,? /, "");
  if (action === "probe.create") {
    const m = /^(\S+) (\S+) (\S+) (\S+) expr=\[?(.*?)\]? maxHits=(\d+) ttl=(\d+)$/.exec(detail);
    if (!m) return detail;
    const where = m[3] === "exception" ? "the errors of " + m[4] : m[4];
    return where + " in " + m[2] + (m[5] && m[5] !== "null" ? ", values of " + m[5] : "") + ", up to " + many(m[6], "time") + ", for " + time(Number(m[7]));
  }
  if (action === "probe.delete") {
    const m = /^(\S+) (\S+) (\S+)$/.exec(detail);
    return m ? m[3] + " in " + m[2] : detail;
  }
  if (action === "events.read") {
    const probe = part(detail, "probe");
    return part(detail, "app") ? app(part(detail, "app")) + (probe && probe !== "*" ? ", watch " + detail.replace(/^.* probe=| limit=\d+$/g, "") : ", all watches") : detail;
  }
  if (action === "requests.read") {
    const status = detail.replace(/^.* status=/, "");
    const only: Record<string, string> = { "*": "", "": "", ok: ", only answered ones", error: ", only failed ones", slow: ", only slow ones", "(other)": "" };
    return part(detail, "app") ? app(part(detail, "app")) + (only[status] ?? ", only " + status) : detail;
  }
  if (action === "requests.open") return part(detail, "app") ? app(part(detail, "app")) + ", request " + part(detail, "id") : detail;
  if (action === "requests.queries") return app(part(detail, "app")) || detail;
  if (action === "requests.retention") return part(detail, "days") ? many(part(detail, "days"), "day") : detail;
  if (action === "requests.limit") {
    const set = (key: string): string => { const v = part(detail, key); return v && v !== "null" ? v : ""; };
    const said = [set("slowMs") && "slow from " + set("slowMs") + " ms", set("maxMb") && "up to " + set("maxMb") + " MB", set("perMinute") && "up to " + set("perMinute") + " a minute"].filter(Boolean);
    return said.length ? detail.split(" ")[0] + ": " + said.join(", ") : detail;
  }
  if (action === "replay.send") return part(detail, "target") ? "request " + part(detail, "request") + " to " + part(detail, "target") : detail;
  if (action === "replay.check") return part(detail, "target") ? detail.split(" ")[0] + ", the last " + many(part(detail, "days"), "day") + ", at " + part(detail, "target") : detail;
  // Before 0.43 the server counted the names and did not say which ones changed.
  if (action === "masking.update" && /^names=\d+/.test(detail)) return many(part(detail, "names"), "hidden name") + ", " + part(detail, "bodyNames") + " in bodies";
  return detail;
}
