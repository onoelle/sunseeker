# Sonnenradar

Zeigt auf einer Karte die Sonnenstunden für heute am eigenen Standort und, wie viel mehr oder weniger Sonne es in acht Richtungen in rund 100 km Entfernung gibt.

- Gelber Pfeil: mehr Sonne. Blauer Pfeil: weniger. Blass ab 0,5 h, kräftig ab 2 h Unterschied, darunter grau.
- Gezählt wird der ganze Tag, also auch schon vergangene Stunden.
- Je Himmelsrichtung wird der größte Ort in 80 bis 120 km Luftlinie gewählt (Europa, ab 5.000 Einwohnern), mit etwas Abstand zu den Nachbarrichtungen. Gibt es keinen, entfällt der Pfeil.

## Starten

Statische Seite ohne Build-Schritt: `npm start`, dann http://localhost:8000 öffnen. Direkt als Datei geöffnet funktioniert sie nicht. Auf dem Handy braucht die Standortabfrage HTTPS, zum Beispiel über GitHub Pages.

Tests: `npm test`. Entfernung, Anzahl der Richtungen und Farbschwellen stehen in `CONFIG` in `logic.js`.

## Quellen

Wetter und Ortssuche: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0, kostenlos für nicht kommerzielle Nutzung). Karte: © [OpenStreetMap](https://www.openstreetmap.org/copyright)-Mitwirkende. Orte: [GeoNames](https://www.geonames.org/) (CC BY 4.0), erzeugt mit `tools/build-places.cjs`. Kartenbibliothek: [Leaflet](https://leafletjs.com/).

## Ideen für später

- Optional nur die verbleibenden Sonnenstunden zählen
- Entfernung in der App einstellbar machen
