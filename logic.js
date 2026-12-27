// Reine Rechenlogik ohne DOM und Netzwerk, siehe test/logic.test.js.

export const CONFIG = {
  distanceKm: 100, // voreingestellte Zielentfernung (Luftlinie)
  tolerance: 0.2, // erlaubte Abweichung davon als Anteil …
  minToleranceKm: 8, // … mindestens aber so viel, sonst fehlen bei kurzen Entfernungen Orte
  nearbyKm: 20, // Umkreis im Zoom-Modus
  nearbyMax: 16, // höchstens so viele Orte im Zoom-Modus
  focusMax: 8, // so viele Orte in der Richtungsansicht
  focusRange: [0.6, 1.6], // Entfernungen in der Richtungsansicht als Anteil der eingestellten
  directions: 8, // Anzahl der Himmelsrichtungen
  weakHours: 0.5, // ab hier farbig (blass)
  strongHours: 2, // ab hier kräftig
};

const RAD = Math.PI / 180;

export function distanceKm(a, b) {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Kompasskurs von a nach b in Grad (0 = Norden, 90 = Osten). */
export function bearing(a, b) {
  const dLon = (b.lon - a.lon) * RAD;
  const y = Math.sin(dLon) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD)
    - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

const angleBetween = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/**
 * Größter Ort je Himmelsrichtung im Entfernungsring, mit Mindestabstand zu den Nachbarn,
 * damit sich Pfeile und Schilder nicht überdecken.
 * Richtungen ohne Ort (z. B. offenes Meer) entfallen.
 * @param rows Zeilen [Name, Breite, Länge, Einwohner], absteigend nach Einwohnern
 */
export function pickPlaces(origin, rows, config = CONFIG) {
  const sector = 360 / config.directions;
  const toleranceKm = Math.max(config.distanceKm * config.tolerance, config.minToleranceKm);
  const maxLat = (config.distanceKm + toleranceKm) / 111;
  const candidates = [];
  for (const [name, lat, lon, population] of rows) {
    if (Math.abs(lat - origin.lat) > maxLat) continue;
    const km = distanceKm(origin, { lat, lon });
    if (Math.abs(km - config.distanceKm) > toleranceKm) continue;
    const deg = bearing(origin, { lat, lon });
    candidates.push({ name, lat, lon, population, km, bearing: deg, sector: Math.round(deg / sector) % config.directions });
  }
  const chosen = new Array(config.directions).fill(null);
  // Bleibt eine Richtung wegen des Abstands leer, zählt im zweiten Durchgang ein kleinerer Abstand.
  for (const minAngle of [sector * 0.6, sector * 0.4]) {
    for (const c of candidates) {
      if (!chosen[c.sector] && chosen.every((p) => !p || angleBetween(p.bearing, c.bearing) >= minAngle)) {
        chosen[c.sector] = c;
      }
    }
  }
  return chosen.filter(Boolean);
}

/**
 * Orte im Umkreis für den Zoom-Modus, größte zuerst.
 * @param fits Prüft, ob das Schild des Ortes neben den schon gewählten Platz hat
 */
export function pickNearby(center, rows, fits, config = CONFIG) {
  const chosen = [];
  for (const [name, lat, lon, population] of rows) {
    if (chosen.length >= config.nearbyMax) break;
    if (Math.abs(lat - center.lat) > config.nearbyKm / 111) continue;
    const km = distanceKm(center, { lat, lon });
    const place = { name, lat, lon, population, km };
    if (km <= config.nearbyKm && fits(place, chosen)) chosen.push(place);
  }
  return chosen;
}

export const DIRECTIONS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];

/** Punkt in gegebener Richtung und Entfernung (genähert, reicht für den Kartenausschnitt). */
export function pointAt({ lat, lon }, deg, km) {
  return {
    lat: lat + (km * Math.cos(deg * RAD)) / 111,
    lon: lon + (km * Math.sin(deg * RAD)) / (111 * Math.cos(lat * RAD)),
  };
}

/**
 * Orte für die Richtungsansicht: gewählte Himmelsrichtung samt beiden Nachbarn, größte zuerst.
 * @param fits Prüft, ob Schild und Pfeil des Ortes neben den schon gewählten Platz haben
 */
export function pickInDirection(origin, rows, deg, fits, config = CONFIG) {
  const [min, max] = config.focusRange.map((share) => share * config.distanceKm);
  const chosen = [];
  for (const [name, lat, lon, population] of rows) {
    if (chosen.length >= config.focusMax) break;
    if (Math.abs(lat - origin.lat) > max / 111) continue;
    const km = distanceKm(origin, { lat, lon });
    if (km < min || km > max) continue;
    const place = { name, lat, lon, population, km, bearing: bearing(origin, { lat, lon }) };
    if (angleBetween(place.bearing, deg) <= 540 / config.directions && fits(place, chosen)) chosen.push(place);
  }
  return chosen;
}

