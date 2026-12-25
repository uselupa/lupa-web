import { useRef } from "react";
import type { Selection } from "@lupa/core";
import type { Method, Probe } from "./lupa";
import { countWords } from "@lupa/core";
import { ago } from "./describe";
import { OffButton } from "./ReadOnly";

interface Props {
  sel: Selection;
  python: boolean;
  write: boolean;
  method: Method | null;
  /** For a method too long to watch whole: the lines around the chosen one. */
  long?: { name: string; line: number; end: number; lines: number } | null;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onWhen(value: string): void;
  onStart(body: Record<string, unknown>): void;
  onCancel(): void;
  existing?: Probe | null;
  onOpenExisting?(p: Probe): void;
}

export function LineControl({ sel, python, write, method, long, inputRef, onWhen, onStart, onCancel, existing, onOpenExisting }: Props) {
  const block = sel.to > sel.from;
  const local = useRef<HTMLInputElement | null>(null);
  const field = inputRef ?? local;
  if (!write) {
    // A person who can only look clicked a line: say so in words (Data-Read-only). The start button stays, drawn off.
    const reason = "Starting a watch needs the role Can look and change watches. Ask an administrator.";
    return (
      <div className="linectl lookonly" role="status" aria-label="You can only look">
        <b className="linehead">You can only look</b>
        <span className="linehead2">{reason}</span>
        <div className="linebtns">
          <OffButton reason={reason}>{block ? "Watch lines " + sel.from + " to " + sel.to : "Watch line " + sel.from + " only"}</OffButton>
          <button type="button" className="small" onClick={onCancel}>Cancel (Esc)</button>
        </div>
      </div>
    );
  }
  if (block && sel.to - sel.from > 60) {
    const around = Math.max(1, sel.from + Math.floor((sel.to - sel.from) / 2) - 30);
    return (
      <div className="linectl stack" role="group" aria-label="Watch this block">
        <b className="linehead">A block can be at most 60 lines. Select fewer.</b>
        <span className="linehead2">{"Lines " + sel.from + " to " + sel.to + " are selected."}</span>
        <div className="linebtns">
          <button type="button" className="small" onClick={onCancel}>Cancel (Esc)</button>
          <button type="button" className="primary small" disabled={!write} onClick={() => onStart({ kind: "line", line: around, endLine: around + 59, expr: [] })}>Lines {around} to {around + 59}, around {around + 29}</button>
          <button type="button" className="small" disabled={!write} onClick={() => onStart({ kind: "line", line: sel.from, expr: [] })}>Watch line {sel.from} only</button>
          <button type="button" className="small" onClick={onCancel}>Pick the lines myself</button>
        </div>
      </div>
    );
  }
  const withWhen = (body: Record<string, unknown>) => {
    const when = (field.current?.value ?? sel.when ?? "").trim();
    if (when) body.when = when;
    onStart(body);
  };
  const begin = () => {
    const body: Record<string, unknown> = { kind: "line", line: sel.from, expr: [] };
    if (block) body.endLine = sel.to;
    withWhen(body);
  };
  if (existing) {
    return (
      <div className="linectl">
        <b className="linehead">{"You already watch " + (block ? "lines " + sel.from + " to " + sel.to : "line " + sel.from) + "."}</b>
        <span className="linehead2">{"It started " + (existing.createdAt ? ago(existing.createdAt, Date.now(), true) : "a while ago") + " and has " + countWords(existing) + "."}</span>
        <div className="linebtns">
          <button type="button" className="primary small" onClick={() => onOpenExisting?.(existing)}>Open that watch</button>
          <button type="button" className="small" onClick={onCancel}>Cancel (Esc)</button>
        </div>
      </div>
    );
  }
  const language = python ? "Python" : "Java";
  return (
    <div className="linectl">
      <b className="linehead">{block ? "Lines " + sel.from + " to " + sel.to + " are selected." : "Line " + sel.from + " is selected."}</b>
      <span className="linehead2">What do you want to watch?</span>
      <input ref={field} className="whenfield" defaultValue={sel.when ?? ""} placeholder={"Only when (optional): a " + language + " expression, e.g. x == 0"} aria-label={"Only when, optional, a " + language + " expression"}
        onChange={(e) => onWhen(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); begin(); } else if (e.key === "Escape") { e.preventDefault(); onCancel(); } }} />
      <div className="linebtns">
        <button type="button" className="primary small" disabled={!write} onClick={begin}>
          {block ? "Watch lines " + sel.from + " to " + sel.to + " (values at every line)" : "Watch line " + sel.from + " only (values at this line)"}
        </button>
        {method && (
          <button type="button" className="small" disabled={!write}
            onClick={() => withWhen({ kind: "line", line: method.line, endLine: method.end, expr: [] })}>
            Watch the whole method{method.name ? " " + method.name.split(".").pop() : ""}, lines {method.line} to {method.end} (values at every line)
          </button>
        )}
        {!method && long && (
          <button type="button" className="small" disabled={!write} onClick={() => withWhen({ kind: "line", line: long.line, endLine: long.end, expr: [] })}>
            Watch lines {long.line} to {long.end}, around this one (values at every line)
          </button>
        )}
        <button type="button" className="small" onClick={onCancel}>Cancel (Esc)</button>
      </div>
      {!method && long && <span className="linehead2">{long.name + " has " + long.lines + " lines and one watch takes at most 60, so the whole method cannot be watched at once."}</span>}
    </div>
  );
}
