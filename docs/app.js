"use strict";
// Mushroom facts and colors. The five colors were checked for colorblind readers.
const SPECIES = {
  turkey:  { name: "Turkey tail", latin: "Trametes versicolor", color: "#1f78c8", blurb: "Thin, banded fans that grow in layers on dead hardwood. Old ones hold on through winter, so people find it all year." },
  reishi:  { name: "Reishi and relatives", latin: "Ganoderma", color: "#c8322a", blurb: "Shelf mushrooms, often with a shiny, lacquered cap. This group also includes the duller artist’s conk." },
  lions:   { name: "Lion’s mane", latin: "Hericium erinaceus", color: "#d99a00", blurb: "A white pom-pom of hanging spines, usually on wounded or dead hardwoods such as oak, maple and beech." },
  maitake: { name: "Maitake", latin: "Grifola frondosa", color: "#8a3c93", blurb: "Also called hen of the woods. It grows as a ruffled gray-brown cluster, usually at the foot of an oak." },
  chaga:   { name: "Chaga", latin: "Inonotus obliquus", color: "#00806a", blurb: "A cracked, charcoal-black growth, almost always on living birch trees in cold northern forests." }
};
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const REGIONS = {
  ne: "CT ME MA NH RI VT NJ NY PA", mw: "IL IN MI OH WI IA KS MN MO NE ND SD",
  so: "DE FL GA MD NC SC VA DC WV AL KY MS TN AR LA OK TX", we: "AZ CO ID MT NV NM UT WY AK CA HI OR WA"
};
// Background colors. Land cover classes are grouped, and each original color is swapped for its group's color.
const LAND = [
  ["Leafy forest", "#a5cb84", [[104, 170, 99]]], ["Evergreen forest", "#4f8a63", [[28, 99, 48]]], ["Mixed forest", "#7eae74", [[181, 201, 142]]],
  ["Wetland", "#9ccfc4", [[186, 216, 234], [112, 163, 186]]], ["Shrub and grass", "#e8e2b4", [[204, 186, 124], [226, 226, 193]]],
  ["Farmland", "#e6c98f", [[219, 216, 61], [170, 112, 40]]], ["Towns and roads", "#c9bcb8", [[221, 201, 201], [216, 147, 130], [237, 0, 0], [170, 0, 0]]],
  ["Bare ground", "#efe9df", [[178, 173, 163]]], ["Water", "#c9d8d8", [[71, 107, 160], [209, 221, 249]]]
];
const HEIGHT = [[0, "#d5e5c0"], [150, "#bcd6a0"], [450, "#e4deaa"], [900, "#dbbf8b"], [1600, "#bf9870"], [2400, "#9d7f6d"], [3300, "#c9c0bb"], [4200, "#ffffff"]];
const NLCD = "https://dmsdata.cr.usgs.gov/geoserver/ows?service=WMS&version=1.1.1&request=GetMap&layers=mrlc_Land-Cover_conus_year_data:Land-Cover_conus_year_data&styles=&time=2025-01-01T00:00:00.000Z&format=image/png&transparent=true&srs=EPSG:3857&width=256&height=256&bbox=";
const MILES = 25, HOME = [[-125, 24], [-66.5, 50]];
const $ = id => document.getElementById(id), fmt = n => n.toLocaleString("en-US");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

let P, S, keys, stats, map, chosen = new Set(), month = -1, year = 0, timer = null, stateIx = -1, where = "any", base = "plain";

/* ---------- load ---------- */
async function load() {
  const [raw, st] = await Promise.all(["data/points.json", "data/stats.json"].map(async u => {
    const r = await fetch(u); if (!r.ok) throw new Error(u + " " + r.status); return r.json();
  }));
  stats = st; keys = raw.species; S = raw.states;
  const p = raw.points, n = p.id.length, t0 = Date.UTC(2010, 0, 1);
  P = { n, id: new Float64Array(n), lat: new Float64Array(n), lon: new Float64Array(n), sp: Uint8Array.from(p.sp), st: Uint8Array.from(p.st),
        month: new Uint8Array(n), year: new Uint16Array(n), week: new Uint8Array(n), day: p.day, name: p.name, names: raw.names, areas: raw.areas, fed: new Map(), stat: new Map(), prot: new Uint8Array(n), elev: p.elev, canopy: p.canopy, loose: new Set(p.loose) };
  for (const [key, src, bit] of [["fed", p.fed, 1], ["stat", p.state, 2]]) {
    let at = 0; src.i.forEach((step, j) => { at += step; P[key].set(at, src.a[j]); P.prot[at] |= bit; });
  }
  let id = 0;
  for (let i = 0; i < n; i++) {
    id += p.id[i]; P.id[i] = id; P.lat[i] = p.lat[i] / 1e4; P.lon[i] = p.lon[i] / 1e4;
    const d = new Date(t0 + p.day[i] * 864e5); P.month[i] = d.getUTCMonth(); P.year[i] = d.getUTCFullYear();
    P.week[i] = Math.min(51, Math.floor((d - Date.UTC(P.year[i], 0, 1)) / 6048e5));
  }
}

