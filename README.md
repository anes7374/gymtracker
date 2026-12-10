# GymTracker

Gym-Tracking-Web-App (PWA) fürs iPhone: Workouts schnell loggen und sehen, ob man Fortschritt macht.
Läuft komplett offline, ohne Account und ohne Server. Alle Daten bleiben auf dem Gerät (IndexedDB).

## Funktionen

Die App hat **zwei Bereiche** mit eigener Tab-Leiste; umgeschaltet wird oben links (Hantel / Apfel). Die App startet im zuletzt genutzten Bereich.

### Ernährung

- **Heute**: Kalorien übrig, Protein/KH/Fett gegen das Ziel, Mahlzeiten (Frühstück, Mittag, Abend, Snacks). Tage vor- und zurückblättern.
- **Essen hinzufügen**: Suche in eigenen Lebensmitteln und Rezepten, „Zuletzt“ (mit der zuletzt gegessenen Menge), Favoriten,
  „Wie gestern“ für eine ganze Mahlzeit. Menge in Gramm/ml oder Portionen, mit Vorschau der Nährwerte.
- **Ein Suchfeld für alles**: eigene Lebensmittel & Rezepte, rund 7.100 **Grundnahrungsmittel** (BLS 4.0, offline in der
  App) und **Markenprodukte** (Open Food Facts, Österreich/Deutschland zuerst). Synonyme inkl. österreichischer Begriffe
  (Hendl, Topfen, Paradeiser, Faschiertes …), typische Portionen (1 Ei, 1 Semmel, 1 EL Öl …).
- **Barcode-Scanner** mit der Kamera (zxing-wasm, lokal – funktioniert offline). Unbekannte Produkte oder fehlende
  Werte: direkt von der Verpackung eintragen. Werte aus Open Food Facts werden vor dem Speichern geprüft.
- **Schnell-Eintrag** (nur kcal/Makros), **gespeicherte Mahlzeiten** (z. B. „Mein Frühstück“ mit einem Tipp),
  **Häufig gegessen**, Mahlzeit oder ganzen Tag von einem anderen Tag übernehmen.
- **Rezepte**: Zutaten roh in Gramm, Portionen, optional Gewicht gekocht (dann auch in Gramm loggbar).
- **Rezepte beim Eintragen anpassen**: Das Rezept-Sheet zeigt alle Zutaten mit Gramm, kcal und Protein (Standard =
  Rezeptmenge × Portionen). Mengen ändern, Zutat entfernen, „+ Zutat hinzufügen“ – die Summe rechnet live mit.
  „Nur heute“ (Standard) oder „Rezept dauerhaft anpassen“, dazu „Auf Standard zurücksetzen“. Gespeichert wird EIN
  Eintrag mit den Zutaten als Momentaufnahme; in der Tagesansicht aufklappbar und wieder bearbeitbar. Gilt auch
  für Rezepte aus dem Wochenplan (Stift-Knopf = anpassen und eintragen). Ältere Einträge ohne Momentaufnahme
  werden aus dem Rezept abgeleitet.
- Jeder Eintrag speichert seine Nährwerte als Schnappschuss – spätere Änderungen an Rezepten verändern alte Tage nicht.
- **Gewicht & Bulk**: Wochenschnitt vs. Vorwoche mit Empfehlung (+200 kcal / passt / −150 kcal, einstellbar);
  das neue Kalorienziel lässt sich mit einem Tipp übernehmen (einmal pro Woche).
- **Statistik**: Kalorien und Protein pro Tag gegen das Ziel, Schnitte über 7/30/90 Tage und ein **geschätzter
  Erhaltungsbedarf** aus Essen und Gewichtsverlauf (ab 14 erfassten Tagen in 3 Wochen).
- **Tagesbericht**: Gewicht, Essen, Training und Wochenbilanz als Text zum Kopieren/Teilen, z. B. in den Coach-Chat.
- **Wochenplan importieren** (Lebensmittel → „Wochenplan importieren“ oder ⋯ auf „Heute“): JSON-Datei mit Zielen,
  Lebensmitteln, Rezepten und Plan je Wochentag aus der Dateien-App wählen. Vorschau mit neuen/geänderten Einträgen und
  verständlichen Fehlern; erst „Übernehmen“ schreibt. Ziele nur mit eigenem Haken (Hinweis, falls die Bulk-Regel sie
  zuletzt angepasst hat). Zuordnung über den Namen (Groß-/Kleinschreibung egal), erneuter Import legt nichts doppelt an,
  Werte aus BLS/Open Food Facts werden nie überschrieben, das Protokoll bleibt unberührt. Einmal „Rückgängig“.
  Auf „Heute“ zeigt eine Karte den Plan des Wochentags mit Uhrzeit und Makros – antippen loggt, „Alles übernehmen“
  loggt den Rest. `repo.planImportieren(objekt)` funktioniert auch ohne Oberfläche (später für den Pi).
  Format: siehe `app/js/lib/plan-import.js`.
