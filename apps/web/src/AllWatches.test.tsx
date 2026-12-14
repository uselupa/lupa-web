import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Probe } from "@lupa/core";
import { AllWatches } from "./AllWatches";
import { api } from "./lupa";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test("searches and sorts 136 watches while keeping lifecycle groups, actions and line labels", async () => {
  vi.spyOn(api, "get").mockResolvedValue([]);
  const probes: Probe[] = Array.from({ length: 136 }, (_, n) => ({
    id: "p" + (n + 1), app: "demo", class: n % 2 === 0 ? "demo.alpha.AClass" : "demo.zeta.ZClass",
    kind: "line", line: n + 1, endLine: n + 1, hits: n === 0 ? 0 : 1,
    status: "ACTIVE", createdBy: n % 2 === 0 ? "me" : "teammate",
    createdAt: new Date(1_000_000 + n * 1000).toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString(),
    agents: [{ status: "READY" }],
  }));
  const go = vi.fn();
  const { container } = render(<AllWatches app="demo" me={{ name: "me", write: true }} probes={probes}
    hasApp apps={[]} go={go} setApp={vi.fn()} setStatus={vi.fn()} refresh={vi.fn()} />);
  const got = within(screen.getByRole("region", { name: "Got values" }));
  const first = () => container.querySelector(".g-got .aw-identity");
  expect(got.getAllByRole("button", { name: "Open in code" })).toHaveLength(40);
  expect(first()?.textContent).toMatch(/^demo\.alpha\.AClassLine 135$/);
  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: "newest" } });
  expect(first()?.textContent).toMatch(/^demo\.zeta\.ZClassLine 136$/);
  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: "class" } });
  expect(first()?.textContent).toMatch(/^demo\.alpha\.AClassLine 3$/);
  expect(screen.getByRole("region", { name: "Waiting for your code to run" })).toBeTruthy();

  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "zclass" } });
  expect(screen.getByText("68 watches found")).toBeTruthy();
  expect(got.getAllByRole("button", { name: "Open in code" })).toHaveLength(40);
  fireEvent.change(search, { target: { value: "line 136" } });
  expect(screen.getByText("1 watch found")).toBeTruthy();
  fireEvent.click(got.getByRole("button", { name: "Open in code" }));
  expect(go).toHaveBeenCalledWith({ name: "class", className: "demo.zeta.ZClass", watchId: "p136" });
  fireEvent.change(search, { target: { value: "does not exist" } });
  expect(screen.getByText("0 watches found")).toBeTruthy();
  expect(screen.getByText(/No watch matches/)).toBeTruthy();
});
