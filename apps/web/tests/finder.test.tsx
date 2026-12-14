import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Finder } from "../src/Finder";
import { api, type Method } from "../src/lupa";
import { describeClass, knownMethods } from "../src/describe";
import type { Shared } from "../src/shared";

vi.mock("../src/lupa", () => ({ api: { get: vi.fn(), send: vi.fn() }, mem: { get: vi.fn(), set: vi.fn() } }));
vi.mock("../src/describe", async (original) => ({
  ...await original<typeof import("../src/describe")>(),
  describeClass: vi.fn(),
  knownMethods: vi.fn(),
}));

const props: Shared = {
  app: "demo", hasApp: true, setApp: vi.fn(), me: { name: "reader", write: false },
  probes: [], apps: [], go: vi.fn(), setStatus: vi.fn(), refresh: vi.fn(async () => {}),
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const query = (path: string) => new URL(path, "https://test.invalid").searchParams.get("q");
function type(text: string) {
  fireEvent.change(screen.getByLabelText("Open a class or a method"), { target: { value: text } });
}
function optionTexts() {
  return screen.getAllByRole("option").map((option) => option.querySelector("b")?.textContent);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(describeClass).mockResolvedValue([]);
});
afterEach(cleanup);

describe("Finder #26", () => {
  it("shows loading immediately and renders the exact class while package metadata is held", async () => {
    const direct = deferred<string[]>();
    const broad = deferred<string[]>();
    vi.mocked(api.get).mockImplementation((path) => (query(path) === "Order" ? direct.promise : broad.promise) as never);
    render(<Finder {...props} />);
    type("Order");
    expect(screen.getByRole("status").textContent).toContain("Searching");
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    await act(async () => direct.resolve(["com.example.OrderHistory", "com.example.Order"]));
    expect(optionTexts()).toEqual(["com.example.Order", "com.example.OrderHistory"]);
    expect(screen.getByRole("status").textContent).toContain("matching methods");
    await act(async () => broad.resolve([]));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("uses the complete package and excludes unrelated packages and similarly named siblings", async () => {
    vi.mocked(api.get).mockResolvedValue(["com.booqi.salon.payment.Gateway", "org.other.payment.Gateway", "com.booqi.salon.paymentplus.Other", "org.com.booqi.salon.payment.Unrelated"]);
    render(<Finder {...props} />);
    type("com.booqi.salon.payment");
    await waitFor(() => expect(optionTexts()).toEqual(["com.booqi.salon.payment.Gateway"]));
    expect(vi.mocked(api.get).mock.calls.map(([path]) => query(path))).toEqual(["com.booqi.salon.payment"]);
    expect(describeClass).not.toHaveBeenCalled();
  });

  it("ranks a discovered exact method above a partial class match", async () => {
    const methods = new Map<string, Method[]>();
    const service = "com.example.CheckoutService";
    const processor = "com.example.Processor";
    vi.mocked(api.get).mockImplementation(async (path) => (query(path) === "process" ? [processor] : [processor, service]) as never);
    vi.mocked(knownMethods).mockImplementation((_app, name) => methods.get(name));
    vi.mocked(describeClass).mockImplementation(async (_app, name) => {
      const result = name === service ? [{ name: "process", line: 8, end: 9, params: [] }] : [];
      methods.set(name, result);
      return result;
    });
    render(<Finder {...props} />);
    type("process");
    await waitFor(() => expect(optionTexts()).toEqual(["CheckoutService.process()", processor]));
  });

  it("shows remaining result counts and lets the user reveal known matches beyond the first page", async () => {
    const classes = Array.from({ length: 239 }, (_, i) => "com.example.payment.Class" + i).sort();
    vi.mocked(api.get).mockImplementation(async (path) => classes.filter((name) => name.toLowerCase().includes(query(path) ?? "")).slice(0, 30) as never);
    render(<Finder {...props} />);
    type("com.example.payment");
    await waitFor(() => expect(screen.getByText(/Showing 14 of 30/)).toBeTruthy());
    expect(optionTexts()).toHaveLength(14);
    expect(screen.getByText(/server may have more/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(optionTexts()).toHaveLength(28);
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(optionTexts()).toHaveLength(30);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("ignores a superseded error and never reopens after Escape while debounced", async () => {
    const outdated = deferred<string[]>();
    vi.mocked(api.get).mockImplementation(async (path) => (query(path) === "com.old" ? outdated.promise : ["com.new.Result"]) as never);
    render(<Finder {...props} />);
    type("com.old");
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    type("com.new");
    await waitFor(() => expect(optionTexts()).toEqual(["com.new.Result"]));
    await act(async () => outdated.reject(new Error("outdated")));
    expect(optionTexts()).toEqual(["com.new.Result"]);
    type("com.later");
    fireEvent.keyDown(screen.getByLabelText("Open a class or a method"), { key: "Escape" });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 220)));
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps line-range search class-only and still submits the selected watch", async () => {
    vi.mocked(api.get).mockResolvedValue(["com.example.Order"]);
    vi.mocked(api.send).mockResolvedValue({ id: "watch" });
    render(<Finder {...props} />);
    type("Order:40-58");
    await waitFor(() => expect(optionTexts()).toEqual(["com.example.Order"]));
    fireEvent.keyDown(screen.getByLabelText("Open a class or a method"), { key: "Enter" });
    await waitFor(() => expect(props.go).toHaveBeenCalledWith({ name: "class", className: "com.example.Order", watchId: "watch" }));
    expect(api.send).toHaveBeenCalledWith("/probes", "POST", { class: "com.example.Order", app: "demo", expr: [], kind: "line", line: 40, endLine: 58 });
    expect(describeClass).not.toHaveBeenCalled();
  });
});
