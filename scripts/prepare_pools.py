"""Build data/swimming-pools.geojson: SportSG venues that have a public swimming pool.

The SportSG Sport Facilities dataset (data.gov.sg, collection 1631) lists venues but not which
facilities each one has. A venue counts as having a public pool when either:
  - its name says so ("Swimming Complex" or "Pool"), or
  - OpenStreetMap has a non-private swimming pool within 120 m, or a feature named
    "... Swimming Complex" within 250 m (that name is then used for the pool).
Venues within 150 m of another pool venue are merged (e.g. Bishan Clubhouse / Bishan Sport Centre).

Usage:
  python3 scripts/prepare_pools.py <sportsg.geojson> <osm_pools.json>

Get the inputs with:
  - data.gov.sg dataset d_9b87bab59d036a60fad2a91530e10773 (poll-download API)
  - Overpass: leisure=swimming_pool, leisure=sports_centre + sport~swimming, leisure=water_park in Singapore
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "swimming-pools.geojson")


def hav(a, b):
    r = 6371008.8
    la1, la2 = math.radians(a[1]), math.radians(b[1])
    dla, dlo = la2 - la1, math.radians(b[0] - a[0])
    h = math.sin(dla / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(dlo / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def centre(e):
    return (e["lon"], e["lat"]) if "lon" in e else (e["center"]["lon"], e["center"]["lat"])


def main(sportsg_path, osm_path):
    venues = json.load(open(sportsg_path))["features"]
    osm = json.load(open(osm_path))["elements"]
    pools = []
    for f in venues:
        p = f["properties"]
        pt = f["geometry"]["coordinates"][:2]
        venue = p["VENUE"].strip()
        near = sorted((hav(pt, centre(e)), e) for e in osm if hav(pt, centre(e)) < 250)
        named = next((e["tags"]["name"] for d, e in near
                      if "swimming complex" in e["tags"].get("name", "").lower()), None)
        public_close = next((d for d, e in near
                             if d < 120 and e["tags"].get("leisure") == "swimming_pool"
                             and e["tags"].get("access") != "private"
                             and "former" not in e["tags"].get("name", "").lower()), None)
        by_name = any(w in venue.lower() for w in ("swimming complex", "pool"))
        if not (by_name or named or public_close is not None):
            continue
        evidence = ("venue name" if by_name else
                    f"OpenStreetMap: {named}" if named else
                    f"OpenStreetMap pool {round(public_close)} m away")
        address = " ".join(x for x in (p.get("ADDRESSBLOCKHOUSENUMBER"), p.get("ADDRESSSTREETNAME")) if x)
        pools.append({
            "name": venue if by_name else (named or venue),
            "venue": venue, "address": address, "postal": p.get("POSTAL_CODE") or "",
            "evidence": evidence, "pt": pt,
        })
    # Merge venues that share one pool.
    merged = []
    for pl in sorted(pools, key=lambda x: ("Sport Centre" not in x["venue"], x["name"])):
        if any(hav(pl["pt"], m["pt"]) < 150 for m in merged):
            continue
        merged.append(pl)
    feats = [{
        "type": "Feature",
        "properties": {k: v for k, v in pl.items() if k != "pt"},
        "geometry": {"type": "Point", "coordinates": [round(pl["pt"][0], 6), round(pl["pt"][1], 6)]},
    } for pl in sorted(merged, key=lambda x: x["name"])]
    with open(OUT, "w") as f:
        json.dump({"type": "FeatureCollection", "features": feats}, f, separators=(",", ":"), ensure_ascii=False)
    for ft in feats:
        pr = ft["properties"]
        print(f'{pr["name"]:42s} | {pr["venue"]:40s} | {pr["evidence"]}')
    print("pools:", len(feats), "of", len(venues), "venues")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
