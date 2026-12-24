"""Match sightings to protected land and draw the protected land as one map tile file.

Writes data/processed/protected_match.pkl and docs/data/protected.pmtiles.
"""
import math
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import geopandas as gpd
import mapbox_vector_tile as mvt
import numpy as np
import pandas as pd
import shapely
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer
import gzip

MAXZ, EXTENT, R = 9, 4096, 20037508.342789244
AGENCY = {"USFS": "US Forest Service", "BLM": "Bureau of Land Management", "NPS": "National Park Service",
          "FWS": "US Fish and Wildlife Service", "USACE": "Army Corps of Engineers", "USBR": "Bureau of Reclamation",
          "TVA": "Tennessee Valley Authority", "NOAA": "NOAA", "SPR": "State parks", "SFW": "State fish and wildlife",
          "SDNR": "State natural resources", "SDC": "State conservation", "SLB": "State land board", "SDOL": "State lands",
          "OTHS": "State agency", "OTHF": "Federal agency"}


def name(r):
    n = (r.Unit_Nm or "").strip()
    return n if n and n.lower() not in ("unknown", "none", "n/a", "not available") else AGENCY.get(r.Mang_Name, "Unnamed area")


def tiles_for(job):
    """Cut one square of the country into every zoom level it covers."""
    z0, x0, y0, kinds, names, geoms = job
    out, stack = [], [(z0, x0, y0, np.arange(len(geoms)), np.array(geoms, dtype=object))]
    while stack:
        z, x, y, ix, gs = stack.pop()
        size = 2 * R / 2 ** z; ax, ay = -R + x * size, R - (y + 1) * size; pad = size * 8 / EXTENT
        c = shapely.clip_by_rect(gs, ax - pad, ay - pad, ax + size + pad, ay + size + pad)
        keep = ~shapely.is_empty(c)
        if not keep.any():
            continue
        ix, c = ix[keep], c[keep]
        out.append((z, x, y, encode(z, ax, ay, size, ix, c, kinds, names)))
        if z < MAXZ:
            stack += [(z + 1, 2 * x + i, 2 * y + j, ix, c) for i in (0, 1) for j in (0, 1)]
    return out


def encode(z, ax, ay, size, ix, c, kinds, names):
    px = size / EXTENT
    big = shapely.area(c) >= (px * (24 if z < 7 else 8)) ** 2          # skip specks too small to see
    ix, c = ix[big], c[big]
    layers = []
    if len(c):
        s = shapely.simplify(c, px * (6 if z < MAXZ else 2), preserve_topology=False)
        feats = []
        for k in ("FED", "STAT"):
            m = kinds[ix] == k
            if not m.any(): continue
            if z < 8:                                                  # far out: one merged shape per kind
                feats.append({"geometry": shapely.union_all(shapely.buffer(s[m], 0)), "properties": {"k": k[0]}})
            else:
                feats += [{"geometry": g, "properties": {"k": k[0], "n": names[i]}} for g, i in zip(s[m], ix[m])]
        feats = [f for f in feats if not f["geometry"].is_empty and f["geometry"].area > 0]
        for f in feats:
            g = f["geometry"]
            if g.geom_type == "GeometryCollection":
                f["geometry"] = shapely.union_all([p for p in g.geoms if "Polygon" in p.geom_type])
        if feats:
            layers = [{"name": "protected", "features": feats}]
    if not layers:
        return None
    return gzip.compress(mvt.encode(layers, default_options={"quantize_bounds": (ax, ay, ax + size, ay + size), "extents": EXTENT}))