/* ---------- filters ---------- */
const BITS = { any: 0, fed: 1, stat: 2, both: 3 }, inside = i => where === "any" || (P.prot[i] & BITS[where]) > 0;
const on = s => !chosen.size || chosen.has(s);
function counts() {                                   // month × species, after year/state/species filters
  const c = Array.from({ length: 12 }, () => new Array(keys.length).fill(0));
  for (let i = 0; i < P.n; i++) if ((!year || P.year[i] === year) && (stateIx < 0 || P.st[i] === stateIx) && inside(i)) c[P.month[i]][P.sp[i]]++;
  return c;
}
function mapFilter() {
  const f = ["all"];
  if (chosen.size) f.push(["in", ["get", "s"], ["literal", [...chosen]]]);
  if (month >= 0) f.push(["==", ["get", "m"], month]);
  if (year) f.push(["==", ["get", "y"], year]);
  if (stateIx >= 0) f.push(["==", ["get", "t"], stateIx]);
  if (where !== "any") f.push(["in", ["get", "p"], ["literal", [1, 2, 3].filter(b => b & BITS[where])]]);
  return f;
}
function refresh() {
  const c = counts(), per = keys.map((_, s) => c.reduce((a, m, i) => a + (month < 0 || i === month ? m[s] : 0), 0));
  const max = Math.max(1, ...c.map(m => m.reduce((a, v, s) => a + (on(s) ? v : 0), 0)));
  document.querySelectorAll(".month").forEach((b, m) => {
    const bar = b.querySelector(".bar"), shown = keys.map((k, s) => [k, on(s) ? c[m][s] : 0]).filter(x => x[1] / max > .012);
    const room = bar.clientHeight - 2 * Math.max(0, shown.length - 1);
    bar.replaceChildren(...shown.map(([k, v]) => { const e = el("span"); e.style.setProperty("--c", SPECIES[k].color); e.style.height = Math.max(1, v / max * room) + "px"; return e; }));
    b.setAttribute("aria-pressed", m === month);
    b.dataset.tip = `${MONTHS[m]}: ${fmt(c[m].reduce((a, v, s) => a + (on(s) ? v : 0), 0))} sightings`;
    b.setAttribute("aria-label", b.dataset.tip);
  });
  $("cards").classList.toggle("filtered", chosen.size > 0);
  document.querySelectorAll(".card").forEach((b, s) => { b.setAttribute("aria-pressed", chosen.has(s)); b.querySelector("small").textContent = fmt(per[s]) + " sightings"; });
  $("monthName").textContent = month < 0 ? "All year" : MONTHS[month];
  $("countLine").textContent = `${fmt(per.reduce((a, v, s) => a + (on(s) ? v : 0), 0))} sightings${stateIx >= 0 ? " in " + S[stateIx][1] : " across the US"}${{ any: "", fed: " on federal land", stat: " on state land", both: " on protected land" }[where]}${year ? ", " + year : ", 2010 to 2026"}`;
  const b = $("blurb"); b.hidden = chosen.size !== 1;
  if (chosen.size === 1) {
    const s = [...chosen][0], k = SPECIES[keys[s]];
    b.replaceChildren(Object.assign(el("p"), { innerHTML: `<em>${k.latin}</em>. ${k.blurb}` }));
    const all = el("button", "plain", "Show all five"); all.onclick = () => { chosen.clear(); refresh(); }; b.append(all);
  }
  if (map?.getLayer("dots")) map.setFilter("dots", mapFilter());
}
function setMonth(m) { month = m; refresh(); }
function stop() { clearInterval(timer); timer = null; $("play").textContent = "Play the year"; $("play").setAttribute("aria-pressed", "false"); }
function play() {
  if (timer) return stop();
  setMonth(month < 0 ? 0 : (month + 1) % 12);
  $("play").textContent = "Pause"; $("play").setAttribute("aria-pressed", "true");
  timer = setInterval(() => setMonth((month + 1) % 12), 1100);
}

