import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONFIG, arrowColor, bearing, distanceKm, formatDiff, nearbySummary, pickInDirection, pickNearby, pickPlaces, summary, sunHours } from '../logic.js';

const rows = JSON.parse(readFileSync(new URL('../data/places.json', import.meta.url)));
const berlin = { lat: 52.52, lon: 13.405 };
const hamburg = { lat: 53.551, lon: 9.994 };

test('Entfernung und Kurs Berlin–Hamburg', () => {
  assert.ok(Math.abs(distanceKm(berlin, hamburg) - 255) < 3);
  assert.ok(Math.abs(bearing(berlin, hamburg) - 298) < 2);
  assert.ok(Math.abs(bearing(berlin, { lat: 53, lon: 13.405 })) < 0.01);
});

test('acht Orte rund um Kassel, alle im Ring', () => {
  const places = pickPlaces({ lat: 51.316, lon: 9.497 }, rows);
  assert.equal(places.length, 8);
  for (const p of places) assert.ok(p.km >= 80 && p.km <= 120, p.name);
});

test('größter Ort gewinnt, Richtung ohne Ort entfällt, Norden geht über 0 Grad', () => {
  const o = { lat: 50, lon: 10 };
  const places = pickPlaces(o, [
    ['ZuNah', 50.2, 10, 99], ['Groß', 50.9, 10.05, 20], ['Klein', 50.9, 9.95, 10],
  ]);
  assert.deepEqual(places.map((p) => p.name), ['Groß']);
});

test('Orte halten Abstand zueinander', () => {
  for (const o of [{ lat: 48.137, lon: 11.575 }, { lat: 50.776, lon: 6.084 }, { lat: 50.088, lon: 14.42 }]) {
    const angles = pickPlaces(o, rows).map((p) => p.bearing).sort((a, b) => a - b);
    angles.forEach((a, i) => assert.ok(((angles[(i + 1) % angles.length] - a + 360) % 360) >= 18));
  }
});

test('Farben: grau, blass, kräftig, gekappt', () => {
  assert.equal(arrowColor(0.3), arrowColor(-0.3));
  assert.equal(arrowColor(0.5), 'rgb(255, 236, 158)');
  assert.equal(arrowColor(2), 'rgb(255, 179, 0)');
  assert.equal(arrowColor(7), arrowColor(2));
  assert.equal(arrowColor(-0.5), 'rgb(190, 216, 248)');
  assert.equal(arrowColor(-3), 'rgb(17, 88, 204)');
});

test('Texte', () => {
  assert.equal(formatDiff(1.52), '+1,5\u00a0h');
  assert.equal(formatDiff(-0.04), '±0\u00a0h');
  assert.equal(formatDiff(-2), '−2,0\u00a0h');
  const a = { name: 'A', diff: 0.2, hours: 1 };
  assert.match(summary(0.8, [a]), /lohnt sich heute nicht/);
  assert.match(summary(1, [a, { name: 'B', diff: 2, hours: 3 }]), /B mit 3,0\sh \(\+2,0\sh\)/);
  assert.match(summary(1, [a, { name: 'B', diff: 2, hours: 3 }], 'rest'), /B mit noch 3,0\sh/);
  assert.match(summary(0, [{ name: 'A', diff: 0, hours: 0 }], 'rest'), /keine Sonne mehr/);
  assert.match(summary(0, [{ name: 'A', diff: 0, hours: 0 }], 'day'), /lohnt sich heute nicht/);
});

test('Text für morgen', () => {
  assert.match(summary(0, [{ name: 'A', diff: 0, hours: 0 }], 'tomorrow'), /lohnt sich morgen nicht/);
});

test('Entfernung ist einstellbar, der Ring wächst mit', () => {
  for (const distanceKm of [20, 50, 100, 250, 500]) {
    const places = pickPlaces({ lat: 51.316, lon: 9.497 }, rows, { ...CONFIG, distanceKm });
    // 500 km nordwestlich von Kassel liegt nur Nordsee.
    assert.equal(places.length, distanceKm === 500 ? 7 : 8, `${distanceKm} km`);
    for (const p of places) assert.ok(Math.abs(p.km - distanceKm) <= Math.max(8, distanceKm * 0.2), p.name);
  }
});

test('Verbleibende Stunden: vorangegangene Stunde, angebrochene anteilig, Ortszeit', () => {
  // Sonne von 12 bis 15 Uhr Ortszeit (UTC+1), Folgetag wird ignoriert
  const time = Array.from({ length: 72 }, (_, i) => `2026-12-${26 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`);
  const data = {
    utc_offset_seconds: 3600,
    daily: { time: ['2026-12-26', '2026-12-27', '2026-12-28'], sunshine_duration: [3 * 3600, 3600, 7200] },
    hourly: { time, sunshine_duration: time.map((_, i) => ([13, 14, 15, 37].includes(i) ? 3600 : 0)) },
  };
  const rest = (utc) => sunHours(data, Date.parse(`2026-12-26T${utc}:00Z`)).rest;
  assert.equal(sunHours(data, 0).day, 3);
  assert.equal(sunHours(data, 0).tomorrow, 1);
  assert.equal(rest('08:00'), 3);
  assert.equal(rest('11:30'), 2.5);
  assert.equal(rest('13:45'), 0.25);
  assert.equal(rest('14:00'), 0);
  // Am Folgetag zählen aus derselben Vorhersage die Werte des neuen Tages, danach reicht sie nicht mehr.
  const next = sunHours(data, Date.parse('2026-12-26T23:30:00Z'));
  assert.deepEqual(next, { day: 1, rest: 1, tomorrow: 2 });
  assert.equal(sunHours(data, Date.parse('2026-12-27T23:30:00Z')), null);
  assert.equal(sunHours({}), null);
});

test('Zoom-Modus: größte Orte im Umkreis, begrenzt, ohne Platz entfällt der Ort', () => {
  const kassel = { lat: 51.316, lon: 9.497 };
  const all = pickNearby(kassel, rows, () => true);
  assert.ok(all.length > 5 && all.length <= CONFIG.nearbyMax);
  for (const p of all) assert.ok(p.km <= 20, p.name);
  assert.equal(all[0].name, 'Kassel');
  assert.ok(!pickNearby(kassel, rows, (p) => p.name !== 'Kassel').some((p) => p.name === 'Kassel'));
  assert.match(nearbySummary(1, [{ name: 'B', diff: 1, hours: 2 }]), /B mit 2,0\sh/);
  assert.match(nearbySummary(1, [{ name: 'B', diff: 0.1, hours: 1.1 }]), /nirgends deutlich/);
  assert.match(nearbySummary(0, [{ name: 'B', diff: 0, hours: 0 }], 'rest'), /keine Sonne mehr/);
});

test('Richtungsansicht: nur gewählte Richtung und Nachbarn, höchstens acht Orte', () => {
  const kassel = { lat: 51.316, lon: 9.497 };
  for (const deg of [0, 45, 90, 135, 180, 225, 270, 315]) {
    const places = pickInDirection(kassel, rows, deg, () => true);
    assert.equal(places.length, CONFIG.focusMax);
    for (const p of places) {
      assert.ok(Math.abs(((p.bearing - deg + 540) % 360) - 180) <= 67.5, `${deg}: ${p.name}`);
      assert.ok(p.km >= 60 && p.km <= 160, p.name);
    }
  }
  assert.match(nearbySummary(1, [{ name: 'B', diff: 0, hours: 1 }], 'day', 'Richtung Süden'), /^Richtung Süden ist es nirgends/);
});
