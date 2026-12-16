// My profile's "Clear training plan" button and its confirmation. An in-page <dialog> rather than
// window.confirm, which some embedded browsers suppress.
import { useRef } from "react";
import type { CoachEngine } from "./coachEngine.ts";

export function ClearPlan({ engine, title }: { engine: CoachEngine; title: string }) {
  const dlgRef = useRef<HTMLDialogElement>(null);
  const others = engine.weeks.length - 1;
  const close = () => dlgRef.current?.close();
  return (
    <>
      <button type="button" className="secondary small-btn pf-clear" aria-haspopup="dialog" onClick={() => dlgRef.current?.showModal()}>
        Clear training plan
      </button>
      <dialog
        className="confirm-dialog" ref={dlgRef} role="alertdialog" aria-labelledby="clearPlanTitle" aria-describedby="clearPlanText"
        onClick={(e) => { if (e.target === e.currentTarget) close(); }} // a click on the backdrop
        onKeyDown={(e) => { if (e.key === "Escape") e.stopPropagation(); }} // close this, not the coach panel
      >
        <div className="confirm-body">
          <h2 id="clearPlanTitle">Clear your training plan?</h2>
          <div id="clearPlanText">
            <p>
              This removes <b>{title || "your training plan"}</b>
              {others > 0 ? ` and ${others} other saved week${others > 1 ? "s" : ""}` : ""}, including the sessions you’ve marked done. You can’t undo this.
            </p>
            <p>{engine.season ? "Your profile and season plan stay." : "Your profile stays."} You can ask the coach for a new plan any time.</p>
          </div>
          <div className="confirm-actions">
            {/* Cancel is first so it gets the focus when the dialog opens. */}
            <button type="button" className="secondary" onClick={close}>Cancel</button>
            <button type="button" className="primary" onClick={() => { close(); engine.clearPlan(); }}>Yes, clear plan</button>
          </div>
        </div>
      </dialog>
    </>
  );
}
