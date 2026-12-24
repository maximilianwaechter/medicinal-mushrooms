"""Add elevation and tree cover to each precisely located sighting.

Tree cover: USDA Forest Service NLCD Tree Canopy Cover, 2025, lower 48 states (240 m average).
Elevation: AWS/Mapzen terrain tiles, zoom 9 (about 230 m per pixel).
Also samples random lower-48 points, so the sightings can be compared with the land in general.
"""
import io, json, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import geopandas as gpd
import numpy as np
import pandas as pd
import requests
from PIL import Image

MAX_ERROR_M = 250
OUT = Path("data/processed")
CACHE = Path(sys.argv[1] if len(sys.argv) > 1 else OUT / "cache"); CACHE.mkdir(parents=True, exist_ok=True)
TCC = ("https://imagery.geoplatform.gov/iipp/rest/services/Vegetation/"
       "USFS_EDW_NLCD_TCC_CONUS/ImageServer/getSamples")
DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
Z = 9
http = requests.Session()


def retry(fn):
    for i in range(6):
        try:
            return fn()
        except Exception as e:
            err = e; time.sleep(2 ** i)
    raise err


def canopy(lon, lat):
    out = np.full(len(lon), np.nan)
    chunks = [np.arange(i, min(i + 500, len(lon))) for i in range(0, len(lon), 500)]

    def one(ix):
        body = {"geometry": json.dumps({"points": [[float(lon[i]), float(lat[i])] for i in ix],
                                        "spatialReference": {"wkid": 4326}}),
                "geometryType": "esriGeometryMultipoint", "returnFirstValueOnly": "true",
                "pixelSize": "240,240", "outFields": "beginyear", "f": "json",
                "mosaicRule": json.dumps({"mosaicMethod": "esriMosaicAttribute", "where": "beginyear=2025",
                                          "sortField": "beginyear", "sortValue": "2025"})}
        s = retry(lambda: http.post(TCC, data=body, timeout=90).json()["samples"])
        for r in s:
            try:
                v = float(r["value"])
            except ValueError:
                continue
            if 0 <= v <= 100:
                out[ix[r["locationId"]]] = v

    with ThreadPoolExecutor(4) as p:
        for n, _ in enumerate(p.map(one, chunks), 1):
            if n % 40 == 0: print("canopy", n, "/", len(chunks), flush=True)
    return out


def elevation(lon, lat):
    n = 2 ** Z * 256
    px = ((lon + 180) / 360 * n).astype(int)
    r = np.radians(lat)
    py = ((1 - np.log(np.tan(r) + 1 / np.cos(r)) / np.pi) / 2 * n).astype(int)
    tiles = sorted(set(zip(px // 256, py // 256)))
    print("elevation tiles", len(tiles), flush=True)

    def load(t):
        f = CACHE / f"{Z}_{t[0]}_{t[1]}.png"
        if not f.exists():
            def go():
                q = http.get(DEM.format(z=Z, x=t[0], y=t[1]), timeout=40); q.raise_for_status(); return q.content
            f.write_bytes(retry(go))
        a = np.asarray(Image.open(f).convert("RGB")).astype(float)
        return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

    out = np.full(len(lon), np.nan)
    groups = pd.DataFrame({"x": px // 256, "y": py // 256}).groupby(["x", "y"]).indices
    def fill(t):
        ix = groups[t]; out[ix] = load(t)[py[ix] % 256, px[ix] % 256]
    with ThreadPoolExecutor(16) as p:
        list(p.map(fill, tiles))
    return out


d = pd.read_pickle(OUT / "clean.pkl")
good = d.err <= MAX_ERROR_M
low48 = good & ~d.st.isin(["AK", "HI"])

states = gpd.read_file("data/raw/states.zip")
land = states[~states.STUSPS.isin(["PR", "GU", "VI", "MP", "AS", "AK", "HI"])].to_crs(5070).union_all()
rng = np.random.default_rng(1); x0, y0, x1, y1 = land.bounds
rnd = gpd.GeoSeries(gpd.points_from_xy(rng.uniform(x0, x1, 14000), rng.uniform(y0, y1, 14000)), crs=5070)
rnd = rnd[rnd.within(land)].to_crs(4326)

with ThreadPoolExecutor(2) as p:
    allpts = pd.concat([d.loc[low48, ["lon", "lat"]], pd.DataFrame({"lon": rnd.x, "lat": rnd.y})])
    c = p.submit(canopy, allpts.lon.values, allpts.lat.values)
    ept = pd.concat([d.loc[good, ["lon", "lat"]], pd.DataFrame({"lon": rnd.x, "lat": rnd.y})])
    e = p.submit(elevation, ept.lon.values, ept.lat.values)
    c, e = c.result(), e.result()
d["canopy"] = np.nan; d["elev"] = np.nan
d.loc[low48, "canopy"] = c[:low48.sum()]; d.loc[good, "elev"] = e[:good.sum()]
d.to_pickle(OUT / "habitat.pkl")
base = pd.DataFrame({"lon": rnd.x.values, "lat": rnd.y.values, "canopy": c[low48.sum():], "elev": e[good.sum():]})
base.to_pickle(OUT / "baseline.pkl")
print(d.groupby("sp")[["canopy", "elev"]].describe().round(0).to_string()); print(base[["canopy", "elev"]].describe().round(0))
print("canopy missing", int(np.isnan(c[:low48.sum()]).sum()), "of", int(low48.sum()))