/* ---------- place search ---------- */
const pct = v => v > 0 && v < .01 ? "Under 1%" : Math.round(v * 100) + "%";
const peak = c => c.some(Boolean) ? MONTHS[c.indexOf(Math.max(...c))] : "–";
function showPlace(title, sub, test) {
  const c = keys.map(() => new Array(12).fill(0));
  for (let i = 0; i < P.n; i++) if (test(i)) c[P.sp[i]][P.month[i]]++;
  let precise = 0, fed = 0, stat = 0;
  for (let i = 0; i < P.n; i++) if (test(i) && !P.loose.has(i)) { precise++; fed += P.prot[i] & 1; stat += P.prot[i] >> 1; }
  const rows = keys.map((k, s) => [k, c[s].reduce((a, b) => a + b, 0), c[s]]).sort((a, b) => b[1] - a[1]);
  const box = $("placeResult"); box.hidden = false;
  box.innerHTML = `<h2>${esc(title)}</h2><p>${esc(sub)}</p><table><thead><tr><th>Mushroom</th><th>Found</th><th>Peak</th></tr></thead><tbody>${
    rows.map(([k, n, m]) => `<tr><td><span class="key" style="--c:${SPECIES[k].color}"></span>${SPECIES[k].name}</td><td>${fmt(n)}</td><td>${n >= 10 ? peak(m).slice(0, 3) : n ? "Too few" : "–"}</td></tr>`).join("")}</tbody></table>${precise >= 30 ? `<p style="margin-top:8px">${pct(fed / precise)} were on protected federal land and ${pct(stat / precise)} on protected state land, counting sightings with a precise location.</p>` : ""}`;
  const b = el("button", "plain", "Clear place"); b.style.marginTop = "8px"; b.onclick = clearPlace; box.append(b);
  box.scrollIntoView({ block: "nearest" });
}
const pad = () => innerWidth <= 760 ? { top: $("panel").offsetHeight + 20, bottom: 175, left: 20, right: 20 } : { top: 30, bottom: 200, left: 350, right: 40 };
function clearPlace() { stateIx = -1; $("placeResult").hidden = true; $("place").value = ""; $("searchMsg").textContent = ""; setCircle(); map?.fitBounds(HOME, { padding: pad(), animate: !reduced }); refresh(); }
function goState(ix) {
  stateIx = ix; setCircle(); const b = S[ix][2];
  showPlace(S[ix][1], "All sightings, 2010 to 2026", i => P.st[i] === ix);
  map?.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad(), animate: !reduced });
  refresh();
}
function goPoint(lon, lat, title) {
  stateIx = -1; const k = Math.PI / 180, kx = 69.17 * Math.cos(lat * k), near = i => Math.hypot((P.lon[i] - lon) * kx, (P.lat[i] - lat) * 69.05) <= MILES;
  const dy = MILES / 69.05, dx = MILES / kx; setCircle(lon, lat, dx, dy);
  showPlace(title, `Within ${MILES} miles, 2010 to 2026`, near);
  map?.fitBounds([[lon - dx, lat - dy], [lon + dx, lat + dy]], { padding: pad(), animate: !reduced });
  refresh();
}
function setCircle(lon, lat, dx, dy) {
  const ring = lon == null ? [] : Array.from({ length: 65 }, (_, i) => [lon + dx * Math.cos(i / 32 * Math.PI), lat + dy * Math.sin(i / 32 * Math.PI)]);
  map?.getSource("ring")?.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: ring } });
}
async function search(e) {
  e.preventDefault(); const q = $("place").value.trim(), msg = $("searchMsg"); if (!q) return;
  const ix = S.findIndex(s => s[1].toLowerCase() === q.toLowerCase() || s[0] === q.toUpperCase());
  msg.textContent = ""; if (ix >= 0) return goState(ix);
  msg.textContent = "Searching…";
  try {
    const r = await fetch("https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ q, format: "json", countrycodes: "us", limit: 1 }));
    const [hit] = await r.json();
    if (!hit) { msg.textContent = "No match. Try adding the state, like “Ithaca, NY”."; return; }
    msg.textContent = ""; goPoint(+hit.lon, +hit.lat, hit.display_name.split(",").slice(0, 2).join(","));
  } catch { msg.textContent = "Place search isn’t responding. State names still work."; }
}
function nearMe() {
  const msg = $("searchMsg"); msg.textContent = "Finding your location…";
  if (!navigator.geolocation) { msg.textContent = "This browser can’t share a location. Type a place instead."; return; }
  navigator.geolocation.getCurrentPosition(p => { msg.textContent = ""; goPoint(p.coords.longitude, p.coords.latitude, "Near you"); },
    () => { msg.textContent = "Location is turned off. Type a place instead."; }, { timeout: 10000 });
}

/* ---------- one sighting ---------- */
async function openSighting(i) {
  const k = SPECIES[keys[P.sp[i]]], box = $("sighting"), sci = P.name[i] >= 0 ? P.names[P.name[i]] : k.latin;
  const date = new Date(Date.UTC(2010, 0, 1) + P.day[i] * 864e5).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
  setLayers(false); box.hidden = false; box.dataset.id = P.id[i];
  const rows = [["Found", date], ["State", S[P.st[i]][1]]];
  if (P.elev[i] != null) rows.push(["Elevation", fmt(Math.round(P.elev[i] * 3.281)) + " ft"]);
  if (P.canopy[i] != null) rows.push(["Tree cover", P.canopy[i] + "%"]);
  if (P.fed.has(i)) rows.push(["Federal land", P.areas[P.fed.get(i)]]);
  if (P.stat.has(i)) rows.push(["State land", P.areas[P.stat.get(i)]]);
  if (P.loose.has(i)) rows.push(["Location", "Approximate"]);
  box.innerHTML = `<div class="pic">Loading photo…</div><button class="close">Close</button><div class="body"><h2>${k.name}</h2><em>${esc(sci)}</em>
    <dl>${rows.map(r => `<dt>${r[0]}</dt><dd>${esc(r[1])}</dd>`).join("")}</dl><p class="credit"></p></div>`;
  box.querySelector(".close").onclick = () => { box.hidden = true; pick(-1); };
  pick(i);
  const pic = box.querySelector(".pic"), credit = box.querySelector(".credit"), mine = () => box.dataset.id === String(P.id[i]);
  const link = `<a href="https://www.gbif.org/occurrence/${P.id[i]}" target="_blank" rel="noopener">See the full record</a>`;
  credit.innerHTML = link;
  try {
    const r = await fetch("https://api.gbif.org/v1/occurrence/" + P.id[i]); if (!r.ok) throw 0;
    const o = await r.json(); if (!mine()) return;
    const m = (o.media || []).find(x => x.type === "StillImage" && /^https?:/.test(x.identifier || "") && /creativecommons\.org/.test(x.license || ""));
    if (!m) { pic.textContent = "No shareable photo"; return; }
    const img = new Image(); img.alt = `${k.name} photographed for this sighting`;
    img.onload = () => { if (mine()) pic.replaceChildren(img); }; img.onerror = () => { if (mine()) pic.textContent = "Photo didn’t load"; };
    img.src = m.identifier.replace(/^http:/, "https:").replace(/\/original\.(\w+)$/, "/medium.$1");
    const lic = /publicdomain\/zero/.test(m.license) ? "CC0" : /publicdomain/.test(m.license) ? "public domain" : "CC " + ((m.license.match(/licenses\/([a-z-]+)/) || [])[1] || "").toUpperCase();
    credit.innerHTML = `Photo: ${esc(m.creator || m.rightsHolder || o.recordedBy || "unknown")}, ${esc(lic)}. ${link}`;
  } catch { if (mine()) pic.textContent = "Photo service is busy"; }
}
function pick(i) { map?.getSource("pick")?.setData({ type: "FeatureCollection", features: i < 0 ? [] : [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [P.lon[i], P.lat[i]] } }] }); }

