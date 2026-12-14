/** A line the search list asked the class view to show: the class view takes it once when it has the source. */
let wanted: { className: string; line: number } | null = null;
export const askFocus = (className: string, line: number): void => { wanted = { className, line }; };
export function takeFocus(className: string): number | null {
  if (wanted && wanted.className === className) { const line = wanted.line; wanted = null; return line; }
  return null;
}
export const peekFocus = (className: string): number | null => (wanted && wanted.className === className ? wanted.line : null);
const listeners = new Set<() => void>();
export const onFocus = (cb: () => void): (() => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const askFocusNow = (className: string, line: number): void => { askFocus(className, line); listeners.forEach((cb) => cb()); };
