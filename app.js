/* global L */
import {
  CONFIG, arrowColor, formatDiff, formatHours, nearbySummary, nearestPlace, pickNearby, pickPlaces, summary,
  sunHours,
} from './logic.js?v=3';

const $ = (id) => document.getElementById(id);
const REFRESH_AFTER_MS = 60 * 60 * 1000;

const map = L.map('map', { zoomControl: false, zoomSnap: 0, doubleClickZoom: false, minZoom: 3, maxZoom: 13 })
  .setView([51.2, 10.3], 6);
map.attributionControl.setPrefix(false);
const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    + ' · Wetter: <a href="https://open-meteo.com/">Open-Meteo</a>'
    + ' · Orte: <a href="https://www.geonames.org/">GeoNames</a>',
}).addTo(map);
const layer = L.layerGroup().addTo(map);

// Leaflet lädt fehlgeschlagene Kacheln nicht erneut; nach einem Verbindungsabbruch bliebe die Karte leer.
tiles.on('tileerror', ({ tile }) => {
  const tries = Number(tile.dataset.tries || 0);
  if (tries >= 3) return;
  tile.dataset.tries = tries + 1;
  setTimeout(() => { if (tile.isConnected) tile.src = tile.src; }, 1000 * 2 ** tries);
});

async function loadRows(file) {
  const response = await fetch(`data/${file}`);
  if (!response.ok) throw new Error('Die Ortsliste konnte nicht geladen werden.');
  return response.json();
}
const placeRows = loadRows('places.json');
placeRows.catch(() => {}); // wird beim Verwenden gemeldet
let smallRows = null; // kleinere Orte, erst für den Zoom-Modus nötig
async function allRows() {
  smallRows ??= loadRows('places-small.json').catch((error) => { smallRows = null; throw error; });
  return [...await placeRows, ...await smallRows];
}

// Einstellungen bleiben auf dem Gerät gespeichert.
const settings = { distanceKm: CONFIG.distanceKm, mode: 'day' };
try {
  const saved = JSON.parse(localStorage.getItem('sonnenradar')) || {};
  if (saved.distanceKm >= 20 && saved.distanceKm <= 500) settings.distanceKm = saved.distanceKm;
  if (saved.mode === 'rest') settings.mode = 'rest';
} catch { /* ohne Speicher gelten die Voreinstellungen */ }
function saveSettings() {
  try { localStorage.setItem('sonnenradar', JSON.stringify(settings)); } catch { /* nicht schlimm */ }
}
const config = () => ({ ...CONFIG, distanceKm: settings.distanceKm });

let target = null; // zuletzt angefragter Standort, null während der Ortung
let current = null; // { origin, data, places: [{ …, data }], distanceKm, loadedAt } mit Rohdaten je Ort
let near = null; // Zoom-Modus: wie current, aber mit den Orten im Umkreis; sonst null
let labels = []; // { place, node, polygon } der gezeichneten Orte, ohne Pfeil im Zoom-Modus
let busy = false; // Ortung oder Abruf läuft
let request = 0; // verwirft Antworten, die von einer neueren Anfrage überholt wurden

function setStatus(text, retry = null, loading = false) {
  busy = loading;
  $('status').textContent = text;
  $('retry').hidden = !retry;
  $('retry').onclick = retry;
}

