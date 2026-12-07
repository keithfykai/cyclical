// Layout slots: AppShell places an empty, display:contents <div data-slot> wherever app.html put a
// module's markup; modules render into them with <InSlot name="...">. This keeps the original DOM
// order and CSS while each module's top-level component mounts exactly once. Owned by the scaffold.
import { createContext, useCallback, useContext, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import type { SlotName } from "./types.ts";

type Targets = Partial<Record<SlotName, HTMLElement>>;
type SetTarget = (name: SlotName, el: HTMLElement | null) => void;
// Two contexts: the setter is stable, so SlotTarget's ref callback never changes (a changing ref
// callback would detach and re-attach on every render, looping).
const TargetsCtx = createContext<Targets>({});
const SetterCtx = createContext<SetTarget | null>(null);

export function SlotProvider({ children }: { children: ReactNode }) {
  const [targets, setTargets] = useState<Targets>({});
  const setTarget = useCallback((name: SlotName, el: HTMLElement | null) => {
    setTargets((t) => {
      if (el) return t[name] === el ? t : { ...t, [name]: el };
      if (!t[name]) return t;
      const next = { ...t };
      delete next[name];
      return next;
    });
  }, []);
  return (
    <SetterCtx.Provider value={setTarget}>
      <TargetsCtx.Provider value={targets}>{children}</TargetsCtx.Provider>
    </SetterCtx.Provider>
  );
}

/** Where a slot's content goes. Used by AppShell only. */
export function SlotTarget({ name }: { name: SlotName }) {
  const setTarget = useContext(SetterCtx);
  const ref = useCallback((el: HTMLDivElement | null) => setTarget?.(name, el), [setTarget, name]);
  return <div className="slot" data-slot={name} ref={ref} />;
}

/** The DOM element of a slot, or null until the shell has rendered it. */
export function useSlot(name: SlotName): HTMLElement | null {
  return useContext(TargetsCtx)[name] ?? null;
}

/** Render children into a slot. Renders nothing until the slot exists. */
export function InSlot({ name, children }: { name: SlotName; children: ReactNode }) {
  const el = useSlot(name);
  return el ? createPortal(children, el) : null;
}
