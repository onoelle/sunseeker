/* global L */
import {
  arrowColor, formatDiff, formatHours, nearestPlace, pickPlaces, summary,
} from './logic.js';

const $ = (id) => document.getElementById(id);
const REFRESH_AFTER_MS = 60 * 60 * 1000;

const map = L.map('map', { zoomControl: false, zoomSnap: 0, minZoom: 5, maxZoom: 13 })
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

const placeRows = fetch('data/places.json').then((r) => {
  if (!r.ok) throw new Error('Ortsliste nicht ladbar');
  return r.json();
});
placeRows.catch(() => {}); // wird beim Verwenden gemeldet

let current = null; // { origin, places, hours, loadedAt }
let arrows = [];
let request = 0; // verwirft Antworten, die von einer neueren Anfrage überholt wurden

function setStatus(text, retry = null) {
  $('status').textContent = text;
  $('retry').hidden = !retry;
  $('retry').onclick = retry;
}

/** Sonnenstunden für den ganzen heutigen Tag, je Punkt in dessen Ortszeit. */
async function fetchSunHours(points) {
  const params = new URLSearchParams({
    // Zwei Nachkommastellen (rund 1 km) reichen fürs Wetter und schonen die Privatsphäre.
    latitude: points.map((p) => p.lat.toFixed(2)).join(','),
    longitude: points.map((p) => p.lon.toFixed(2)).join(','),
    daily: 'sunshine_duration',
    timezone: 'auto',
    forecast_days: '1',
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
  if (response.status === 429) throw new Error('Das Abruflimit von Open-Meteo ist erreicht. Bitte später erneut versuchen.');
  if (!response.ok) throw new Error('Die Wetterdaten konnten nicht geladen werden.');
  const data = await response.json();
  return [].concat(data).map((d) => {
    const seconds = d.daily?.sunshine_duration?.[0];
    return typeof seconds === 'number' ? seconds / 3600 : null;
  });
}

async function show(origin) {
  const id = ++request;
  setStatus('Sonnenstunden werden geladen …');
  try {
    const rows = await placeRows;
    const places = pickPlaces(origin, rows);
    const [hours, ...others] = await fetchSunHours([origin, ...places]);
    if (id !== request) return;
    if (hours === null) throw new Error('Für diesen Ort gibt es heute keine Sonnenstunden-Daten.');
    const name = origin.name || nearestPlace(origin, rows)?.name || 'Standort';
    current = {
      origin: { ...origin, name },
      hours,
      loadedAt: Date.now(),
      places: places
        .map((p, i) => ({ ...p, hours: others[i], diff: others[i] - hours }))
        .filter((p) => typeof p.hours === 'number'),
    };
    render();
  } catch (error) {
    if (id !== request) return;
    const offline = error instanceof TypeError;
    setStatus(offline ? 'Keine Verbindung. Bitte Internet prüfen.' : error.message, () => show(origin));
  }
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

function render() {
  const { origin, hours, places } = current;
  layer.clearLayers();

  arrows = places.map((p) => ({
    place: p,
    node: element('div', 'place', element('b', '', formatDiff(p.diff)), element('span', '', p.name)),
    polygon: L.polygon([], {
      color: '#39424e', weight: 1, opacity: 0.55, fillColor: arrowColor(p.diff), fillOpacity: 0.95, interactive: false,
    }).addTo(layer),
  }));

  for (const { place: p, node } of arrows) {
    label(p, node, { alt: `${p.name}: ${formatDiff(p.diff)}`, title: p.name })
      .bindPopup(element('div', '', element('b', '', p.name), element('br'),
        `${formatHours(p.hours)} Sonne heute`, element('br'), `${Math.round(p.km)} km Luftlinie`));
  }
  label(origin, element('div', 'center', element('b', '', formatHours(hours)), element('span', '', 'Sonne heute')), {
    interactive: false, keyboard: false, zIndexOffset: 1000,
  });

  setStatus(`${origin.name}: ${formatHours(hours)} Sonne heute. ${summary(places)}`);
  fit();
  drawArrows();
}

/** Zoomt so, dass der Standort genau in der Mitte bleibt und alle Orte sichtbar sind. */
function fit() {
  const { origin, places } = current;
  const top = $('search').getBoundingClientRect().bottom + 34;
  const bottom = map.getSize().y - $('panel').getBoundingClientRect().top + 34;
  const size = map.getSize();
  const halfX = size.x / 2 - 52;
  const halfY = (size.y - top - bottom) / 2;
  const at = map.project([origin.lat, origin.lon], 0);
  let scale = Infinity;
  for (const p of places) {
    const d = map.project([p.lat, p.lon], 0).subtract(at);
    scale = Math.min(scale, halfX / Math.abs(d.x), halfY / Math.abs(d.y));
  }
  const zoom = Number.isFinite(scale) && scale > 0 ? Math.log2(scale) : 8;
  // Mitte des freien Bereichs zwischen Suchfeld und Infokarte statt Mitte des Fensters.
  const center = map.project([origin.lat, origin.lon], zoom).add([0, (bottom - top) / 2]);
  map.setView(map.unproject(center, zoom), zoom, { animate: false });
}

/** Schiebt überlappende Schilder senkrecht auseinander, denn auf dem Handy ist die Breite knapp. */
function spreadLabels() {
  const boxes = arrows.map(({ place, node }) => {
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
  const start = document.querySelector('.center').offsetWidth / 2 + 5;
  const from = map.latLngToLayerPoint([current.origin.lat, current.origin.lon]);
  for (const { place, node, polygon } of arrows) {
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
  const failed = (text) => { if (id === request) setStatus(text, locate); };
  if (!navigator.geolocation) return failed('Dein Browser kennt keinen Standort. Suche oben einen Ort.');
  setStatus('Standort wird ermittelt …');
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

// Beim Zurückkehren in die App veraltete Werte (oder die von gestern) erneuern.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !current) return;
  const stale = Date.now() - current.loadedAt > REFRESH_AFTER_MS
    || new Date(current.loadedAt).toDateString() !== new Date().toDateString();
  if (stale) { if (current.origin.gps) locate(); else show(current.origin); }
});

locate();
