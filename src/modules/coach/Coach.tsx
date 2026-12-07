// STUB. AI Coach module: port of coach.js plus app.js's coach bridge (coachApi).
// Owns slots: topbar.coach, coach.panel. Registers the "coach" service.
import { InSlot } from "../../app/slots.tsx";

export function Coach() {
  return (
    <InSlot name="topbar.coach">
      <button type="button" className="coach-btn" data-stub="coach" disabled>AI Coach</button>
    </InSlot>
  );
}