- **Ziele** (Kalorien mit Korridor, z. B. 3000 ± 150; Protein; Fett; KH = Rest) unter Mehr → Ernährungsziele.
  Im Korridor zeigt „Heute“ ein ✓ – es gibt bewusst keine roten Zahlen.
- **Bulk-Start** (Mehr → Bulk-Regel): danach 2 Wochen Eingewöhnung ohne Kalorien-Empfehlung (Wasser/Glykogen).
  Hinweise, wenn der 7-Tage-Schnitt über der Grenze (95 kg) liegt oder zwei Wochen in Folge zu schnell zugenommen wurde.
- **Tagesnotiz** (Freitext) auf „Heute“ – geht in Tagesbericht und Coach-Daten.
- **Coach-Daten**: Im Tagesbericht kopiert „Daten“ alles als JSON – Essen, Training (Sätze, letztes Mal, Progression,
  Rekorde, Plateaus, Ermüdung), Gewicht/Bulk-Regel, letzte 7 Tage, Notizen. Genau das bekommt später der KI-Coach.

### Training

- **Vorlagen**: unbegrenzt anlegen, bearbeiten, duplizieren, löschen, Reihenfolge ändern. Training aus Vorlage oder leer starten.
- **Training loggen**: Sätze mit kg × Wiederholungen, Abhaken mit einem Tipp. Pro Übung „Letztes Mal: …“ und eine
  „Vorher“-Spalte (antippen = übernehmen). Die grauen Vorschläge in leeren Feldern sind die Werte des **gleichen Satzes vom letzten Mal** (nur bei
  zusätzlichen Sätzen der vorherige Satz); beim Abhaken leerer Felder werden sie übernommen.
  Aufwärm-/Dropsätze über die Satznummer markieren.
  **+/−-Knöpfe** unter dem aktuellen Satz: Wiederholungen in 1er-Schritten, Gewicht im Schritt, der aus dem
  Verlauf der Übung gelernt wird (z. B. 2,5 kg an der Maschine, 2 kg bei Kurzhanteln) – antippen zum Ändern, halten wiederholt.
- **Übungen**: ~90 eingebaute Übungen (Deutsch) plus eigene. Eigene Übungen lassen sich umbenennen und mit anderen
  zusammenführen; der Verlauf jeder Übung lässt sich in eine andere übertragen.
- **Unterstützte Übungen** (Klimmzug-/Dip-Maschine, Band): Hilfe wird als **Minusgewicht** gespeichert (30 kg Hilfe =
  −30 kg). Getippt wird nur die Zahl von der Maschine. Weniger Hilfe zählt als Fortschritt/Rekord. Mit Körpergewicht
  (unter „Mehr“) rechnet die App mit der effektiven Last (Körpergewicht − Hilfe) für 1RM, Volumen und Kraftentwicklung.
- **Pausentimer**: startet nach jedem abgehakten Satz, ±15 s, Dauer einstellbar. Zeitstempelbasiert, läuft also nach
  Bildschirmsperre und App-Wechsel korrekt weiter.
- **Fortschritt**: Diagramme für geschätztes 1RM (Epley), schwersten Satz und Volumen pro Training, persönliche Rekorde,
  PR-Markierung direkt beim Loggen.
- **Fortschritt-Tab** mit Zeitraumwahl (4 W / 3 M / 6 M / 1 J / Alle):
  - **Kraftentwicklung**: Index über alle aktiven Übungen. Jede Übung zählt gleich viel und wird nur mit sich selbst
    verglichen; Push/Pull-Wechsel, neue Übungen und einzelne leichte Tage verfälschen ihn nicht.
  - **Trainings pro Woche** mit Wochenziel-Linie und **Wochen-Serie**.
  - **Sätze pro Muskelgruppe und Woche** mit Richtwert 10–20, als Ø oder **Heatmap** (Muskelgruppe × Woche),
    wahlweise mit Hilfsmuskeln (½ Satz, z. B. Trizeps beim Bankdrücken).
  - **Ermüdungs-/Deload-Hinweis**, wenn mehrere Übungen gleichzeitig schwächer werden (auch auf der Startseite).