/* ---------- background and protected land ---------- */
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const PALETTE = LAND.flatMap(([, to, from]) => from.map(f => [f, rgb(to)])), swapped = new Map();
function landColor(r, g, b) {
  const key = r << 16 | g << 8 | b; let c = swapped.get(key);
  if (!c) { let best = Infinity; for (const [f, to] of PALETTE) { const d = (f[0] - r) ** 2 + (f[1] - g) ** 2 + (f[2] - b) ** 2; if (d < best) { best = d; c = to; } } swapped.set(key, c); }
  return c;
}
async function landTile(params, abort) {
  const [z, x, y] = params.url.replace("land://", "").split("/").map(Number), w = 40075016.685578488 / 2 ** z, o = 20037508.342789244;
  const r = await fetch(NLCD + [x * w - o, o - (y + 1) * w, (x + 1) * w - o, o - y * w].join(","), { signal: abort.signal });
  if (!r.ok) throw new Error("Land cover " + r.status);
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const cv = document.createElement("canvas"); cv.width = cv.height = 256;
  const cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(bmp, 0, 0);
  const im = cx.getImageData(0, 0, 256, 256), d = im.data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 127) { const c = landColor(d[i], d[i + 1], d[i + 2]); d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; } else d[i + 3] = 0;
  cx.putImageData(im, 0, 0);
  return { data: await (await new Promise(ok => cv.toBlob(ok))).arrayBuffer() };
}
function addBackgrounds() {
  const water = "water", dem = { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], tileSize: 256, encoding: "terrarium", maxzoom: 13, attribution: "Elevation: Mapzen" };
  map.addSource("dem", dem); map.addSource("demShade", dem);
  map.addSource("land", { type: "raster", tiles: ["land://{z}/{x}/{y}"], tileSize: 256, maxzoom: 13, bounds: [-130, 22, -64, 52], attribution: "Land types: USGS" });
  map.addSource("prot", { type: "vector", url: "pmtiles://" + new URL("data/protected.pmtiles", location.href).href, attribution: "Protected land: USGS" });
  const off = { visibility: "none" };
  map.addLayer({ id: "height", type: "color-relief", source: "dem", layout: off, paint: { "color-relief-color": ["interpolate", ["linear"], ["elevation"], ...HEIGHT.flat()] } }, water);
  map.addLayer({ id: "land", type: "raster", source: "land", layout: off, paint: { "raster-resampling": "nearest", "raster-fade-duration": 0 } }, water);
  map.addLayer({ id: "shade", type: "hillshade", source: "demShade", layout: off, paint: { "hillshade-exaggeration": .45, "hillshade-shadow-color": "#3b4636", "hillshade-highlight-color": "#ffffff" } }, water);
  const stripe = document.createElement("canvas"); stripe.width = stripe.height = 12;
  const c = stripe.getContext("2d"); c.strokeStyle = "rgba(66,76,140,.75)"; c.lineWidth = 2.2;
  for (const o of [-12, 0, 12]) { c.beginPath(); c.moveTo(o, 12); c.lineTo(o + 12, 0); c.stroke(); }
  map.addImage("stripe", c.getImageData(0, 0, 12, 12), { pixelRatio: 1.5 });
  const src = { source: "prot", "source-layer": "protected", layout: off }, under = map.getStyle().layers.find(l => l.type === "symbol")?.id;
  const line = ["interpolate", ["linear"], ["zoom"], 4, .3, 8, 1, 12, 2];
  map.addLayer({ id: "protF", type: "fill", ...src, filter: ["==", ["get", "k"], "F"], paint: { "fill-color": "#6e4a1f", "fill-opacity": .3 } }, under);
  map.addLayer({ id: "protS", type: "fill", ...src, filter: ["==", ["get", "k"], "S"], paint: { "fill-pattern": "stripe" } }, under);
  map.addLayer({ id: "lineF", type: "line", ...src, minzoom: 6, filter: ["==", ["get", "k"], "F"], paint: { "line-color": "#6e4a1f", "line-width": line } }, under);
  map.addLayer({ id: "lineS", type: "line", ...src, minzoom: 6, filter: ["==", ["get", "k"], "S"], paint: { "line-color": "#424c8c", "line-width": line } }, under);
}
function drawLayers() {
  const key = $("baseKey"), ft = m => fmt(Math.round(m * 3.281 / 100) * 100);
  key.hidden = base === "plain";
  if (base === "land") key.innerHTML = `<ul>${LAND.map(([n, c]) => `<li><span class="box" style="background:${c}"></span>${n}</li>`).join("")}</ul>`;
  if (base === "height") key.innerHTML = `<div class="ramp" style="background:linear-gradient(90deg,${HEIGHT.map(([m, c]) => `${c} ${Math.sqrt(m / 4200) * 100}%`).join(",")})"></div><div class="ends">${[0, 450, 1600, 4200].map(m => `<span style="left:${Math.sqrt(m / 4200) * 100}%">${ft(m)}</span>`).join("")}</div><small>Feet above sea level</small>`;
  if (!map?.getLayer("height")) return;
  const vis = (id, yes) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", yes ? "visible" : "none");
  vis("height", base === "height"); vis("land", base === "land"); vis("shade", base !== "plain");
  for (const id of ["landcover_wood", "park", "landuse_residential"]) vis(id, base === "plain");
  document.querySelectorAll("#overlay input").forEach(b => { vis("prot" + b.value, b.checked); vis("line" + b.value, b.checked); });
}
function setLayers(open) { $("layersBody").hidden = !open; $("layersToggle").setAttribute("aria-expanded", open); if (open && !$("sighting").hidden) { $("sighting").hidden = true; pick(-1); } }
function landAt(point) {
  const ids = ["protF", "protS"].filter(l => map.getLayer(l) && map.getLayoutProperty(l, "visibility") === "visible");
  if (!ids.length || map.getZoom() < 8) return "";
  const seen = new Set(map.queryRenderedFeatures(point, { layers: ids }).filter(f => f.properties.n).map(f => `${f.properties.n} (${f.properties.k === "F" ? "federal" : "state"})`));
  return [...seen].slice(0, 3).join(", ");
}

