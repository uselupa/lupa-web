import { fromHash, toHash, type View } from "@lupa/core";

export function historyHash(view: View): string {
  return "#/history?from=" + encodeURIComponent(toHash(view));
}

export function readAddress(hash: string): { view: View; inHistory: boolean } {
  if (hash === "#/history" || hash.startsWith("#/history?")) {
    const from = new URLSearchParams(hash.split("?")[1]).get("from");
    try { return { view: from?.startsWith("#/") ? fromHash(from) : { name: "home" }, inHistory: true }; }
    catch { return { view: { name: "home" }, inHistory: true }; }
  }
  return { view: fromHash(hash), inHistory: false };
}