- **Übungsdetail**: **Wiederholungs-Rekorde** (bestes Gewicht für 1–15 Wdh. plus Schätzung aus dem 1RM) und
  **Trendlinie mit Prognose** („Trend +1 kg/Woche · 125 kg ca. am …“, nur bei klarem Aufwärtstrend).
- **Analyse**: Kennzahl × Übung × Zeitraum; zwei Übungen in % seit Start vergleichen, zwei Zeiträume als Tabelle
  gegenüberstellen, Rohdaten als Tabelle.
- **Monatsbericht** (aus Fortschritt oder Kalender): Kennzahlen vs. Vormonat, Trainingstage, Fortschritt je Übung,
  Sätze pro Muskelgruppe – als Bild zum Teilen, z. B. für den Coach.
  - **Übungen im Trend** (▲ besser / → gleich / ▼ schwächer) mit Mini-Verlauf.
  - Kennzahlen im Vergleich zum vorherigen Zeitraum und neueste Rekorde.
- **Verlauf** als **Kalender** (Trainingstage, Rekordtage, Trainings pro Woche, Wischen zum Monatswechsel) oder Liste.
  Trainings für vergangene Tage **nachtragen**. Details, bearbeiten, löschen, erneut trainieren, als Vorlage speichern.
- **Wochenziel** (Einstellungen) für Serie, Kalender und Startseite.
- **Im Training**: Progressions-Vorschlag (Wdh.-Ziel je Übung, z. B. 8–12: alle Sätze oben -> nächstes Mal mehr Gewicht),
  Pausenzeit je Übung, ▲/▼-Vergleich mit dem gleichen Satz vom letzten Mal, Supersätze (abwechselnd, Pause nach der
  Runde), RPE je Satz, fertige Übungen klappen ein, Bildschirm bleibt an, Satz/Übung löschen mit „Rückgängig“.
  **Daumenleiste** unten: aktuelle Übung, Satz und Werte plus großer ✓ – abhaken, ohne zu scrollen.
  **Feste Notiz je Übung** (z. B. „Sitz Stufe 4“) erscheint bei jedem Training über der Übung.
  **Reihenfolge per Ziehen** ändern (im Training und im Vorlagen-Editor).
- **Nach dem Training**: Zusammenfassung mit Vergleich zum letzten gleichen Training und Bild zum Teilen.
  Vorlagen werden nur ergänzt (neue Übungen, mehr Sätze), nie verkleinert.
- **Startseite**: „Als Nächstes“ aus der Rotation, Plateau-Hinweise, Hinweis wenn die App in Safari statt vom
  Home-Bildschirm läuft.
- **Körper**: Körpergewicht & Maße mit Verlauf; bei unterstützten Übungen zählt das Gewicht zum Trainingszeitpunkt.
- **Jahresrückblick**, Kalender in Farben je Trainingsart, Helfer zum Zuordnen von Muskelgruppen.
- **Split teilen**: Trainingstage mit Übungen (optional Satzanzahl, Trainingsfrequenz) als Text für den Coach –
  ohne Gewichte. Quelle: Vorlagen oder die letzten Trainings; aus dem Verlauf auch als Vorlagen übernehmbar.
- **Backup**: Export als JSON über das iOS-Teilen-Menü (z. B. in iCloud Drive), Import mit „Zusammenführen“ oder „Ersetzen“.
- **Import aus Strong**: CSV-Export von Strong einlesen. Spalten werden über Namen erkannt, Vorschau vor dem Import,
  Duplikate werden übersprungen (erneuter Import ist gefahrlos).

### Datenquellen & Lizenzen

- Grundnahrungsmittel: Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0 – Deutsche
  Nährstoffdatenbank. Karlsruhe. DOI: 10.25826/Data20251217-134202-0 – Lizenz CC BY 4.0. Umgewandelt in
  `app/data/bls.json` (nur Energie, Protein, Kohlenhydrate, Fett, Ballaststoffe, Zucker je 100 g).
  Vitamine, Mineralstoffe, Ballaststoffe und Salz für die Seite „Nährstoffe“ in `app/data/bls-micro.json`
  (mit `tools/bls-micro.py` aus der BLS-Excel-Datei erzeugt). Bedarf: D-A-CH-Referenzwerte.
- Markenprodukte: Open Food Facts (openfoodfacts.org), Open Database License (ODbL).
- Barcode-Erkennung: zxing-wasm 3.1.6 (MIT-Lizenz, `app/vendor/zxing/`).

## Raspberry Pi (optional)