/** Wetterdaten für heute, je Punkt in dessen Ortszeit. */
async function fetchWeather(points) {
  const params = new URLSearchParams({
    // Zwei Nachkommastellen (rund 1 km) reichen fürs Wetter und schonen die Privatsphäre.
    latitude: points.map((p) => p.lat.toFixed(2)).join(','),
    longitude: points.map((p) => p.lon.toFixed(2)).join(','),
    daily: 'sunshine_duration',
    hourly: 'sunshine_duration',
    timezone: 'auto',
    forecast_days: '2', // die Stunde bis Mitternacht steht erst beim Folgetag
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
  if (response.status === 429) throw new Error('Das Abruflimit von Open-Meteo ist erreicht. Bitte später erneut versuchen.');
  if (!response.ok) throw new Error('Die Wetterdaten konnten nicht geladen werden.');
  return [].concat(await response.json());
}

async function show(origin) {
  const id = ++request;
  const chosen = config();
  target = origin;
  setStatus('Sonnenstunden werden geladen …', null, true);
  try {
    const rows = await placeRows;
    const places = pickPlaces(origin, rows, chosen);
    const [data, ...others] = await fetchWeather([origin, ...places]);
    if (id !== request) return;
    if (!sunHours(data)) throw new Error('Für diesen Ort gibt es heute keine Sonnenstunden-Daten.');
    const name = origin.name || nearestPlace(origin, rows)?.name || 'Standort';
    current = {
      origin: { ...origin, name },
      data,
      distanceKm: chosen.distanceKm,
      loadedAt: Date.now(),
      places: places.map((p, i) => ({ ...p, data: others[i] })).filter((p) => sunHours(p.data)),
    };
    near = null;
    render();
  } catch (error) {
    if (id === request) showError(error, () => show(origin));
  }
}

function showError(error, retry) {
  const offline = error instanceof TypeError;
  setStatus(offline ? 'Keine Verbindung. Bitte Internet prüfen.' : error.message, retry);
}

/** Zoom-Modus: Sonnenstunden der Orte rund um einen Punkt. */
async function showNear(point) {
  const id = ++request;
  map.closePopup();
  setStatus('Orte im Umkreis werden geladen …', null, true);
  try {
    const rows = await allRows();
    const { zoom } = viewport(point, circlePoints(point));
    const at = map.project([point.lat, point.lon], zoom);
    const pixel = (p) => map.project([p.lat, p.lon], zoom).subtract(at);
    // Geschätzte halbe Schildbreite; kleine Überlappungen löst spreadLabels.
    const half = (p) => Math.min(42, 8 + Math.max(18, p.name.length * 3.1));
    const circle = document.querySelector('.center').offsetWidth / 2 + 3;
    const fits = (place, chosen) => {
      const a = pixel(place);
      if (Math.abs(a.x) < half(place) + circle && Math.abs(a.y) < 20 + circle) return false;
      return chosen.every((p) => {
        const b = pixel(p);
        return Math.abs(a.x - b.x) > half(place) + half(p) + 3 || Math.abs(a.y - b.y) > 38;
      });
    };
    const places = pickNearby(point, rows, fits);
    const [data, ...others] = await fetchWeather([point, ...places]);
    if (id !== request) return;
    if (!sunHours(data)) throw new Error('Für diesen Ort gibt es heute keine Sonnenstunden-Daten.');
    near = {
      origin: { ...point, name: point.name || nearestPlace(point, rows)?.name || 'diesen Punkt' },
      data,
      loadedAt: Date.now(),
      places: places.map((p, i) => ({ ...p, data: others[i] })).filter((p) => sunHours(p.data)),
    };
    render();
  } catch (error) {
    if (id === request) showError(error, () => showNear(point));
  }
}

function closeNear() {
  request++;
  near = null;
  if (isStale(current)) refresh(); else render();
}
$('back').addEventListener('click', closeNear);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && near) closeNear(); });

/** Himmelsrichtungen auf dem Rand des Umkreises, damit er ganz ins Bild passt. */
function circlePoints({ lat, lon }) {
  const dLat = CONFIG.nearbyKm / 111;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  return [{ lat: lat + dLat, lon }, { lat: lat - dLat, lon }, { lat, lon: lon + dLon }, { lat, lon: lon - dLon }];
}

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function label(point, node, options) {
  return L.marker([point.lat, point.lon], {
    icon: L.divIcon({ className: 'anchor', html: node, iconSize: [0, 0] }), ...options,
  }).addTo(layer);
}

/**
 * Einfaches und doppeltes Tippen über Klickpaare unterscheiden. Das eingebaute dblclick
 * kommt auf Touchgeräten je nach Browser gar nicht oder nur bei sehr schnellem Tippen.
 */
