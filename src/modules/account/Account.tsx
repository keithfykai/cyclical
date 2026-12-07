// STUB. Account module: port of account.js (Firebase Auth + Firestore sync, Telegram link) plus
// app.js's initAccount wiring. Owns slots: topbar.account, account.dialog. Registers "account".
import { InSlot } from "../../app/slots.tsx";

export function Account() {
  return (
    <InSlot name="topbar.account">
      <button type="button" className="account-btn" data-stub="account" disabled>Sign in</button>
    </InSlot>
  );
}
