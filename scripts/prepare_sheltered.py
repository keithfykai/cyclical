"""Build data/sheltered-walkways.geojson from the Coway Map open walk network.

Download the network from https://www.cowaymap.com/data (coway-map-odbl.zip), then:

    python3 scripts/prepare_sheltered.py path/to/coway-map-odbl.zip

Keeps edges that are fully or mostly covered (protection_class full or high) and suit running:
covered linkways and corridors (both typed "corridor" in the export), void decks and overhead bridges. Drops stairs, indoor and
underground passages, and anything with opening hours. Coordinates are rounded to 5 decimals
(about 1 m) and touching edges of the same shelter type are joined into longer lines.

Licence: the output is a Derivative Database of the Coway Map walk network and is published under
the Open Database License 1.0 (ODbL). Attribution: Coway Map (cowaymap.com), © OpenStreetMap
contributors, and LTA DataMall / data.gov.sg layers under the Singapore Open Data Licence 1.0.
"""
import csv
import io
import json
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

KEEP_TYPES = {"canopy", "corridor", "void_deck", "overhead_bridge"}
KEEP_CLASS = {"full", "high"}
OUT = Path(__file__).resolve().parent.parent / "data" / "sheltered-walkways.geojson"
csv.field_size_limit(10_000_000)


def parse_wkt(wkt):
    if not wkt.startswith("LINESTRING(") or not wkt.endswith(")"):
        return None
    pts = []
    for pair in wkt[len("LINESTRING("):-1].split(","):
        x, y = pair.split()
        pts.append((round(float(x), 5), round(float(y), 5)))
    return pts


def main(zip_path):
    edges = defaultdict(list)  # shelter_type -> [coords]
    kept = km = 0.0
    with zipfile.ZipFile(zip_path) as z:
        name = next(n for n in z.namelist() if n.endswith("walk_edges.csv"))
        with z.open(name) as f:
            for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8")):
                if row["protection_class"] not in KEEP_CLASS or row["shelter_type"] not in KEEP_TYPES:
                    continue
                if row["is_stairs"] == "t" or row["is_indoor"] == "t" or row["is_underground"] == "t":
                    continue
                if row["open_min"] or row["close_min"]:
                    continue
                pts = parse_wkt(row["wkt"])
                if not pts or len(pts) < 2:
                    continue
                edges[row["shelter_type"]].append(pts)
                kept += 1
                km += float(row["length_m"] or 0) / 1000

    features = []
    for shelter, lines in sorted(edges.items()):
        merged = join_lines(lines)
        features.append({
            "type": "Feature",
            "properties": {"shelter": shelter},
            "geometry": {"type": "MultiLineString", "coordinates": merged},
        })
    geo = {
        "type": "FeatureCollection",
        "license": "ODbL-1.0",
        "attribution": "Coway Map (cowaymap.com) walk network, ODbL 1.0; © OpenStreetMap contributors; "
                       "contains information from LTA DataMall and data.gov.sg under the Singapore Open Data Licence 1.0",
        "features": features,
    }
    OUT.write_text(json.dumps(geo, separators=(",", ":")))
    print(f"Kept {int(kept):,} edges, {km:,.0f} km, as {sum(len(f['geometry']['coordinates']) for f in features):,} lines "
          f"-> {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")
    for f in features:
        print(f"  {f['properties']['shelter']}: {len(f['geometry']['coordinates']):,} lines")


def join_lines(lines):
    """Join edges end to end where exactly one continues from a point, to cut repeated vertices."""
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


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