function onTap(layerOrMap, single, double) {
  let last = null;
  let timer;
  layerOrMap.on('click', (event) => {
    // Zeitpunkt des Tippens selbst, damit ein ausgelastetes Gerät ihn nicht verfälscht
    const now = event.originalEvent.timeStamp;
    const p = event.containerPoint;
    if (last && now - last.time < 400 && p.distanceTo(last.point) < 30) {
      clearTimeout(timer);
      last = null;
      double(event);
      return;
    }
    last = { time: now, point: p };
    clearTimeout(timer);
    if (single) timer = setTimeout(() => single(event), 400);
  });
}

function placePopup(p, still) {
  const button = element('button', '', `Orte im Umkreis von ${CONFIG.nearbyKm} km`);
  button.type = 'button';
  button.addEventListener('click', () => showNear(p));
  return element('div', '', element('b', '', p.name), element('br'),
    `${still}${formatHours(p.hours)} Sonne heute (${formatDiff(p.diff)})`, element('br'),
    `${Math.round(p.km)} km Luftlinie`, element('br'), button);
}

function render() {
  const view = near ?? current;
  const { origin } = view;
  const { mode } = settings;
  const now = Date.now();
  const hours = sunHours(view.data, now)[mode];
  const places = view.places.map((p) => {
    const h = sunHours(p.data, now)[mode];
    return { ...p, hours: h, diff: h - hours };
  });
  const still = mode === 'rest' ? 'noch ' : '';
  layer.clearLayers();

  if (near) {
    L.circle([origin.lat, origin.lon], {
      radius: CONFIG.nearbyKm * 1000, color: '#1158cc', weight: 1.5, dashArray: '5 6', fillOpacity: 0.04, interactive: false,
    }).addTo(layer);
  }
  // Übersicht: Differenz mit Pfeil. Zoom-Modus: Sonnenstunden, die Differenz zeigt nur der farbige Rand.
  labels = places.map((p) => ({
    place: p,
    node: element('div', near ? 'place near' : 'place',
      element('b', '', near ? formatHours(p.hours) : formatDiff(p.diff)), element('span', '', p.name)),
    polygon: near ? null : L.polygon([], {
      color: '#39424e', weight: 1, opacity: 0.55, fillColor: arrowColor(p.diff), fillOpacity: 0.95, interactive: false,
    }).addTo(layer),
  }));

  for (const { place: p, node } of labels) {
    if (near) node.style.borderColor = arrowColor(p.diff);
    const marker = label(p, node, { alt: `${p.name}: ${node.firstChild.textContent}`, title: p.name });
    const open = () => map.openPopup(placePopup(p, still), [p.lat, p.lon], {
      offset: [0, -8],
      // Nicht unter Suchfeld oder Infokarte öffnen.
      autoPanPaddingTopLeft: [12, $('search').getBoundingClientRect().bottom + 10],
      autoPanPaddingBottomRight: [12, 12],
    });
    onTap(marker, open, () => showNear(p));
    marker.on('keypress', (event) => { if (event.originalEvent.key === 'Enter') open(); });
  }
  const center = label(origin, element('div', 'center', element('b', '', formatHours(hours)), element('span', '', mode === 'rest' ? 'Sonne übrig' : 'Sonne heute')), {
    keyboard: false, zIndexOffset: 1000,
  });
  onTap(center, null, () => { if (!near) showNear(origin); });

  for (const id of ['distance', 'distance-value']) $(id).hidden = Boolean(near);
  document.querySelector('label[for=distance]').hidden = Boolean(near);
  $('back').hidden = !near;
  setStatus(near
    ? `Rund um ${origin.name}: ${still}${formatHours(hours)} Sonne heute. ${nearbySummary(hours, places, mode)}`
    : `${origin.name}: ${still}${formatHours(hours)} Sonne heute. ${summary(hours, places, mode, { ...CONFIG, distanceKm: view.distanceKm })}`);
  fit();
  drawArrows();
}

function fit() {
  const { origin, places } = near ?? current;
  const { center, zoom } = viewport(origin, near ? circlePoints(origin) : places);
  map.setView(center, zoom, { animate: false });
}

