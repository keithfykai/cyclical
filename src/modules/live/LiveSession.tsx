// STUB. Live session module: port of live.js plus its app.js wiring (initLive bridge, incidents).
// Owns slot: live.box. Registers the "live" service.
import { InSlot } from "../../app/slots.tsx";

export function LiveSession() {
  return <InSlot name="live.box"><p className="hint" data-stub="live">Live session (not ported yet).</p></InSlot>;
}
