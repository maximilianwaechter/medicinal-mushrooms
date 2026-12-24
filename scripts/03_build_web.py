"""Write the small files the web page loads: docs/data/points.json and docs/data/stats.json."""
import json
from pathlib import Path
import geopandas as gpd
import numpy as np
import pandas as pd

ORDER = ["turkey", "reishi", "lions", "maitake", "chaga"]
d = pd.read_pickle("data/processed/habitat.pkl")
old = d.index
d = d.sort_values("gbifID")
order = d.index
d = d.reset_index(drop=True)
base = pd.read_pickle("data/processed/baseline.pkl")
for t in (d, base):                      # the lowest land in the US is 86 m below sea level
    t.loc[t.elev < -90, "elev"] = np.nan

states = gpd.read_file("data/raw/states.zip")
states = states[~states.STUSPS.isin(["PR", "GU", "VI", "MP", "AS"])].sort_values("NAME")
codes = states.STUSPS.tolist()
box = {"AK": [-170, 54, -130, 71.5]}     # Alaska crosses the date line, so set its box by hand
st = [[r.STUSPS, r.NAME, box.get(r.STUSPS, [round(float(v), 2) for v in r.geometry.bounds])] for r in states.itertuples()]

match = pd.read_pickle("data/processed/protected_match.pkl")
prot = match["sightings"].reindex(order).reset_index(drop=True)      # same order as the sightings
areas = sorted(set(prot.FED.dropna()) | set(prot.STAT.dropna()))
area_ix = {a: i for i, a in enumerate(areas)}


def sparse(s):
    s = s.dropna()
    return {"i": np.diff(s.index.to_numpy(), prepend=0).tolist(), "a": s.map(area_ix).tolist()}


names = sorted(d.species.dropna().unique())
day = (pd.to_datetime(d[["year", "month", "day"]].astype(int)) - pd.Timestamp("2010-01-01")).dt.days
ids = d.gbifID.astype("int64").to_numpy()
num = lambda s: [None if pd.isna(v) else int(round(v)) for v in s]
pts = {"id": np.diff(ids, prepend=0).tolist(),
       "lat": (d.lat * 1e4).round().astype(int).tolist(), "lon": (d.lon * 1e4).round().astype(int).tolist(),
       "sp": d.sp.map(ORDER.index).tolist(), "day": day.tolist(), "st": d.st.map(codes.index).tolist(),
       "name": [names.index(s) if isinstance(s, str) else -1 for s in d.species],
       "elev": num(d.elev), "canopy": num(d.canopy),
       "fed": sparse(prot.FED), "state": sparse(prot.STAT),
       "loose": np.flatnonzero(~(d.err <= 250)).tolist()}
Path("docs/data").mkdir(parents=True, exist_ok=True)
json.dump({"species": ORDER, "names": names, "states": st, "areas": areas, "points": pts},
          open("docs/data/points.json", "w"), separators=(",", ":"))


def spread(v):
    v = v.dropna()
    return {"n": int(len(v)), "q": [int(round(x)) for x in v.quantile([.1, .25, .5, .75, .9])]}


hab = {}
for name, lo, hi in [("all", -180, 0), ("east", -100, 0), ("west", -180, -100)]:
    a = d[d.lon.between(lo, hi) & ~d.st.isin(["AK", "HI"])]; b = base[base.lon.between(lo, hi)]
    hab[name] = {m: {**{s: spread(a.loc[a.sp == s, m]) for s in ORDER}, "land": spread(b[m])} for m in ("canopy", "elev")}
good = (d.err <= 250)


def held(m):
    f, s = m.FED.notna(), m.STAT.notna()
    return [int(len(m)), int(f.sum()), int(s.sum()), int((f | s).sum())]


protected = {"species": {k: held(prot[good & (d.sp == k) & ~d.st.isin(["AK", "HI"])]) for k in ORDER},
             "land": held(match["baseline"]),
             "states": {c: held(prot[good & (d.st == c)]) for c in codes}}
log = pd.read_csv("data/processed/cleaning_log.csv").values.tolist()
last = d[["year", "month", "day"]].astype(int).max(axis=0)
latest = str((pd.Timestamp("2010-01-01") + pd.Timedelta(days=int(day.max()))).date())
json.dump({"habitat": hab, "protected": protected, "cleaning": log, "latest": latest}, open("docs/data/stats.json", "w"), separators=(",", ":"))
print("records", len(d), "latest", latest, {f.name: f.stat().st_size for f in Path("docs/data").iterdir()})
for r in hab: print(r, {m: {k: (v["n"], v["q"]) for k, v in hab[r][m].items()} for m in hab[r]})
print("protected", protected)
print("share within 250 m:", round((d.err <= 250).mean(), 3))
