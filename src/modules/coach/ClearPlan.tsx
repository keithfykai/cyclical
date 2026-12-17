// My profile's "Clear training plan" and "Remove race" buttons and their confirmations. In-page
// <dialog>s rather than window.confirm, which some embedded browsers suppress.
import { useId, useRef } from "react";
import type { ReactNode } from "react";
import * as L from "../../lib/index.ts";
import type { CoachEngine } from "./coachEngine.ts";

function Confirm({ label, className, title, yes, onYes, children }: {
  label: string; className: string; title: string; yes: string; onYes: () => void; children: ReactNode;
}) {
  const dlgRef = useRef<HTMLDialogElement>(null);
  const id = useId();
  const close = () => dlgRef.current?.close();
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => dlgRef.current?.showModal()}>{label}</button>
      <dialog
        className="confirm-dialog" ref={dlgRef} role="alertdialog" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`}
        onClick={(e) => { if (e.target === e.currentTarget) close(); }} // a click on the backdrop
        onKeyDown={(e) => { if (e.key === "Escape") e.stopPropagation(); }} // close this, not the coach panel
      >
        <div className="confirm-body">
          <h2 id={`${id}-t`}>{title}</h2>
          <div id={`${id}-d`}>{children}</div>
          <div className="confirm-actions">
            <button type="button" className="secondary" autoFocus onClick={close}>Cancel</button>
            <button type="button" className="primary" onClick={() => { close(); onYes(); }}>{yes}</button>
          </div>
        </div>
      </dialog>
    </>
  );
}

const raceLabel = (engine: CoachEngine) => engine.s.profile?.race_name || "your race";

export function ClearPlan({ engine, title }: { engine: CoachEngine; title: string }) {
  const others = engine.weeks.length - 1;
  const hasRace = L.hasRace(engine.s.profile);
  return (
    <Confirm
      label="Clear training plan" className="secondary small-btn pf-clear" title="Clear your training plan?" yes="Yes, clear it"
      onYes={() => engine.clearPlan()}
    >
      <p>
        This removes <b>{title || "your training plan"}</b>
        {others > 0 ? ` and ${others} other saved week${others > 1 ? "s" : ""}` : ""}, including the sessions you’ve marked done.
      </p>
      {hasRace || engine.season ? (
        <p>It also removes {[hasRace ? <b key="r">{raceLabel(engine)}</b> : null, hasRace ? " and your goal" : null, engine.season ? (hasRace ? ", and the season plan" : "the season plan") : null]}.</p>
      ) : null}
      <p>The rest of your profile stays. You can’t undo this.</p>
    </Confirm>
  );
}

export function RemoveRace({ engine }: { engine: CoachEngine }) {
  return (
    <Confirm label="Remove race" className="link-btn pf-remove-race" title="Remove your race?" yes="Yes, remove it" onYes={() => engine.removeRace()}>
      <p>This removes <b>{raceLabel(engine)}</b> and your goal{engine.season ? ", along with the season plan built for it" : ""}. {engine.weeks.length ? "Your weekly training plan and the" : "The"} rest of your profile stay.</p>
    </Confirm>
  );
}