Ein kleiner Dienst auf einem Raspberry Pi (`server/`, ohne Abhängigkeiten, systemd) nimmt Gewichte vom iOS-Kurzbefehl
(Apple Health) an und hebt Backups auf. Erreichbar über Tailscale Funnel per HTTPS, geschützt mit einem Schlüssel.

- `POST /weight` – Kurzbefehl schickt Messungen (Text „Datum;kg“ je Zeile oder JSON)
- `GET /weights?since=` – App holt neue Messungen (beim Start und beim Zurückkehren in die App)
- `POST /backup`, `GET /backup/latest` – automatisches Backup (höchstens alle 12 h, nur bei Änderungen; 30 werden aufgehoben)
- Zweiter Ort: `scripts/pull-backup.ps1` holt die neueste Sicherung per SSH auf den PC (`%USERPROFILE%\GymTracker-Backups`, nicht in OneDrive, 60 werden aufgehoben). Einrichten mit `-Install` (Aufgabenplanung: täglich 21:00 + bei Anmeldung, nur im Heimnetz).
- In der App: Mehr → Raspberry Pi (Adresse + Schlüssel; der Schlüssel liegt nur auf dem Gerät, nicht im Backup)
- `POST /garmin`, `GET /garmin?since=` – Garmin-Tageswerte (Schlaf, Schlafscore, HRV, Ruhepuls, Body Battery, Stress, Schritte)

**Garmin** (`server/garmin/`): Ein Python-Skript (inoffizielle Bibliothek `python-garminconnect`, eigene venv unter
`/opt/gymgarmin`, Systembenutzer `gymgarmin`) holt per systemd-Timer stündlich (6–23 Uhr) die
letzten 3 Tage und gibt sie an den Dienst weiter; die Umwandlung macht `server/lib/garmin.mjs` (mit Tests). Einmalige
Anmeldung im Terminal (Passwort wird nicht gespeichert, nur Tokens unter `/var/lib/gymgarmin/tokens`):

```
ssh -t anes@<pi> "cd /tmp && sudo -u gymgarmin /opt/gymgarmin/venv/bin/python /opt/gymgarmin/garmin_login.py"
```

Läuft die Anmeldung ab, zeigt die App auf der Trainings-Startseite einen Hinweis. In der App erscheint die Karte
„Erholung“ (Training → Start); Tagesbericht und Coach-Daten (`schlaf`, `letzte_7_tage`) enthalten die Werte.

**KI-Coach** (`server/lib/coach.mjs`, `server/coach/`): Die App schickt ihre Tagesdaten (`coachPayload`, wie „Daten“ im
Tagesbericht) bei jeder Änderung und beim Verlassen an `POST /coach/payload`. Ein systemd-Timer (`gymcoach.timer`,
22:30 und 23:30) ruft `POST /coach/run` auf: der Pi fragt Claude (`claude-sonnet-5-5`, Effort `low`, serverseitige
Ausweichmodelle bei Ablehnung) mit dem Coach-Prompt und meldet die Antwort per **Web-Push** an die App (optional zusätzlich per Telegram-Bot).
Sonntags kommt der Wochenrückblick. In der App: Karte „Coach“ auf Ernährung → Heute, „Coach fragen“ im Tag-Menü und im Tagesbericht.

- `POST /coach/payload`, `POST /coach/run` (`{day?, force?, auto?, notify?}`), `GET /coach/latest`
- `GET /push/key`, `POST /push/subscribe|unsubscribe|test` – Web-Push ohne Abhängigkeiten (`server/lib/webpush.mjs`,
  RFC 8291/8292, getestet gegen das RFC-Beispiel). iPhone: nur in der Home-Bildschirm-App; einschalten unter
  Mehr → Raspberry Pi → Benachrichtigungen.
- Der Prompt liegt **nur auf dem Pi** (`/etc/gymtracker/coach-prompt.txt`, root 600, per systemd-Credential gelesen) –
  er enthält persönliche Angaben und gehört nicht ins öffentliche Repo.
- Einrichtung (API-Schlüssel verdeckt, Telegram optional – Chat-ID wird automatisch gefunden):
  `ssh -t anes@<pi> "sudo bash /opt/gymtracker/coach/setup-coach.sh"`
- Braucht das Anthropic-SDK: `cd server && npm install` (Version fest in `server/package.json`); `node_modules`
  wird beim Aufspielen mitkopiert.

## Technik – und warum so

**Vanilla JavaScript mit ES-Modulen, ohne Build-Schritt.** Safari auf iOS kann ES-Module nativ. Ohne Bundler gibt es
keine `node_modules`, keine Build-Konfiguration und keinen `base`-Pfad, der für GitHub Pages stimmen muss. Alle Pfade
sind relativ (`./`). Diagramme sind ein kleines eigenes SVG-Modul, es gibt also keine Fremdbibliothek und kein CDN.