/** Ausschnitt, in dem der Punkt genau in der Mitte liegt und alle Orte sichtbar sind. */
function viewport(origin, places) {
  const size = map.getSize();
  const panel = $('panel').getBoundingClientRect();
  // Im Querformat auf dem Handy stehen Suche und Infokarte links neben der Karte (siehe style.css).
  const docked = matchMedia('(max-height: 520px) and (min-width: 640px)').matches;
  const top = docked ? 26 : $('search').getBoundingClientRect().bottom + 34;
  const bottom = docked ? 40 : size.y - panel.top + 34;
  const left = docked ? panel.right : 0;
  const halfX = (size.x - left) / 2 - 52;
  const halfY = (size.y - top - bottom) / 2;
  const at = map.project([origin.lat, origin.lon], 0);
  let scale = Infinity;
  for (const p of places) {
    const d = map.project([p.lat, p.lon], 0).subtract(at);
    scale = Math.min(scale, halfX / Math.abs(d.x), halfY / Math.abs(d.y));
  }
  const zoom = Number.isFinite(scale) && scale > 0 ? Math.log2(scale) : 8;
  // Mitte des freien Bereichs zwischen Suchfeld und Infokarte statt Mitte des Fensters.
  const center = map.project([origin.lat, origin.lon], zoom).add([-left / 2, (bottom - top) / 2]);
  return { center: map.unproject(center, zoom), zoom };
}

/** Schiebt überlappende Schilder senkrecht auseinander, denn auf dem Handy ist die Breite knapp. */
function spreadLabels() {
  const boxes = labels.map(({ place, node }) => {
    const { x, y } = map.latLngToLayerPoint([place.lat, place.lon]);
    return { node, x, y, y0: y, w: node.offsetWidth, h: node.offsetHeight };
  });
  for (let round = 0; round < 30; round++) {
    let moved = false;
    for (const a of boxes) {
      for (const b of boxes) {
        if (a === b || a.y > b.y) continue;
        const overlap = (a.h + b.h) / 2 + 3 - (b.y - a.y);
        if (overlap <= 0.5 || Math.abs(a.x - b.x) >= (a.w + b.w) / 2 + 3) continue;
        a.y -= overlap / 2;
        b.y += overlap / 2;
        moved = true;
      }
    }
    if (!moved) break;
  }
  for (const b of boxes) b.node.style.top = `${b.y - b.y0}px`;
}

/** Pfeile haben feste Pixelbreite und werden deshalb je Zoomstufe neu berechnet. */
function drawArrows() {
  if (!current) return;
  spreadLabels();
  if (near) return;
  const start = document.querySelector('.center').offsetWidth / 2 + 5;
  const from = map.latLngToLayerPoint([current.origin.lat, current.origin.lon]);
  for (const { place, node, polygon } of labels) {
    const to = map.latLngToLayerPoint([place.lat, place.lon]);
    const delta = to.subtract(from);
    const length = Math.hypot(delta.x, delta.y);
    const u = delta.divideBy(length || 1);
    // Vor dem Schild enden: dessen Rand liegt je nach Richtung verschieden weit außen.
    const labelEdge = Math.min(node.offsetWidth / 2 / Math.abs(u.x || 1e-9), node.offsetHeight / 2 / Math.abs(u.y || 1e-9));
    const tip = length - labelEdge - 3;
    if (tip - start < 14) { polygon.setLatLngs([]); continue; }
    const neck = tip - Math.min(20, (tip - start) * 0.6);
    const outline = [[start, 5], [neck, 5], [neck, 13], [tip, 0], [neck, -13], [neck, -5], [start, -5]];
    polygon.setLatLngs(outline.map(([along, side]) => map.layerPointToLatLng([
      from.x + u.x * along - u.y * side,
      from.y + u.y * along + u.x * side,
    ])));
  }
}
map.on('zoomend', drawArrows);
map.on('resize', () => { if (current) { fit(); drawArrows(); } });

