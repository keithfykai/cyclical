// "Open this activity" from the Training tab's calendar: the Dashboard's workout list registers how.
let handler: ((id: string) => void) | null = null;
/** The Dashboard's list registers its opener (returns a cleanup). */
export function onOpenActivity(fn: (id: string) => void): () => void {
  handler = fn;
  return () => { if (handler === fn) handler = null; };
}
export function openActivity(id: string): void { handler?.(id); }
