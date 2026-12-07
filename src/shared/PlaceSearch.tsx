// The search box with suggestions from app.js wireSearch() (lines ~276-322): 250 ms debounce,
// arrow keys, Enter and Escape, mousedown to choose, closes on blur. Choosing flies the map to the
// place. Used by the planner (startQ, endQ) and conditions (homeQ). Owned by the scaffold.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { geocode } from "./places.ts";
import type { PlaceHit } from "./places.ts";
import { appRefs } from "../app/store.ts";

export interface PlaceSearchProps {
  /** "start" | "end" | "home": gives the original ids `${kind}Q` and `${kind}List`. */
  kind: "start" | "end" | "home";
  /** The text shown (the place's label); the box is controlled by its owner. */
  value: string;
  onValueChange: (text: string) => void;
  onChoose: (hit: PlaceHit) => void;
  /** Called when the box is emptied (the original cleared the finish or home). */
  onClear?: () => void;
  placeholder: string;
  /** Rendered before the input inside .place-row (the pin) and after it (buttons). */
  before?: ReactNode;
  after?: ReactNode;
}

export function PlaceSearch({ kind, value, onValueChange, onChoose, onClear, placeholder, before, after }: PlaceSearchProps) {
  const [items, setItems] = useState<PlaceHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const timer = useRef<number>(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const close = () => { setOpen(false); setActive(-1); };
  const choose = (it: PlaceHit) => {
    onChoose(it);
    appRefs.map?.flyTo({ center: it.p, zoom: 14 });
    close();
  };

  return (
    <>
      <div className="place-row">
        {before}
        <input
          id={`${kind}Q`}
          type="search"
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          onChange={(e) => {
            onValueChange(e.target.value);
            clearTimeout(timer.current);
            const q = e.target.value.trim();
            if (!q) { close(); onClear?.(); return; }
            timer.current = window.setTimeout(async () => {
              const hits = await geocode(q);
              setItems(hits);
              setActive(-1);
              setOpen(hits.length > 0);
            }, 250);
          }}
          onKeyDown={(e) => {
            if (!open) return;
            if (e.key === "ArrowDown") { setActive((a) => Math.min(items.length - 1, a + 1)); e.preventDefault(); }
            else if (e.key === "ArrowUp") { setActive((a) => Math.max(0, a - 1)); e.preventDefault(); }
            else if (e.key === "Enter" && active >= 0) { choose(items[active]); e.preventDefault(); }
            else if (e.key === "Escape") close();
          }}
          onBlur={() => { window.setTimeout(close, 150); }}
        />
        {after}
      </div>
      <ul className="suggest" id={`${kind}List`} role="listbox" hidden={!open || !items.length}>
        {items.map((it, i) => (
          <li key={`${it.name}-${i}`} role="option" aria-selected={i === active ? "true" : "false"} onMouseDown={(e) => { e.preventDefault(); choose(it); }}>
            {it.name}<small>{it.detail}</small>
          </li>
        ))}
      </ul>
    </>
  );
}
