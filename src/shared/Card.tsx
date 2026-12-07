// A side-panel card with the collapsible header from app.js (makeCollapsible, lines ~1608-1640):
// a chevron button, the whole header bar toggles (except its own controls), and the collapsed
// state is remembered per browser under localStorage `collapse:${collapseKey}`. collapseKey must
// match the original card's id or aria-labelledby so saved states carry over:
//   "h-where", "targetCard", "poolsCard", "results", "homeCard", "h-wx", "h-layers", "h-credits".
// Other modules can expand a card with expandSection(collapseKey) (app.js expandSection()).
import { useLayoutEffect } from "react";
import type { MouseEvent, ReactNode } from "react";
import { setAppState, useAppState } from "../app/store.ts";
import { collapseKey, readStorage, writeStorage } from "./storage.ts";

export function setCollapsed(key: string, collapsed: boolean, save = true): void {
  setAppState((s) => (s.collapsed[key] === collapsed ? {} : { collapsed: { ...s.collapsed, [key]: collapsed } }));
  if (save) writeStorage(collapseKey(key), collapsed ? "1" : "0");
}

/** Open a collapsed card (e.g. new routes should be visible even if the section was collapsed). */
export function expandSection(key: string): void {
  setCollapsed(key, false);
}

export interface CardProps {
  /** The original id or aria-labelledby: the localStorage key and the DOM id. */
  collapseKey: string;
  /** Sets the section's id (defaults to none: some original cards had only aria-labelledby). */
  id?: string;
  /** The h2 id, used for aria-labelledby. */
  headingId: string;
  title: ReactNode;
  /** The step badge content (1, 2, 3) or an emoji with icon styling. */
  step?: ReactNode;
  stepIcon?: boolean;
  stepId?: string;
  /** Text in the header's .meta span. */
  meta?: ReactNode;
  metaId?: string;
  /** Extra header controls after the meta (they don't toggle the card). */
  headExtra?: ReactNode;
  hidden?: boolean;
  className?: string;
  children: ReactNode;
  /** Set false for cards outside the side panel (the gym panel): no chevron, never collapses. */
  collapsible?: boolean;
}

export function Card({
  collapseKey: key, id, headingId, title, step, stepIcon, stepId, meta, metaId, headExtra, hidden, className, children,
  collapsible = true,
}: CardProps) {
  const collapsed = useAppState((s) => !!s.collapsed[key]);
  // Restore the saved state once, before first paint (no flash of an open card).
  useLayoutEffect(() => {
    if (collapsible && readStorage(collapseKey(key)) === "1") setCollapsed(key, true, false);
  }, [key, collapsible]);
  const bodyId = `${key}-body`;
  const label = `${collapsed ? "Expand" : "Collapse"} ${typeof title === "string" ? title : "section"}`;
  const toggle = () => setCollapsed(key, !collapsed);
  const onHead = (e: MouseEvent<HTMLDivElement>) => {
    if (!collapsible) return;
    if (!(e.target as Element).closest("button, a, input")) toggle();
  };
  return (
    <section
      className={["card", className, collapsible && collapsed ? "collapsed" : ""].filter(Boolean).join(" ")}
      id={id}
      hidden={hidden}
      aria-labelledby={headingId}
    >
      <div className="card-head" onClick={onHead}>
        {step !== undefined && <span className={stepIcon ? "step icon" : "step"} id={stepId} aria-hidden={stepIcon ? "true" : undefined}>{step}</span>}
        <h2 id={headingId}>{title}</h2>
        {meta !== undefined && <span className="meta" id={metaId}>{meta}</span>}
        {headExtra}
        {collapsible && (
          <button type="button" className="chev" aria-controls={bodyId} aria-expanded={collapsed ? "false" : "true"} aria-label={label} onClick={toggle}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
          </button>
        )}
      </div>
      <div className="card-body" id={bodyId}>{children}</div>
    </section>
  );
}