/* ---------- map ---------- */
function startMap() {
  maplibregl.addProtocol("pmtiles", new pmtiles.Protocol().tile); maplibregl.addProtocol("land", landTile);
  map = new maplibregl.Map({ container: "map", style: "https://tiles.openfreemap.org/styles/positron", bounds: HOME, fitBoundsOptions: { padding: pad() },
    minZoom: 2, maxZoom: 16, attributionControl: { compact: false, customAttribution: "Sightings: GBIF" }, dragRotate: false, pitchWithRotate: false });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  map.on("load", () => {
    const paint = (id, p, v) => map.getLayer(id) && map.setPaintProperty(id, p, v);   // earthy recolor of the plain base map
    paint("background", "background-color", "#eef1ea"); paint("water", "fill-color", "#c9d8d8"); paint("landcover_wood", "fill-color", "#d3dfc6");
    paint("park", "fill-color", "#dde7d1"); paint("landuse_residential", "fill-color", "#e6e8e0");
    addBackgrounds(); drawLayers();
    if (innerWidth <= 760) { const a = document.querySelector(".maplibregl-ctrl-attrib"); a.classList.add("maplibregl-compact"); a.classList.remove("maplibregl-compact-show"); a.removeAttribute("open"); }
    const features = new Array(P.n);
    for (let i = 0; i < P.n; i++) features[i] = { type: "Feature", properties: { i, s: P.sp[i], m: P.month[i], y: P.year[i], t: P.st[i], p: P.prot[i], r: (i * 7919) % 10007 }, geometry: { type: "Point", coordinates: [P.lon[i], P.lat[i]] } };
    const under = map.getStyle().layers.find(l => l.type === "symbol")?.id;
    map.addSource("s", { type: "geojson", data: { type: "FeatureCollection", features }, tolerance: 0, buffer: 16, maxzoom: 12 });
    map.addSource("ring", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addSource("pick", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "dots", type: "circle", source: "s", filter: mapFilter(),
      layout: { "circle-sort-key": ["get", "r"] },
      paint: { "circle-color": ["match", ["get", "s"], ...keys.flatMap((k, i) => [i, SPECIES[k].color]), "#888"],
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 1.5, 6, 2.8, 9, 4.5, 13, 8],
        "circle-opacity": ["interpolate", ["linear"], ["zoom"], 3, .6, 8, .85],
        "circle-stroke-color": "#fff", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 6, 0, 9, 1, 13, 2] } }, under);
    map.addLayer({ id: "ring", type: "line", source: "ring", paint: { "line-color": "#1d281c", "line-width": 2, "line-dasharray": [2, 2] } });
    map.addLayer({ id: "pick", type: "circle", source: "pick", paint: { "circle-radius": 13, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#1d281c", "circle-stroke-width": 3 } });
    map.once("idle", () => { $("loading").hidden = true; });
    const hit = e => {
      const r = 7, f = map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ["dots"] });
      return f.sort((a, b) => { const d = q => { const c = map.project(q.geometry.coordinates); return Math.hypot(c.x - e.point.x, c.y - e.point.y); }; return d(a) - d(b); })[0];
    };
    map.on("click", e => { const f = hit(e); if (f) { tip(); openSighting(f.properties.i); } else { const n = landAt(e.point); n ? tip(e.originalEvent, n) : tip(); } });
    map.on("movestart", () => tip()); map.on("mouseout", () => tip());
    map.on("mousemove", e => { const f = hit(e), n = f ? "" : landAt(e.point); map.getCanvas().style.cursor = f ? "pointer" : ""; n ? tip(e.originalEvent, n) : tip(); });
  });
}

