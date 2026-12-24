# Mushroom Season

An interactive map of 120,755 US sightings of five medicinal mushrooms (turkey tail, reishi and relatives, lion's mane, maitake and chaga), from January 2010 to December 2026.

- **Explore:** filter by mushroom, month, year or place, and open any sighting to see its photo, date, elevation, tree cover and any protected land it's on.
- **Layers:** switch the background to height or land types, and show federal and state protected land.
- **Seasons:** compare when each mushroom is found, by region.
- **Habitat:** compare tree cover, elevation and protected land at sightings with random spots across the lower 48 states.

## See it locally
On Windows, double-click `Preview map.bat`. Opening `docs/index.html` directly won't load the data.

## Rebuild the data
1. Get the GBIF download below and save the zip in `data/raw`. Save the Census `cb_2023_us_state_5m.zip` there as `states.zip`.
2. Install Python with `geopandas`, `pandas`, `numpy`, `requests`, `pillow`, `pmtiles` and `mapbox-vector-tile`.
3. From this folder, run `scripts/01_clean.py`, `scripts/02_habitat.py`, `scripts/04_protected_download.py`, `scripts/05_protected_build.py`, then `scripts/03_build_web.py`.

## Limits
Sightings show where people look and report, not how many mushrooms there are. Some are misidentified or have approximate locations. Elevation, tree cover and protected land are only given for sightings placed within 250 m, and tree cover only for the lower 48 states. Protected land leaves out city parks, private preserves and military land, and being on it doesn't mean picking is allowed. Don't use this map to decide what to eat.

## Sources
- GBIF.org (24 December 2026), GBIF Occurrence Download, https://doi.org/10.15468/dl.ghqq3c (CC BY-NC 4.0)
- USDA Forest Service, NLCD Tree Canopy Cover, 2025
- USGS Gap Analysis Project, PAD-US 4.1 (protected land), https://doi.org/10.5066/P96WBCHS
- USGS Annual National Land Cover Database, 2025 (land types)
- Mapzen terrain tiles on AWS (elevation), US Census Bureau (state borders)
- OpenFreeMap, OpenMapTiles and OpenStreetMap contributors (background map), Nominatim (place search)
- Species photos: public domain (CC0), credited in `docs/img/credits.json`
