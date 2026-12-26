// Erzeugt data/places.json (ab 5.000 Einwohnern) und data/places-small.json (2.000 bis 4.999) aus GeoNames-Daten (npm-Paket all-the-cities, Quelle geonames.org, CC BY 4.0).
// Aufruf: npm install --no-save all-the-cities && node tools/build-places.cjs
const fs = require('fs');
const path = require('path');
const cities = require('all-the-cities');

const GERMAN_NAMES = {
  'AT:Vienna': 'Wien', 'DE:Munich': 'München', 'DE:Frankfurt am Main': 'Frankfurt',
  'DE:Ludwigshafen am Rhein': 'Ludwigshafen', 'AT:Klagenfurt am Wörthersee': 'Klagenfurt',
  'BE:Brussels': 'Brüssel', 'BE:Brugge': 'Brügge', 'BE:Liège': 'Lüttich', 'BE:Leuven': 'Löwen',
  'CH:Genève': 'Genf', 'CZ:Prague': 'Prag', 'DK:Copenhagen': 'Kopenhagen', 'DK:Århus': 'Aarhus',
  'FR:Strasbourg': 'Straßburg', 'FR:Nice': 'Nizza', 'FR:Mulhouse': 'Mülhausen',
  'IT:Turin': 'Turin', 'IT:Rome': 'Rom', 'IT:Naples': 'Neapel', 'IT:Milan': 'Mailand',
  'IT:Florence': 'Florenz', 'IT:Genoa': 'Genua', 'IT:Padova': 'Padua', 'IT:Bolzano': 'Bozen',
  'IT:Venice': 'Venedig', 'IT:Trieste': 'Triest', 'NL:The Hague': 'Den Haag',
  'PL:Warsaw': 'Warschau', 'PL:Szczecin': 'Stettin', 'PL:Gdańsk': 'Danzig', 'PL:Wrocław': 'Breslau',
  'PL:Poznań': 'Posen', 'PL:Kraków': 'Krakau', 'PT:Lisbon': 'Lissabon', 'GR:Athens': 'Athen',
  'CZ:Pilsen': 'Pilsen', 'LU:Luxembourg': 'Luxemburg', 'NL:Nijmegen': 'Nimwegen',
};
// Stadtteile und aufgegebene Orte sind keine Fahrziele.
const EXCLUDED = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH']);
const WARSAW_DISTRICTS = new Set(['Wola', 'Targówek', 'Śródmieście', 'Ochota', 'Mokotów', 'Bielany',
  'Bemowo', 'Ursynów', 'Praga Północ', 'Praga Południe']);

const rows = cities
  .filter((c) => {
    const [lon, lat] = c.loc.coordinates;
    return lat > 34 && lat < 72 && lon > -25 && lon < 45
      && c.population >= 2000 && !EXCLUDED.has(c.featureCode)
      && !(c.country === 'PL' && WARSAW_DISTRICTS.has(c.name));
  })
  .sort((a, b) => b.population - a.population)
  .map((c) => {
    const [lon, lat] = c.loc.coordinates;
    return [GERMAN_NAMES[`${c.country}:${c.name}`] || c.name.replace(/ \(.*\)$/, ''), +lat.toFixed(3), +lon.toFixed(3), c.population];
  });

function write(file, list) {
  fs.writeFileSync(path.join(__dirname, '../data', file), `[\n${list.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
  console.log(`${file}: ${list.length} Orte`);
}
write('places.json', rows.filter((r) => r[3] >= 5000));
write('places-small.json', rows.filter((r) => r[3] < 5000));