function locate() {
  const id = ++request;
  target = null;
  const failed = (text) => {
    if (id !== request) return;
    target = current?.origin ?? null;
    setStatus(text, locate);
  };
  if (!navigator.geolocation) return failed('Dein Browser kennt keinen Standort. Suche oben einen Ort.');
  setStatus('Standort wird ermittelt …', null, true);
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => { if (id === request) show({ lat: coords.latitude, lon: coords.longitude, gps: true }); },
    (error) => failed(error.code === error.PERMISSION_DENIED
      ? 'Der Standort ist nicht freigegeben. Suche oben einen Ort oder erlaube den Zugriff.'
      : 'Der Standort wurde nicht gefunden. Suche oben einen Ort.'),
    { timeout: 15000, maximumAge: 5 * 60 * 1000 },
  );
}
$('locate').addEventListener('click', () => { $('query').value = ''; $('results').hidden = true; locate(); });

let searchTimer;
let searchId = 0;
async function search() {
  const id = ++searchId;
  const text = $('query').value.trim();
  if (text.length < 2) { $('results').hidden = true; return; }
  let items;
  try {
    const params = new URLSearchParams({ name: text, count: '5', language: 'de' });
    const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`);
    if (!response.ok) throw new Error();
    const found = (await response.json()).results || [];
    items = found.map((r) => {
      const button = element('button', '', r.name, ' ', element('small', '', [r.admin1, r.country].filter(Boolean).join(', ')));
      button.type = 'button';
      button.addEventListener('click', () => {
        $('query').value = r.name;
        $('results').hidden = true;
        $('query').blur();
        show({ lat: r.latitude, lon: r.longitude, name: r.name });
      });
      return element('li', '', button);
    });
    if (!items.length) items = [element('li', 'note', 'Kein Ort gefunden.')];
  } catch {
    items = [element('li', 'note', 'Die Ortssuche ist gerade nicht erreichbar.')];
  }
  if (id !== searchId) return;
  $('results').replaceChildren(...items);
  $('results').hidden = false;
}
$('query').addEventListener('input', () => {
  searchId++;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 300);
});
$('search').addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(searchTimer);
  const first = $('results').querySelector('button');
  if (first && !$('results').hidden) first.click(); else search();
});
map.on('click', () => { $('results').hidden = true; });
// Doppeltippen auf die Karte: gemeint ist der Ort, dessen Name dort steht, sonst genau dieser Punkt.
onTap(map, null, async ({ latlng, containerPoint }) => {
  if (!current) return;
  const rows = await placeRows.catch(() => []);
  const hit = rows.find(([, lat, lon]) => Math.abs(lat - latlng.lat) < 1
    && map.latLngToContainerPoint([lat, lon]).distanceTo(containerPoint) < 30);
  showNear(hit ? { name: hit[0], lat: hit[1], lon: hit[2] } : { lat: latlng.lat, lon: latlng.lng });
});

$('distance').value = settings.distanceKm;
const showDistance = () => { $('distance-value').textContent = `${$('distance').value} km`; };
showDistance();
$('distance').addEventListener('input', showDistance);
let distanceTimer;
$('distance').addEventListener('change', () => {
  settings.distanceKm = Number($('distance').value);
  saveSettings();
  // Mit den Pfeiltasten kommen viele Änderungen kurz nacheinander.
  clearTimeout(distanceTimer);
  distanceTimer = setTimeout(() => { if (target) show(target); }, 300);
});

for (const radio of document.querySelectorAll('input[name=mode]')) {
  radio.checked = radio.value === settings.mode;
  radio.addEventListener('change', () => {
    settings.mode = radio.value;
    saveSettings();
    // Beide Werte sind schon geladen. Läuft gerade eine Anfrage, zeichnet sie selbst neu.
    if (current && !busy) render();
  });
}

function isStale({ loadedAt }) {
  return Date.now() - loadedAt > REFRESH_AFTER_MS || new Date(loadedAt).toDateString() !== new Date().toDateString();
}
function refresh() {
  if (near) showNear(near.origin);
  else if (current.origin.gps) locate();
  else show(current.origin);
}
// Beim Zurückkehren in die App veraltete Werte (oder die von gestern) erneuern.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !current) return;
  if (isStale(near ?? current)) refresh(); else if (settings.mode === 'rest' && !busy) render();
});

locate();
