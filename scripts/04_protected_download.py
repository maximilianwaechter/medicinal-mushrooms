"""Download federal and state protected land from USGS PAD-US 4.1.

Kept: land managed by a federal or state agency, owned outright or formally designated, with
GAP status 1-3 (managed to stay protected), plus every state park.
Left out: military land, private easements, marine areas and proclamation boundaries.
"""
import json, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import geopandas as gpd
import pandas as pd
import requests
from shapely import make_valid
from shapely.geometry import shape

URL = ("https://services.arcgis.com/v01gqwM5QqNysAAi/arcgis/rest/services/"
       "Manager_Type_PADUS/FeatureServer/0/query")
WHERE = ("Mang_Type IN ('FED','STAT') AND Category IN ('Fee','Designation','Other') AND Des_Tp<>'MIL' "
         "AND (GAP_Sts IN ('1','2','3') OR (Mang_Type='STAT' AND Des_Tp='SP'))")
FIELDS = "OBJECTID,Mang_Type,Mang_Name,Des_Tp,Unit_Nm,State_Nm,GAP_Sts,Category"
http = requests.Session()
CACHE = Path(sys.argv[1] if len(sys.argv) > 1 else "data/processed/padus"); CACHE.mkdir(parents=True, exist_ok=True)


def ask(**p):
    for i in range(7):
        try:
            d = http.post(URL, data=p, timeout=120).json()
            if "error" not in d:
                return d
        except (requests.RequestException, ValueError):
            pass
        time.sleep(2 ** i)
    raise RuntimeError("PAD-US request kept failing")


ids = sorted(ask(where=WHERE, returnIdsOnly="true", f="json")["objectIds"])
print("areas to download", len(ids), flush=True)


def fetch(chunk):
    try:
        d = ask(objectIds=",".join(map(str, chunk)), outFields=FIELDS, outSR=4326, f="geojson",
                geometryPrecision=5, maxAllowableOffset=0.0002)
        if len(d["features"]) == len(chunk):
            return d["features"]
    except RuntimeError:
        pass
    if len(chunk) == 1:
        print("missing", chunk, flush=True); return []
    m = len(chunk) // 2
    return fetch(chunk[:m]) + fetch(chunk[m:])


def saved(job):
    """Download one batch, or reuse it if an earlier run already saved it."""
    n, chunk = job
    f = CACHE / f"{chunk[0]}_{len(chunk)}.json"
    if not f.exists():
        f.write_text(json.dumps(fetch(chunk)), encoding="utf-8")
    return json.loads(f.read_text(encoding="utf-8"))


def clean(geom):
    g = shape(geom)
    if g.is_valid:
        return g
    try:
        return make_valid(g, method="structure", keep_collapsed=False)
    except Exception:
        return g.buffer(0)


chunks = [ids[i:i + 150] for i in range(0, len(ids), 150)]
rows = []
with ThreadPoolExecutor(4) as pool:
    for n, feats in enumerate(pool.map(saved, enumerate(chunks)), 1):
        for f in feats:
            if f["geometry"]:
                rows.append({**f["properties"], "geometry": clean(f["geometry"])})
        if n % 30 == 0: print(n, "/", len(chunks), flush=True)
g = gpd.GeoDataFrame(rows, crs=4326)
g.to_pickle("data/processed/protected.pkl")
print("saved", len(g), "of", len(ids)); print(g.groupby(["Mang_Type", "Des_Tp"]).size().sort_values(ascending=False).head(30))
print(g[g.State_Nm == "PA"].sample(12, random_state=1)[["Mang_Type", "Mang_Name", "Des_Tp", "Unit_Nm"]].to_string())