```
app/                    ← das ist die App (wird 1:1 veröffentlicht)
  index.html, manifest.webmanifest, sw.js, css/, icons/
  js/main.js            Start, Routen
  js/router.js          Hash-Router + App-Hülle
  js/db.js, repo.js     IndexedDB + Datenzugriff
  js/active.js          laufendes Training (übersteht App-Neustart)
  js/timer.js           Pausentimer
  js/pwa.js             Service Worker, Update-Hinweis, persist()
  js/lib/               reine Logik (getestet): calc, stats, analysis, bulk, nutrition, daily-report, coach-data, recipe-entry, plan-import, food-search, split, templates, body, summary, strong-csv, backup, format, exercises-data
  js/ui/                DOM-Helfer, Icons, Sheets, Übungsauswahl, Diagramm, Ziehen & Sortieren, Teilen-Bilder, Hinweiskarten
  js/views/             Bildschirme
tests/                  Tests (node --test)
tools/                  build.mjs (Deploy), serve.mjs (lokal), make-icons.mjs
.github/workflows/      Deploy auf GitHub Pages
```

### Datenmodell (IndexedDB `gymtracker`)

| Store | Inhalt |
|---|---|
| `exercises` | `{id, name, category, bodyweight, custom}` – eingebaute Übungen haben feste IDs `b-…` |
| `templates` | `{id, name, order, exercises:[{exerciseId, sets}]}` |
| `workouts` | `{id, name, templateId, startedAt, endedAt, notes, exercises:[{exerciseId, notes, sets:[{weight, reps, type?}]}]}` |
| `meta` | Einstellungen, laufendes Training, Pausentimer (`endsAt`), Datum des letzten Backups |
| `measurements` | Körpergewicht & Maße `{id, date, bodyweight?, bodyfat?, waist?, …}` |
| `foods` | Lebensmittel, Nährwerte je 100 g/ml `{id, name, brand?, kcal, protein, carbs, fat, unit, portion?, barcode?, source, fav?}` |
| `recipes` | `{id, name, portions, cookedGrams?, items:[{foodId, grams}], fav?}` |
| `daynotes` | Tagesnotiz `{day, text, updatedAt}` |
| `meals` | gespeicherte Mahlzeiten `{id, name, entries:[…]}` |
| `meta` → `coachReplies`, `coachStatus` | letzte Coach-Antworten (14 Tage) und Status vom Pi |
| `garmin` | Garmin-Tageswerte vom Pi `{day, sleep?, hrv?, restingHr?, steps?, bodyBattery?, stress?, updatedAt}` |
| `foodlog` | Ernährungstagebuch `{id, day, at, meal, name, ref:{type, id}, amount, unit, kcal, protein, carbs, fat, ingredients?}` |

1RM, PRs und Volumen werden nicht gespeichert, sondern immer aus den Sätzen berechnet. Teure Auswertungen (Rekorde,
Kraftindex, Ermüdung) werden im Speicher zwischengespeichert, bis sich die Trainings ändern – so bleibt die App auch
mit vielen Jahren an Daten schnell.

### Updates

`app/sw.js` enthält `VERSION = '__BUILD__'`. Beim Deploy ersetzt `tools/build.mjs` das durch Datum + Commit.
Dadurch ist jede veröffentlichte `sw.js` neu. Die App prüft beim Öffnen auf Updates und zeigt „Update verfügbar → Neu laden“.

## Am PC ausprobieren und testen

Voraussetzung: [Node.js](https://nodejs.org) (Version 20 oder neuer).

```bash
npm test        # alle Tests
npm start       # App auf http://localhost:5173
```

Neue Datei in `app/` angelegt? Dann muss sie in `ASSETS` in `app/sw.js` eingetragen werden (ein Test prüft das).

## Veröffentlichen (GitHub Pages)

Jeder Push auf `main` testet, baut und veröffentlicht automatisch (`.github/workflows/deploy.yml`).
Einmalig in GitHub: **Settings → Pages → Source: „GitHub Actions“**.

## Bekannte Grenzen (iOS)

- Der Ton am Pausenende kommt nur, wenn die App offen ist und das iPhone nicht auf lautlos steht. Web-Apps können
  ohne Server keine geplanten Benachrichtigungen senden. Der Timer selbst stimmt aber immer.
- Die Homescreen-App hat einen eigenen Speicher, getrennt von Safari. Daten also in der installierten App eingeben
  und importieren, nicht im Safari-Tab.