/* ---------- seasons page ---------- */
function drawSeasons() {
  const reg = $("region").value, ok = reg === "all" ? null : new Set(REGIONS[reg].split(" "));
  const wk = keys.map(() => new Array(52).fill(0)), mo = keys.map(() => new Array(12).fill(0));
  for (let i = 0; i < P.n; i++) if (!ok || ok.has(S[P.st[i]][0])) { wk[P.sp[i]][P.week[i]]++; mo[P.sp[i]][P.month[i]]++; }
  const tot = mo.map(a => a.reduce((x, y) => x + y, 0)), few = tot.map(n => n < 60);
  const smooth = wk.map((a, s) => a.map((_, i) => (a[(i + 51) % 52] + 2 * a[i] + a[(i + 1) % 52]) / 4 / (tot[s] || 1)));
  const max = Math.max(...smooth.filter((_, s) => !few[s]).flat()), W = 520, H = 84;
  const box = $("ridges"); box.replaceChildren();
  keys.forEach((k, s) => {
    const row = el("div", "ridge"), m = SPECIES[k], best = mo[s].indexOf(Math.max(...mo[s]));
    row.innerHTML = `<div><b>${m.name}</b><small>${few[s] ? `Only ${tot[s]} sightings here` : `Busiest in ${MONTHS[best]}`}</small></div>`;
    if (few[s]) { row.append(el("div")); box.append(row); return; }
    const x = i => i / 51 * W, y = v => H - 1 - v / max * (H - 6), pts = smooth[s].map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" L");
    const h = el("div"); h.style.padding = 0;
    h.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${m.name} through the year, busiest in ${MONTHS[best]}">
      <path d="M0,${H} L${pts} L${W},${H} Z" fill="${m.color}" fill-opacity=".22"/><path d="M${pts}" fill="none" stroke="${m.color}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
    h.onpointermove = e => { const r = h.getBoundingClientRect(), q = Math.max(0, Math.min(11, Math.floor((e.clientX - r.left) / r.width * 12))); tip(e, `${m.name}, ${MONTHS[q]}: ${(100 * mo[s][q] / tot[s]).toFixed(0)}% of its sightings (${fmt(mo[s][q])})`); };
    h.onpointerleave = () => tip(); row.append(h); box.append(row);
  });
  const ax = el("div", "axis"); MONTHS.forEach(m => ax.append(el("span", "", innerWidth < 760 ? m[0] : m.slice(0, 3)))); box.append(ax);
  $("seasonTable").innerHTML = `<table><thead><tr><th>Mushroom</th>${MONTHS.map(m => `<th>${m.slice(0, 3)}</th>`).join("")}<th>Total</th></tr></thead><tbody>${keys.map((k, s) => `<tr><td>${SPECIES[k].name}</td>${mo[s].map(v => `<td>${fmt(v)}</td>`).join("")}<td>${fmt(tot[s])}</td></tr>`).join("")}</tbody></table>`;
  if (reg === "all") {
    const pc = (k, ms) => { const s = keys.indexOf(k); return Math.round(100 * ms.reduce((a, q) => a + mo[s][q], 0) / tot[s]); };
    $("seasonLede").textContent = `Maitake is the sprinter: ${pc("maitake", [8, 9])}% of its sightings come in September and October. Reishi stays busy from May to October, lion’s mane peaks in October and lingers into winter, and turkey tail turns up all year.`;
  }
}

