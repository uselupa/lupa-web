import { useEffect, useRef, type ReactNode } from "react";

interface Props {
  /** The question, for example "Disconnect hjava on vm?". */
  title: string;
  /** What happens if the person says yes. */
  children: ReactNode;
  keepLabel: string;
  confirmLabel: string;
  onKeep(): void;
  onConfirm(): void;
  /** True while the answer is being carried out: both buttons are off. */
  busy?: boolean;
}

/** A question asked in the page, in place of the browser's own box. Esc answers "keep". The "keep" button has the focus, so Enter does the safe thing. */
export function ConfirmBox({ title, children, keepLabel, confirmLabel, onKeep, onConfirm, busy }: Props) {
  const keep = useRef<HTMLButtonElement>(null);
  const latest = useRef(onKeep);
  latest.current = onKeep;
  useEffect(() => {
    keep.current?.focus();
    const on = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); event.preventDefault(); latest.current(); } };
    document.addEventListener("keydown", on, true);
    return () => document.removeEventListener("keydown", on, true);
  }, []);
  return (
    <div className="confirmbox" role="alertdialog" aria-label={title}>
      <b>{title}</b>
      <p>{children}</p>
      <div className="confirmrow">
        <button type="button" ref={keep} disabled={busy} onClick={onKeep}>{keepLabel}</button>
        <button type="button" className="primary" disabled={busy} onClick={onConfirm}>{confirmLabel}</button>
        <span className="muted">Esc cancels</span>
      </div>
    </div>
  );
}

/** The sentence under "Disconnect <app> on <host>?" (same words as the Apps board). */
export function disconnectText(watches: number): string {
  const first = watches === 0 ? "It has no watches." : watches === 1 ? "Its 1 watch stops reading values and waits until the program is connected again." : "Its " + watches.toLocaleString("en-GB") + " watches stop reading values and wait until the program is connected again.";
  return first + " The program keeps running. You can connect it again here.";
}
