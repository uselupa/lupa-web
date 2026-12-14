import { cleanup, render } from "@testing-library/react";
import type { Probe } from "@lupa/core";
import { afterEach, expect, it, vi } from "vitest";
import { AllWatches } from "./AllWatches";
import { Rail } from "./Rail";
import { api } from "./lupa";
import type { Shared } from "./shared";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shows capture counts without reading captured values on mount or refresh", () => {
  const get = vi.spyOn(api, "get").mockImplementation(() => new Promise(() => {}));
  const app = "demo";
  const common = {
    app, hasApp: true, me: { name: "tester", write: true }, apps: [],
    go: () => {}, setApp: () => {}, setStatus: () => {}, refresh: async () => {},
  } satisfies Omit<Shared, "probes">;
  const probes: Probe[] = Array.from({ length: 120 }, (_, i) => ({
    id: "p" + (i + 1), app, class: "demo.Item", kind: "line",
    line: i + 1, endLine: i + 1, hits: 1, status: "ACTIVE",
    expiresAt: "2099-01-01T00:00:00Z", createdBy: common.me.name, agents: [{ status: "ACTIVE" }],
  }));
  const views = (rows: Probe[]) => <>
    <Rail {...common} probes={rows} onOpen={() => {}} onAll={() => {}} />
    <AllWatches {...common} probes={rows} />
  </>;

  const { container, rerender } = render(views(probes));
  expect(container.textContent).toContain("Got values. 1 run");
  expect(container.textContent).toContain("120 collecting");

  rerender(views(probes.map((p) => ({ ...p, hits: 2 }))));
  expect(container.textContent).toContain("Got values. 2 runs");
  expect(get.mock.calls.map(([path]) => path).filter((path) => path.startsWith("/events"))).toEqual([]);
});
