import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Probe } from "@lupa/core";
import { api } from "./lupa";
import { Rail } from "./Rail";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function watch(id: number, className: string, extra: Partial<Probe> = {}): Probe {
  return {
    id: "p" + id, app: "demo", class: className, kind: "line", line: 7, endLine: 7,
    hits: 0, status: "active", expiresAt: new Date(Date.now() + 60000).toISOString(),
    createdBy: "me", agents: [], ...extra,
  };
}

test("keeps older current-class watches, groups the recent remainder and does not describe unrelated watches", async () => {
  const get = vi.spyOn(api, "get").mockResolvedValue([]);
  const onOpen = vi.fn();
  const selected = "demo.current.Order";
  const probes = [
    watch(1, selected), watch(2, selected, { line: 8, endLine: 8 }),
    watch(3, selected, { app: "other" }), watch(4, selected, { createdBy: "other" }),
    ...Array.from({ length: 170 }, (_, i) => watch(i + 5, i % 20 === 0 ? "demo.other.Order" : "demo.more.Class" + (i % 3))),
  ];
  const props = { app: "demo", me: { name: "me", write: true }, probes, className: selected, watchId: "p1", onOpen, onAll: vi.fn() };
  const { rerender } = render(<Rail {...props} methods={[{ name: "process", line: 5, end: 10, params: [] }]} />);
  const current = within(screen.getByRole("region", { name: "Watches in this class" }));
  expect(current.getAllByRole("button")).toHaveLength(2);
  const oldWatch = current.getByRole("button", { name: /Line 7 in process/ });
  expect(oldWatch.getAttribute("aria-current")).toBe("true");
  fireEvent.click(oldWatch);
  expect(onOpen).toHaveBeenCalledWith(selected, "p1");

  const recent = within(screen.getByRole("region", { name: "Recent watches in other classes" }));
  expect(recent.getAllByRole("button")).toHaveLength(12);
  expect(recent.getAllByRole("group", { name: /^demo\.more\.Class/ })).toHaveLength(3);
  expect(recent.getByText("158 more in All watches")).toBeTruthy();
  const next = { ...props, className: "demo.more.Class2", watchId: null };
  rerender(<Rail {...next} />);
  expect(current.getAllByRole("button").length).toBeGreaterThan(12);
  expect(recent.getAllByRole("button")).toHaveLength(12);
  expect(get.mock.calls.some(([path]) => String(path).startsWith("/describe?"))).toBe(false);
});
