import { describe, expect, it, vi } from "vitest";
import type { Run } from "@lupa/core";
import { runLine } from "./Connect";
import { longAround, matchesSource } from "./describe";
import { nameInstances } from "./instances";
import { timesRan } from "./RunsPanel";

vi.mock("./lupa", () => ({ api: { get: vi.fn(async () => ({})) }, serverBase: () => "" }));

const run = (id: string, agent: string, host = "vm"): Run => ({ id, kind: "mth", agent, host, time: "", frames: [] });
const agent = (id: string, pid: number, host = "vm", online = true) => ({ online, agent: id, host, pid });

describe("which copy of the program a run came from", () => {
  it("names the process when two copies share a machine", () => {
    const named = nameInstances([run("1", "a"), run("2", "b"), run("3", "c", "other")], [agent("a", 10), agent("b", 11), agent("c", 12, "other")]);
    expect(named.map((r) => r.host)).toEqual(["vm, process 10", "vm, process 11", "other"]);
  });
  it("leaves the runs alone when each machine has one copy", () => {
    const runs = [run("1", "a")];
    expect(nameInstances(runs, [agent("a", 10), agent("old", 9, "vm", false)])).toBe(runs);
  });
  it("names a copy that is not listed any more by its id", () => {
    expect(nameInstances([run("1", "0123456789ab"), run("2", "b")], [agent("b", 11)])[0].host).toBe("vm, instance 01234567");
  });
});

describe("how often a line ran in one run", () => {
  it("counts every pass of a loop and not the lambda on the same line", () => {
    const frame = (line: number, lambda = false) => ({ where: "x:" + line, line, vals: new Map(), lambda });
    const loop: Run = { ...run("1", "a"), kind: "blk", frames: [frame(9), frame(10), frame(10), frame(10), frame(10, true)] };
    expect(timesRan(loop, 9)).toBe("once");
    expect(timesRan(loop, 10)).toBe("3 times");
  });
});

describe("the start command for a Python program", () => {
  it("puts lupa run in front of the person's own command", () => {
    expect(runLine({ name: "gunicorn", detail: "/usr/bin/gunicorn" })).toBe("lupa run gunicorn …");
    expect(runLine({ name: "manage", detail: "manage.py" })).toBe("lupa run python manage.py …");
    expect(runLine({ name: "uvicorn", detail: "uvicorn" })).toBe("lupa run python -m uvicorn …");
  });
});

describe("whether the file is the one that runs", () => {
  const lines = ["def f(n):", "    key = lambda x: -x", "    return key(n)"];
  const method = (name: string, line: number) => ({ name, line, end: line, params: [] });
  it("does not look for the name of a lambda", () => {
    expect(matchesSource([method("f", 2), method("f.<lambda>", 2)], lines)).toBe(true);
    expect(matchesSource([method("g", 2), method("f.<lambda>", 2)], lines)).toBe(false);
    expect(matchesSource([method("<lambda>", 2)], lines)).toBeNull();
  });
  it("knows the body of a class, which an older Python agent lists as a function", () => {
    expect(matchesSource([method("Node", 2)], ["class Node:", "    pass"])).toBe(true);
    expect(matchesSource([method("Node", 2)], ["class Nodes:", "    pass"])).toBe(false);
  });
});

describe("a method too long for one watch", () => {
  const long = { name: "Big.total", line: 10, end: 109, params: [] };
  it("offers sixty lines around the chosen one, inside the method", () => {
    expect(longAround(long, 50)).toEqual({ name: "total", line: 21, end: 80, lines: 100 });
    expect(longAround(long, 11)).toMatchObject({ line: 10, end: 69 });
    expect(longAround(long, 109)).toMatchObject({ line: 50, end: 109 });
  });
  it("offers nothing when the whole method fits", () => {
    expect(longAround({ ...long, end: 70 }, 50)).toBeNull();
    expect(longAround(null, 50)).toBeNull();
  });
});
