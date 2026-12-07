"""Build data/main-roads.geojson: Singapore's main roads for the "Prefer main roads" ride option.

    python3 scripts/prepare_main_roads.py

Fetches OpenStreetMap ways tagged highway=trunk, primary or secondary inside Singapore from the
Overpass API. Expressways (highway=motorway) are left out: cycling on them is illegal in Singapore,
and Mapbox's cycling directions never use them. Coordinates are rounded to 5 decimals (about 1 m)
and touching ways are joined into longer lines.

Data © OpenStreetMap contributors, available under the Open Database License (ODbL).
"""
import json
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

OVERPASS = "https://overpass-api.de/api/interpreter"
QUERY = """
[out:json][timeout:180];
area["ISO3166-1"="SG"][admin_level=2]->.sg;
way["highway"~"^(trunk|primary|secondary)$"](area.sg);
out geom;
"""
OUT = Path(__file__).resolve().parent.parent / "data" / "main-roads.geojson"
# Singapore's bounding box: anything outside (e.g. across the Causeway) is dropped.
LNG, LAT = (103.55, 104.1), (1.15, 1.48)


def join_lines(lines):
    """Join lines end to end where exactly one continues from a point."""
    starts = defaultdict(list)
    for i, l in enumerate(lines):
        starts[l[0]].append(i)
    used = [False] * len(lines)
    out = []
    for i, l in enumerate(lines):
        if used[i]:
            continue
        used[i] = True
        chain = list(l)
        while True:
            nxt = [j for j in starts.get(chain[-1], []) if not used[j]]
            if len(nxt) != 1:
                break
            used[nxt[0]] = True
            chain.extend(lines[nxt[0]][1:])
        out.append(chain)
    return out


def main():
    req = urllib.request.Request(
        OVERPASS,
        data=urllib.parse.urlencode({"data": QUERY}).encode(),
        headers={"User-Agent": "cyclical-data-prep/1.0 (training route planner; one-off extract)"},
    )
    with urllib.request.urlopen(req, timeout=240) as r:
        data = json.load(r)
    by_class = defaultdict(list)
    for el in data.get("elements", []):
        geom = el.get("geometry") or []
        pts = [(round(g["lon"], 5), round(g["lat"], 5)) for g in geom
               if LNG[0] < g["lon"] < LNG[1] and LAT[0] < g["lat"] < LAT[1]]
        if len(pts) >= 2:
            by_class[el["tags"]["highway"]].append(pts)
    total = sum(len(v) for v in by_class.values())
    if total < 1000:
        raise SystemExit(f"Only {total} roads came back; expected several thousand. Try again later.")
    features = [{
        "type": "Feature",
        "properties": {"highway": cls},
        "geometry": {"type": "MultiLineString", "coordinates": join_lines(lines)},
    } for cls, lines in sorted(by_class.items())]
    geo = {
        "type": "FeatureCollection",
        "license": "ODbL-1.0",
        "attribution": "© OpenStreetMap contributors",
        "features": features,
    }
    OUT.write_text(json.dumps(geo, separators=(",", ":")))
    print(f"Wrote {total:,} ways -> {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")
    for f in features:
        print(f"  {f['properties']['highway']}: {len(f['geometry']['coordinates']):,} lines")


if __name__ == "__main__":
    main()
