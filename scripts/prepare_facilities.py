"""Build data/swimming-pools.geojson and data/gyms.geojson for ActiveSG pools and gyms.

Inputs:
  - scripts/activesg_facilities.json: the facility names ActiveSG lists on its gym and pool
    crowd page (https://activesg.gov.sg/gym-pool-crowd), plus coordinates for venues that are
    missing from the SportSG dataset.
  - The SportSG Sport Facilities GeoJSON from data.gov.sg (dataset d_9b87bab59d036a60fad2a91530e10773),
    which gives each venue's location and address.

Each facility is matched to a SportSG venue by its town or venue name. The script fails loudly if
any facility cannot be matched, so a renamed venue is noticed rather than silently dropped.

Usage:
  python3 scripts/prepare_facilities.py <sportsg.geojson>
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "data")

# Facilities whose venue name in the SportSG dataset does not follow "<Town> Sport Centre".
ALIASES = {
    "ActiveSG Sport Park @ Teck Ghee": "Ang Mo Kio Swimming Complex",  # same address, 1771 Ang Mo Kio Ave 1
    "Heartbeat @ Bedok": "Heartbeat@Bedok ActiveSG Sport Centre",
    "Jurong Lake Gardens": "Jurong Lake Gardens ActiveSG Gym & Pool",
    "Woodlands": "Woodlands SC",
    "MOE (Evans)": "MOE (Evans)",
    "ActiveSG Hockey Village @ Boon Lay": "ActiveSG Hockey Village @ Boon Lay",
    "Punggol": "Punggol Regional Sports Centre",
}


def norm(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


def place_of(name, kind):
    """The town or venue part of an ActiveSG facility name."""
    if kind == "gym":
        m = re.match(r"ActiveSG Gym @ (.+)$", name)
        if m:
            return "ActiveSG Gym@" + m.group(1)  # SportSG writes these venues as "ActiveSG Gym@X"
        return re.sub(r"\s*(ActiveSG )?Gym$", "", name).strip()
    return re.sub(r"\s*(ActiveSG )?(Swimming Complex|Pool)$", "", name).strip()


def main(sportsg_path):
    src = json.load(open(os.path.join(HERE, "activesg_facilities.json")))
    venues = {}
    for f in json.load(open(sportsg_path))["features"]:
        p = f["properties"]
        venues[p["VENUE"].strip()] = {
            "address": " ".join(x for x in (p.get("ADDRESSBLOCKHOUSENUMBER"), p.get("ADDRESSSTREETNAME")) if x),
            "postal": p.get("POSTAL_CODE") or "",
            "coordinates": [round(c, 6) for c in f["geometry"]["coordinates"][:2]],
        }
    for name, v in src["extraVenues"].items():
        if not name.startswith("_"):
            venues[name] = v
    by_norm = {norm(k): k for k in venues}

    def find(place, kind):
        if place in ALIASES:
            return ALIASES[place]
        prefer = ["Swimming Complex", "Sport Centre"] if kind == "pool" else ["Sport Centre", "Swimming Complex"]
        for cand in [place] + [f"{place} {s}" for s in prefer]:
            if norm(cand) in by_norm:
                return by_norm[norm(cand)]
        return None

    missing = []
    for kind, names, out in (("pool", src["pools"], "swimming-pools.geojson"), ("gym", src["gyms"], "gyms.geojson")):
        feats = []
        for name in names:
            venue = find(place_of(name, kind), kind)
            if not venue or venue not in venues:
                missing.append(f"{kind}: {name}")
                continue
            v = venues[venue]
            feats.append({
                "type": "Feature",
                "properties": {"name": name, "venue": venue, "address": v["address"], "postal": v["postal"]},
                "geometry": {"type": "Point", "coordinates": v["coordinates"]},
            })
            print(f"{kind:4s} {name:48s} -> {venue}")
        with open(os.path.join(DATA, out), "w") as f:
            json.dump({"type": "FeatureCollection", "features": feats}, f, separators=(",", ":"), ensure_ascii=False)
        print(f"{out}: {len(feats)} of {len(names)}")
    if missing:
        sys.exit("Unmatched facilities:\n  " + "\n  ".join(missing))


if __name__ == "__main__":
    main(sys.argv[1])