/* ---------- habitat page ---------- */
function drawHabitat() {
  const h = stats.habitat[$("side").value], ft = v => Math.round(v * 3.281);
  const rows = [...keys.map(k => [k, SPECIES[k].name, SPECIES[k].color]), ["land", "Land in general", "#6d7568"]];
  const chart = (m, max, step, conv, unit, label) => {
    const narrow = innerWidth < 760, W = narrow ? 360 : 860, L = narrow ? 14 : 175, rh = narrow ? 50 : 40, x = v => L + 6 + conv(v) / max * (W - L - 60), H = rows.length * rh + 34;
    let g = "";
    for (let t = 0; t <= max; t += step) { const X = L + 6 + t / max * (W - L - 60); g += `<line x1="${X}" x2="${X}" y1="0" y2="${H - 28}" stroke="#d3dacb"/><text class="dim" x="${X}" y="${H - 8}" font-size="13" text-anchor="middle">${fmt(t)}${unit === "%" ? "%" : ""}</text>`; }
    rows.forEach(([k, name, c], i) => {
      const d = h[m][k], y = i * rh + (narrow ? 34 : 20), few = d.n < 50;
      g += `<text x="0" y="${narrow ? y - 14 : y + 5}" font-size="15" font-weight="600">${name}</text>`;
      if (few) { g += `<text class="dim" x="${L + 8}" y="${y + 5}" font-size="14">Too few sightings here</text>`; return; }
      const q = d.q.map(x), M = conv(d.q[2]);
      g += `<g data-tip="${name}: middle value ${fmt(M)}${unit}. Middle half: ${fmt(conv(d.q[1]))} to ${fmt(conv(d.q[3]))}${unit}."><rect x="${L}" y="${y - rh / 2 + 3}" width="${W - L}" height="${rh - 6}" fill="transparent"/>
        <line x1="${q[0]}" x2="${q[4]}" y1="${y}" y2="${y}" stroke="${c}" stroke-width="2"/><line x1="${q[1]}" x2="${q[3]}" y1="${y}" y2="${y}" stroke="${c}" stroke-width="10" stroke-opacity=".45" stroke-linecap="round"/>
        <circle cx="${q[2]}" cy="${y}" r="7" fill="${c}" stroke="#fbfcf8" stroke-width="2"/><text x="${Math.max(q[4], q[2]) + 12}" y="${y + 5}" font-size="14">${fmt(M)}${unit}</text></g>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">${g}</svg>`;
  };
  $("canopyChart").innerHTML = chart("canopy", 100, 25, v => v, "%", "Tree cover around sightings of each mushroom");
  const top = Math.max(...rows.filter(r => h.elev[r[0]].n >= 50).map(r => ft(h.elev[r[0]].q[4]))), step = top > 4000 ? 2000 : 500;
  $("elevChart").innerHTML = chart("elev", Math.ceil(top / step) * step, step, ft, " ft", "Elevation of sightings of each mushroom");
  document.querySelectorAll("#habitat [data-tip]").forEach(g => { g.onpointermove = e => tip(e, g.dataset.tip); g.onpointerleave = () => tip(); });
  const cell = (d, f, u) => d.n < 50 ? "<td>Too few</td><td></td>" : `<td>${fmt(f(d.q[2]))}${u}</td><td>${fmt(f(d.q[1]))} to ${fmt(f(d.q[3]))}${u}</td>`;
  $("habitatTable").innerHTML = `<table><thead><tr><th>Mushroom</th><th>Sightings used</th><th>Tree cover, middle</th><th>Middle half</th><th>Elevation, middle</th><th>Middle half</th></tr></thead><tbody>${rows.map(([k, n]) => `<tr><td>${n}</td><td>${fmt(h.canopy[k].n)}</td>${cell(h.canopy[k], v => v, "%")}${cell(h.elev[k], ft, " ft")}</tr>`).join("")}</tbody></table>`;
  const a = stats.habitat.all.canopy, mids = keys.map(k => a[k].q[2]);
  $("habitatLede").textContent = `All five mushrooms live on trees, and it shows. The typical sighting has ${Math.min(...mids)}% to ${Math.max(...mids)}% tree cover around it, while the typical spot in the lower 48 states has ${a.land.q[2] || "none"}.`;
}

function drawProtected() {
  const p = stats.protected, rows = [...keys.map(k => [SPECIES[k].name, p.species[k]]), ["Land in general", p.land]];
  const narrow = innerWidth < 760, W = narrow ? 360 : 860, L = narrow ? 0 : 175, rh = narrow ? 66 : 48, max = Math.ceil(Math.max(...rows.flatMap(([, v]) => [v[1] / v[0], v[2] / v[0]])) * 10) / 10, X = v => v / max * (W - L - 60);
  $("protChart").innerHTML = `<p class="legend"><span class="swatch fed"></span>Federal <span class="swatch stat"></span>State</p><svg viewBox="0 0 ${W} ${rows.length * rh}" role="img" aria-label="Share of sightings on federal and state land">
    <defs><pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#c9cdea"/><rect width="3" height="7" fill="#424c8c"/></pattern></defs>${rows.map(([n, v], i) => {
      const y = i * rh + (narrow ? 22 : 6), f = v[1] / v[0], s = v[2] / v[0];
      return `<text x="0" y="${narrow ? y - 6 : y + 21}" font-size="15" font-weight="600">${n}</text><rect x="${L}" y="${y}" width="${X(f)}" height="15" rx="3" fill="#8f6a3c"/><text x="${L + X(f) + 7}" y="${y + 13}" font-size="13">${pct(f)}</text>
        <rect x="${L}" y="${y + 17}" width="${X(s)}" height="15" rx="3" fill="url(#hatch)"/><text x="${L + X(s) + 7}" y="${y + 30}" font-size="13">${pct(s)}</text>`; }).join("")}</svg>`;
  const all = keys.reduce((a, k) => a.map((v, i) => v + p.species[k][i]), [0, 0, 0, 0]);
  $("protLede").textContent = `${pct(all[1] / all[0])} of sightings are on protected federal land and ${pct(all[2] / all[0])} are on protected state land. Across the lower 48 states, about ${pct(p.land[1] / p.land[0])} of all land is protected federal land and ${pct(p.land[2] / p.land[0])} is protected state land.`;
  $("protTable").innerHTML = `<table><thead><tr><th>State</th><th>Precise sightings</th><th>On federal land</th><th>On state land</th><th>On either</th></tr></thead><tbody>${S.map(s => [s[1], p.states[s[0]]]).map(([n, v]) => `<tr><td>${n}</td><td>${fmt(v[0])}</td>${v[0] < 30 ? "<td>Too few</td><td></td><td></td>" : [1, 2, 3].map(q => `<td>${pct(v[q] / v[0])}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function tip(e, text) { const t = $("tip"); if (!e) { t.hidden = true; return; } t.textContent = text; t.hidden = false; t.style.left = Math.min(e.clientX + 14, innerWidth - t.offsetWidth - 8) + "px"; t.style.top = Math.max(8, e.clientY - t.offsetHeight - 12) + "px"; }

/* ---------- start ---------- */
function show(v) {
  if (!["explore", "seasons", "habitat", "about"].includes(v)) v = "explore";
  document.querySelectorAll(".view").forEach(m => { m.hidden = m.id !== v; });
  document.querySelectorAll("nav button").forEach(b => b.dataset.view === v ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  tip(); if (v !== "explore") stop();
  if (v === "explore") { map?.resize(); refresh(); } if (v === "seasons") drawSeasons(); if (v === "habitat") { drawHabitat(); drawProtected(); }
}
(async () => {
  document.querySelectorAll("nav button").forEach(b => { b.onclick = () => { location.hash = b.dataset.view; }; });
  try { await load(); } catch (e) { console.error(e); $("loading").textContent = "The sightings didn’t load. Refresh to try again."; return; }
  keys.forEach((k, s) => {
    const m = SPECIES[k], b = el("button", "card"); b.style.setProperty("--c", m.color);
    b.innerHTML = `<img src="img/${k}.jpg" alt="" width="52" height="52"><span><b>${m.name}</b><small></small></span><i></i>`;
    b.onclick = () => { chosen.has(s) ? chosen.delete(s) : chosen.add(s); if (chosen.size === keys.length) chosen.clear(); refresh(); }; $("cards").append(b);
  });
  MONTHS.forEach((m, i) => {
    const b = el("button", "month"); b.append(el("div", "bar"), el("em", "", innerWidth < 760 ? m[0] : m.slice(0, 3)));
    b.onclick = () => { stop(); setMonth(month === i ? -1 : i); }; b.onpointermove = e => tip(e, b.dataset.tip); b.onpointerleave = () => tip(); $("months").append(b);
  });
  $("year").append(new Option("All", 0)); for (let y = 2026; y >= 2010; y--) $("year").append(new Option(y, y));
  $("year").onchange = e => { year = +e.target.value; refresh(); };
  S.forEach(s => $("stateList").append(new Option(s[1])));
  $("layersToggle").onclick = () => setLayers($("layersBody").hidden);
  $("base").onchange = e => { base = e.target.value; drawLayers(); }; $("overlay").onchange = drawLayers;
  $("where").onchange = e => { where = e.target.value; $("whereNote").hidden = where === "any"; refresh(); };
  if (innerWidth <= 760) setLayers(false);
  $("play").onclick = play; $("search").onsubmit = search; $("nearMe").onclick = nearMe; $("region").onchange = drawSeasons; $("side").onchange = drawHabitat;
  $("cleaning").innerHTML = `<table><thead><tr><th>Step</th><th>Sightings left</th></tr></thead><tbody>${stats.cleaning.map(([s, n]) => `<tr><td>${esc(s[0].toUpperCase() + s.slice(1))}</td><td>${fmt(n)}</td></tr>`).join("")}</tbody></table>`;
  fetch("img/credits.json").then(r => r.json()).then(c => { $("photoCredits").innerHTML = keys.map(k => `<a href="${esc(c[k].url)}">${SPECIES[k].name.toLowerCase()} by ${esc(c[k].by)}</a>`).join(", "); });
  addEventListener("hashchange", () => show(location.hash.slice(1)));
  let rs; addEventListener("resize", () => { clearTimeout(rs); rs = setTimeout(() => show(location.hash.slice(1)), 200); });
  refresh();
  try { startMap(); } catch (e) { console.error(e); $("loading").textContent = "This browser can’t draw the map. Seasons and Habitat still work."; }
  show(location.hash.slice(1));
})();