export function nearestPlace(origin, rows) {
  let best = null;
  for (const [name, lat, lon] of rows) {
    if (Math.abs(lat - origin.lat) > 0.5) continue;
    const km = distanceKm(origin, { lat, lon });
    if (!best || km < best.km) best = { name, km };
  }
  return best;
}

/**
 * Sonnenstunden eines Ortes aus einer Open-Meteo-Antwort: heute (ganzer Tag), heute ab jetzt und morgen.
 * Jeder Stundenwert zählt die Sekunden der vorangegangenen Stunde, der Wert für 14:00 also 13 bis 14 Uhr.
 * Die angebrochene Stunde zählt anteilig.
 */
export function sunHours(data, now = Date.now()) {
  const times = data.hourly?.time;
  const values = data.hourly?.sunshine_duration;
  const daily = data.daily?.sunshine_duration;
  const dates = data.daily?.time;
  if (!times || !values || !daily || !dates) return null;
  const offset = data.utc_offset_seconds * 1000;
  // Gespeicherte Vorhersagen können von gestern sein: den heutigen Tag am Ort suchen.
  const today = new Date(now + offset).toISOString().slice(0, 10);
  const index = today < dates[0] ? 0 : dates.indexOf(today);
  const day = daily[index];
  const tomorrow = daily[index + 1];
  if (typeof day !== 'number' || typeof tomorrow !== 'number') return null;
  const HOUR = 3600 * 1000;
  let rest = 0;
  for (let i = index * 24 + 1; i <= index * 24 + 24 && i < times.length; i++) {
    const end = Date.parse(`${times[i]}Z`) - offset;
    rest += (values[i] || 0) * Math.min(1, Math.max(0, (end - now) / HOUR));
  }
  return { day: day / 3600, rest: rest / 3600, tomorrow: tomorrow / 3600 };
}

const PALE_YELLOW = [255, 236, 158];
const STRONG_YELLOW = [255, 179, 0];
const PALE_BLUE = [190, 216, 248];
const STRONG_BLUE = [17, 88, 204];
const GREY = 'rgb(184, 189, 196)';

const roundTenth = (hours) => Math.round(hours * 10) / 10;

/** Pfeilfarbe: gelb = mehr Sonne, blau = weniger, grau = kaum Unterschied. */
export function arrowColor(diffHours, config = CONFIG) {
  // Gerundet wie angezeigt, damit Zahl und Farbe zusammenpassen.
  const size = Math.abs(roundTenth(diffHours));
  if (size < config.weakHours) return GREY;
  const t = Math.min(1, (size - config.weakHours) / (config.strongHours - config.weakHours));
  const [from, to] = diffHours > 0 ? [PALE_YELLOW, STRONG_YELLOW] : [PALE_BLUE, STRONG_BLUE];
  return `rgb(${from.map((c, i) => Math.round(c + (to[i] - c) * t)).join(', ')})`;
}

const format = (n) => n.toFixed(1).replace('.', ',');

export const formatHours = (hours) => `${format(roundTenth(hours))}\u00a0h`;

export function formatDiff(diffHours) {
  const r = roundTenth(diffHours);
  if (r === 0) return '±0\u00a0h';
  return `${r > 0 ? '+' : '−'}${format(Math.abs(r))}\u00a0h`;
}

export function summary(hours, places, mode = 'day', config = CONFIG) {
  if (!places.length) return 'Im Umkreis wurden keine Orte gefunden.';
  if (mode === 'rest' && [hours, ...places.map((p) => p.hours)].every((h) => roundTenth(h) === 0)) {
    return 'Auch im Umkreis scheint heute keine Sonne mehr.';
  }
  const best = places.reduce((a, b) => (b.diff > a.diff ? b : a));
  if (roundTenth(best.diff) < config.weakHours) {
    return `Losfahren lohnt sich ${mode === 'tomorrow' ? 'morgen' : 'heute'} nicht: Rund ${config.distanceKm} km entfernt ist es nirgends deutlich sonniger.`;
  }
  return `Am sonnigsten: ${best.name} mit ${mode === 'rest' ? 'noch ' : ''}${formatHours(best.hours)} (${formatDiff(best.diff)}).`;
}

/** Zusammenfassung für Umkreis und Richtungsansicht, where z. B. „im Umkreis“ oder „Richtung Süden“. */
export function nearbySummary(hours, places, mode = 'day', where = 'im Umkreis', config = CONFIG) {
  const Where = where[0].toUpperCase() + where.slice(1);
  if (!places.length) return `${Where} wurden keine weiteren Orte gefunden.`;
  if (mode === 'rest' && [hours, ...places.map((p) => p.hours)].every((h) => roundTenth(h) === 0)) {
    return `${Where} scheint heute keine Sonne mehr.`;
  }
  const best = places.reduce((a, b) => (b.diff > a.diff ? b : a));
  if (roundTenth(best.diff) < config.weakHours) return `${Where} ist es nirgends deutlich sonniger.`;
  return `Am sonnigsten ${where}: ${best.name} mit ${mode === 'rest' ? 'noch ' : ''}${formatHours(best.hours)}.`;
}
