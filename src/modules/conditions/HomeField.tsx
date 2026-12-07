// The home address search box. It lives in the account dialog's profile section (signed in), and
// the Getting home card shows what's saved. Home syncs to the account like before.
import { useEffect, useState } from "react";
import { useAppState } from "../../app/store.ts";
import { PlaceSearch } from "../../shared/PlaceSearch.tsx";
import { setHome } from "./home.ts";

export function HomeField() {
  const home = useAppState((s) => s.home);
  // The search box text follows the saved label (also when the account or a drag changes it).
  const [text, setText] = useState(home ? home.label : "");
  useEffect(() => { setText(home ? home.label : ""); }, [home]);
  return (
    <div className="field place">
      <label htmlFor="homeQ">Home address</label>
      <PlaceSearch
        kind="home"
        value={text}
        onValueChange={setText}
        onChoose={(it) => setHome(it.p, it.name)}
        onClear={() => setHome(null)}
        placeholder="Search your home address"
        before={<span className="pin pin-home" aria-hidden="true">H</span>}
      />
      <p className="hint">Used by Getting home in Routes for your ride or run home, buses and taxis. You can also drag the 🏠 pin on the map.</p>
    </div>
  );
}
