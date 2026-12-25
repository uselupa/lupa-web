import { describe, expect, it } from "vitest";
import { details, did } from "./historyWords";

describe("the history in words", () => {
  const cases: [string, string, string][] = [
    ["probe.create", "p3 orders line shop.Order:17 expr=[] maxHits=1000 ttl=600", "shop.Order:17 in orders, up to 1000 times, for 10 minutes"],
    ["probe.create", "p3 orders line shop.Order:17 expr=[qty, total] maxHits=1 ttl=3600", "shop.Order:17 in orders, values of qty, total, up to 1 time, for 1 hour"],
    ["probe.create", "p4 orders exception shop.Order expr=[] maxHits=20 ttl=60", "the errors of shop.Order in orders, up to 20 times, for 1 minute"],
    ["probe.delete", "p3 orders shop.Order", "shop.Order in orders"],
    ["events.read", "app=orders probe=p3 limit=100", "orders, watch p3"],
    ["events.read", "app=* probe=* limit=100", "every application, all watches"],
    ["events.read", "app=orders probe=(no such watch) limit=100", "orders, watch (no such watch)"],
    ["requests.read", "app=orders status=*", "orders"],
    ["requests.read", "app=orders status=5xx", "orders, only 5xx"],
    ["requests.limit", "orders slowMs=900 maxMb=null", "orders: slow from 900 ms"],
    ["requests.limit", "orders slowMs=900 maxMb=1500 perMinute=300", "orders: slow from 900 ms, up to 1500 MB, up to 300 a minute"],
    ["requests.retention", "days=1", "1 day"],
    ["masking.update", "stopped hiding customerId", "stopped hiding customerId"],
    ["masking.update", "names=4 bodyNames=0 showOnly=0 shapes={email=false}", "4 hidden names, 0 in bodies"],
    ["session.refused", "wrong password, from 10.0.0.5", "from 10.0.0.5"],
    ["account.create", "ayla", "ayla"]
  ];
  for (const [action, detail, words] of cases) it(action + ": " + words, () => expect(details(action, detail)).toBe(words));
  it("has words for what is done, and shows a code it does not know", () => {
    expect(did("requests.read")).toBe("looked at requests");
    expect(did("new.thing")).toBe("new.thing");
  });
});
