"""Download Singapore's bus stops and write data/bus-stops.json for the Getting home card.

Source: https://data.busrouter.sg/v1/stops.min.json (busrouter.sg, built from LTA DataMall).
Each entry is {"<stop code>": [lng, lat, "Stop name", "Road"]}. The output keeps that shape
with coordinates rounded to 5 decimals (about 1 m).

    python3 scripts/prepare_bus_stops.py
"""
import json
import pathlib
import urllib.request

SRC = "https://data.busrouter.sg/v1/stops.min.json"
OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "bus-stops.json"

# Singapore's bounding box. Stops outside it (cross-border services into Johor) are dropped.
LNG = (103.55, 104.1)
LAT = (1.15, 1.48)


def main():
    req = urllib.request.Request(SRC, headers={"User-Agent": "cycle-routes data prep"})
    with urllib.request.urlopen(req, timeout=60) as r:
        raw = json.load(r)
    out, dropped = {}, 0
    for code, row in raw.items():
        lng, lat, name = float(row[0]), float(row[1]), row[2]
        road = row[3] if len(row) > 3 else ""
        if not (LNG[0] < lng < LNG[1] and LAT[0] < lat < LAT[1]):
            dropped += 1
            continue
        out[code] = [round(lng, 5), round(lat, 5), name, road]
    if len(out) < 4000:
        raise SystemExit(f"Only {len(out)} stops downloaded; expected about 5,000.")
    OUT.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print(f"Wrote {len(out)} bus stops to {OUT} ({dropped} outside Singapore skipped)")


if __name__ == "__main__":
    main()