def main():
    g = gpd.read_pickle("data/processed/protected.pkl") if hasattr(gpd, "read_pickle") else pd.read_pickle("data/processed/protected.pkl")
    g = g[g.geometry.notna() & ~g.geometry.is_empty].reset_index(drop=True)
    g["name"] = [name(r) for r in g.itertuples()]; g["area"] = g.to_crs(5070).area

    d = pd.read_pickle("data/processed/habitat.pkl"); base = pd.read_pickle("data/processed/baseline.pkl")
    def match(t):
        p = gpd.GeoDataFrame(t[["lon", "lat"]], geometry=gpd.points_from_xy(t.lon, t.lat), crs=4326)
        out = pd.DataFrame(index=t.index)
        for k in ("FED", "STAT"):
            j = gpd.sjoin(p, g.loc[g.Mang_Type == k, ["name", "area", "geometry"]], predicate="within")
            j = j.sort_values("area", ascending=False)                 # name the largest area, the park and not a sub-zone
            out[k] = j[~j.index.duplicated()]["name"].reindex(t.index)
        return out
    good = d.err <= 250
    m = match(d[good].reset_index(drop=True)); m.index = d.index[good]
    b = match(base)
    pd.to_pickle({"sightings": m, "baseline": b}, "data/processed/protected_match.pkl")
    print("sightings on federal", round(m.FED.notna().mean(), 3), "state", round(m.STAT.notna().mean(), 3),
          "either", round((m.FED.notna() | m.STAT.notna()).mean(), 3), flush=True)
    print("random land federal", round(b.FED.notna().mean(), 3), "state", round(b.STAT.notna().mean(), 3),
          "either", round((b.FED.notna() | b.STAT.notna()).mean(), 3), flush=True)

    w = g.to_crs(3857); geoms = w.geometry.values; kinds = g.Mang_Type.values; names = g.name.values
    bd = shapely.bounds(geoms); Z0 = 5; size = 2 * R / 2 ** Z0; jobs = []; low = {}
    for x in range(2 ** Z0):
        for y in range(2 ** Z0):
            ax, ay = -R + x * size, R - (y + 1) * size
            hit = np.flatnonzero((bd[:, 0] < ax + size) & (bd[:, 2] > ax) & (bd[:, 1] < ay + size) & (bd[:, 3] > ay))
            if len(hit): jobs.append((Z0, x, y, kinds[hit], names[hit], geoms[hit]))
    print("squares", len(jobs), flush=True)
    tiles = {}
    jobs.sort(key=lambda j: -len(j[5]))
    with ProcessPoolExecutor(6) as pool:
        for r in pool.map(tiles_for, jobs):
            tiles.update({(z, x, y): t for z, x, y, t in r if t})
    for z in range(Z0 - 1, 1, -1):                                     # the few wide-view tiles
        s = shapely.simplify(geoms, 2 * R / 2 ** z / EXTENT * 6, preserve_topology=False); s = shapely.make_valid(s)
        size = 2 * R / 2 ** z
        for x in range(2 ** z):
            for y in range(2 ** z):
                ax, ay = -R + x * size, R - (y + 1) * size
                hit = np.flatnonzero((bd[:, 0] < ax + size) & (bd[:, 2] > ax) & (bd[:, 1] < ay + size) & (bd[:, 3] > ay))
                if not len(hit): continue
                c = shapely.clip_by_rect(s[hit], ax, ay, ax + size, ay + size); ok = ~shapely.is_empty(c)
                if ok.any():
                    t = encode(z, ax, ay, size, hit[ok], c[ok], kinds, names)
                    if t: tiles[(z, x, y)] = t
    out = Path("docs/data/protected.pmtiles")
    with open(out, "wb") as f:
        wr = Writer(f)
        for (z, x, y), t in sorted(tiles.items(), key=lambda kv: zxy_to_tileid(*kv[0])):
            wr.write_tile(zxy_to_tileid(z, x, y), t)
        wr.finalize({"tile_type": TileType.MVT, "tile_compression": Compression.GZIP, "min_zoom": 2, "max_zoom": MAXZ,
                     "min_lon_e7": -1800000000, "min_lat_e7": 180000000, "max_lon_e7": -650000000, "max_lat_e7": 720000000,
                     "center_zoom": 4, "center_lon_e7": -960000000, "center_lat_e7": 380000000},
                    {"vector_layers": [{"id": "protected", "fields": {"k": "String", "n": "String"}}], "attribution": "USGS PAD-US 4.1"})
    per = pd.Series([z for z, _, _ in tiles]).value_counts().sort_index().to_dict()
    print("tiles", per, "MB", round(out.stat().st_size / 1e6, 1), "largest tile KB", round(max(map(len, tiles.values())) / 1e3))


if __name__ == "__main__":
    main()
