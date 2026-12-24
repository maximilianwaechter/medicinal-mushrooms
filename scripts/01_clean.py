"""Clean the GBIF download (doi:10.15468/dl.ghqq3c) into one tidy table.

Run from the project folder: python scripts/01_clean.py
"""
from pathlib import Path
import geopandas as gpd
import pandas as pd

RAW = next(Path("data/raw").glob("*-*.zip"))
GROUP = {"Trametes": "turkey", "Ganoderma": "reishi", "Hericium": "lions",
         "Grifola": "maitake", "Inonotus": "chaga"}
FIRST_YEAR = 2010          # same start year as the first dashboard
MAX_ERROR_M = 10_000       # drop records placed more loosely than 10 km

d = pd.read_csv(RAW, sep="\t", quoting=3, low_memory=False,
                usecols=["gbifID", "genus", "species", "occurrenceStatus", "decimalLatitude",
                         "decimalLongitude", "coordinateUncertaintyInMeters", "eventDate",
                         "year", "month", "day", "recordedBy", "basisOfRecord"])
log = [("downloaded", len(d))]


def keep(mask, why):
    global d
    d = d[mask]
    log.append((why, len(d)))


keep(d.occurrenceStatus != "NOT_DETECTED", "after removing 'looked but not found'")
keep(d[["year", "month", "day"]].notna().all(axis=1), "after removing records without a full date")
keep(d.year >= FIRST_YEAR, f"after removing records before {FIRST_YEAR}")
keep(~(d.coordinateUncertaintyInMeters > MAX_ERROR_M), "after removing locations looser than 10 km")
d["sp"] = d.genus.map(GROUP)
dup = d.assign(la=d.decimalLatitude.round(4), lo=d.decimalLongitude.round(4)).duplicated(
    ["sp", "la", "lo", "year", "month", "day", "recordedBy"])
keep(~dup, "after removing repeats (same person, place, day and mushroom)")

states = gpd.read_file("data/raw/states.zip")[["NAME", "STUSPS", "geometry"]].to_crs(4326)
states = states[~states.STUSPS.isin(["PR", "GU", "VI", "MP", "AS"])]
pts = gpd.GeoDataFrame(d, geometry=gpd.points_from_xy(d.decimalLongitude, d.decimalLatitude), crs=4326)
j = gpd.sjoin(pts, states, how="left", predicate="within").drop(columns="index_right")
miss = j[j.STUSPS.isna()].drop(columns=["NAME", "STUSPS"]).to_crs(5070)
near = gpd.sjoin_nearest(miss, states.to_crs(5070), max_distance=5000).drop_duplicates("gbifID")
j = j.set_index("gbifID")
near = near.set_index("gbifID")
j.loc[near.index, ["NAME", "STUSPS"]] = near[["NAME", "STUSPS"]]
d = j.reset_index()
keep(d.STUSPS.notna(), "after removing points outside the 50 states and DC")

d = d.rename(columns={"decimalLatitude": "lat", "decimalLongitude": "lon", "STUSPS": "st",
                      "coordinateUncertaintyInMeters": "err"})
d["doy"] = pd.to_datetime(d[["year", "month", "day"]].astype(int)).dt.dayofyear
d[["gbifID", "sp", "species", "lat", "lon", "err", "year", "month", "day", "doy", "st"]].to_pickle("data/processed/clean.pkl")
pd.DataFrame(log, columns=["step", "records"]).to_csv("data/processed/cleaning_log.csv", index=False)
print("\n".join(f"{n:>8,}  {s}" for s, n in log))
print(d.sp.value_counts().to_string()); print(d.month.value_counts().sort_index().to_dict())
print("first of month share", round((d.day == 1).mean(), 3), "Jan 1:", int(((d.month == 1) & (d.day == 1)).sum()))
print("latest", d[d.year == d.year.max()].doy.max(), "err<=250:", int((d.err <= 250).sum()))
