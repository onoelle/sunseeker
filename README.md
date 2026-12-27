# Sunseeker

Zeigt auf einer Karte die Sonnenstunden für heute oder morgen am eigenen Standort und, wie viel mehr oder weniger Sonne es in acht Richtungen in einstellbarer Entfernung gibt.

- Gelber Pfeil: mehr Sonne. Blauer Pfeil: weniger. Blass ab 0,5 h, kräftig ab 2 h Unterschied, darunter grau.
- Umschaltbar: Sonnenstunden für den ganzen heutigen Tag, nur die ab jetzt verbleibenden oder die von morgen (die angebrochene Stunde zählt anteilig, Fahrzeit wird nicht abgezogen).
- Die Entfernung ist von 20 bis 500 km einstellbar, voreingestellt sind 100 km. Beide Einstellungen merkt sich der Browser, nur „Morgen“ gilt bis zum Neuladen.
- Richtungsansicht: Die acht Knöpfe um den Standort zeigen nur noch Orte in dieser Himmelsrichtung und den beiden benachbarten, bis zu 8 Stück in etwa 60 bis 160 % der eingestellten Entfernung. Der Standort rückt dabei an den Rand.
- Zoom-Modus: Doppelklick oder Doppeltippen auf einen Ort oder die Karte zeigt die Sonnenstunden der Orte im Umkreis von 20 km (ab 2.000 Einwohnern, höchstens 16). Zurück geht es über die Schaltfläche oder Esc.
- Je Himmelsrichtung wird der größte Ort in etwa dieser Entfernung (Luftlinie, ±20 %, mindestens ±8 km) gewählt (Europa, ab 5.000 Einwohnern), mit etwas Abstand zu den Nachbarrichtungen. Gibt es keinen, entfällt der Pfeil.

## Starten

Statische Seite ohne Build-Schritt: `npm start`, dann http://localhost:8000 öffnen. Direkt als Datei geöffnet funktioniert sie nicht. Auf dem Handy braucht die Standortabfrage HTTPS, zum Beispiel über GitHub Pages.

Tests: `npm test`. Voreingestellte Entfernung, Anzahl der Richtungen und Farbschwellen stehen in `CONFIG` in `logic.js`.

Jeder Push auf `main` geht über GitHub Pages live. **Vor jedem Commit `npm run build` ausführen**, sonst bleiben installierte Apps auf der alten Version. Der Befehl trägt die Prüfsummen aller App-Dateien in `sw.js` ein. `npm test` schlägt fehl, wenn das vergessen wurde.

## Ohne Internet

Die App lässt sich installieren und startet auch offline. `sw.js` speichert alle App-Dateien und tauscht sie nur gemeinsam aus. Eine neue Version wird beim nächsten Start aktiv oder über die Schaltfläche „Neue Version verfügbar“. Die zuletzt geladene Übersicht liegt im `localStorage` und wird offline mit ihrem Zeitpunkt gezeigt, auch noch am Folgetag.

Kartenkacheln speichert die App bewusst nicht selbst, weil die [Nutzungsregeln von OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/) Offline-Karten ausschließen. Offline erscheint nur, was der normale Browser-Cache noch hat.

## Quellen

Wetter und Ortssuche: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0, kostenlos für nicht kommerzielle Nutzung). Karte: © [OpenStreetMap](https://www.openstreetmap.org/copyright)-Mitwirkende. Orte: [GeoNames](https://www.geonames.org/) (CC BY 4.0), erzeugt mit `tools/build-places.cjs`. Kartenbibliothek: [Leaflet](https://leafletjs.com/).
