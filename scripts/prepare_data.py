"""Prepare map data for the cycling route builder.

Usage:
  python3 scripts/prepare_data.py <CyclingPathNetwork.geojson> <BicycleParking.json> [<BicycleParking.xml> ...]

Writes data/cycling-paths.geojson (flattened, 6-decimal coordinates) and
data/bicycle-parking.geojson (LTA DataMall BicycleParkingv2 records merged and deduplicated).
"""
import json
import os
import sys
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data")


def round_line(coords):
    out = []
    for lon, lat, *_ in coords:
        p = [round(lon, 6), round(lat, 6)]
        if not out or out[-1] != p:
            out.append(p)
    return out


def prepare_paths(src):
    with open(src) as f:
        data = json.load(f)
    feats = []
    for feat in data["features"]:
        g = feat["geometry"]
        parts = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
        name = feat["properties"].get("CYL_PATH") or ""
        for part in parts:
            line = round_line(part)
            if len(line) >= 2:
                feats.append({"type": "Feature", "properties": {"n": name},
                              "geometry": {"type": "LineString", "coordinates": line}})
    with open(os.path.join(OUT, "cycling-paths.geojson"), "w") as f:
        json.dump({"type": "FeatureCollection", "features": feats}, f, separators=(",", ":"))
    return len(feats)


def parking_records(path):
    if path.endswith(".json"):
        with open(path) as f:
            return json.load(f).get("value", [])
    ns = {"d": "http://schemas.microsoft.com/ado/2007/08/dataservices"}
    recs = []
    for el in ET.parse(path).getroot().iter("{%s}element" % ns["d"]):
        rec = {}
        for child in el:
            rec[child.tag.split("}")[1]] = child.text
        recs.append(rec)
    return recs


def prepare_parking(paths):
    seen = set()
    feats = []
    for p in paths:
        for r in parking_records(p):
            lat, lon = float(r["Latitude"]), float(r["Longitude"])
            key = (r.get("Description"), round(lat, 5), round(lon, 5))
            if key in seen:
                continue
            seen.add(key)
            feats.append({"type": "Feature",
                          "properties": {"description": r.get("Description") or "Bicycle parking",
                                         "rackType": r.get("RackType") or "",
                                         "rackCount": int(r.get("RackCount") or 0),
                                         "sheltered": (r.get("ShelterIndicator") or "N") == "Y"},
                          "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]}})
    with open(os.path.join(OUT, "bicycle-parking.geojson"), "w") as f:
        json.dump({"type": "FeatureCollection", "features": feats}, f, separators=(",", ":"))
    return len(feats)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    print("path segments:", prepare_paths(sys.argv[1]))
    print("parking sites:", prepare_parking(sys.argv[2:]))
