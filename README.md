# Musikwunsch · Kastenkeller

Gäste scannen den QR-Code, suchen ein Lied und schicken es ab. Der DJ sieht die Wünsche am Laptop.

- Gäste: https://getim13.github.io/musikwunsch/
- DJ im Browser: https://getim13.github.io/musikwunsch/dj.html
- Windows-Programm und Aushang: unter „Releases“

## Aufbau

| Ordner | Inhalt |
|---|---|
| `docs/` | Gäste-Seite und DJ-Ansicht (GitHub Pages) |
| `supabase/` | Datenbank mit allen Regeln, Spotify-Suche und -Playlist |
| `desktop/` | Windows-Programm, zeigt `docs/dj.html` |
| `tests/` | Abnahmetests |

## Einrichten

1. Supabase-Projekt anlegen (Region Frankfurt), `supabase/migrations/*.sql` im SQL-Editor ausführen.
2. Edge Functions `suche` und `playlist` aus `supabase/functions/` anlegen, „Verify JWT“ aus. In der Spotify-App muss die Redirect-URI `https://getim13.github.io/musikwunsch/` stehen.
3. Unter Edge Functions → Secrets: `SPOTIFY_CLIENT_ID` und `SPOTIFY_CLIENT_SECRET` (developer.spotify.com, Konto mit Premium). Lehnt Spotify die Suche ohne Nutzer-Anmeldung ab, zusätzlich `SPOTIFY_REFRESH_TOKEN`.
4. Projekt-URL und Publishable Key in `docs/config.js` eintragen. Beides ist öffentlich.
5. PIN im SQL-Editor setzen: `select mw_set_pin('DEINE-PIN');` (6 bis 12 Ziffern, eigene wählen, nicht ins Repo schreiben)
6. GitHub Pages: Branch `main`, Ordner `/docs`.
7. Installer bauen: Version in `desktop/package.json` und `desktop/installer.nsi` setzen, dann Actions → „Windows-Installer“ → Run workflow.

## Vor der Party

- Testwünsche löschen: im Probelauf der Knopf „Reset“ in der DJ-Ansicht (oder `select mw_reset();`)
- Der Laptop braucht Internet, auch wenn er am Soundcraft-Pult hängt.

## Regeln, die man kennen sollte

- Das Limit hängt am Browser des Handys. Wer Browserdaten löscht oder im privaten Fenster surft, bekommt neue Wünsche.
- Wird ein mit „Nein“ markiertes Lied nochmal gewünscht, steigt dort nur der Zähler.
- Gäste sehen auf ihrer Seite den Stand ihrer eigenen Wünsche. Änderungen erscheinen dort 10 Sekunden nach dem Klick des DJs.
- „Export“ speichert alle gespielten Lieder des Abends als Excel-Datei, mit der Anzahl der Wünsche. Das zweite Blatt enthält die Statistik. Vor dem nächsten Reset exportieren.
- „Party starten“ leert den Probelauf und beginnt die Statistik (ohne Namen und Grüße). Danach gibt es keinen Reset mehr, bis die Party in der Statistik mit der PIN beendet wird.
- Nach 10 falschen PINs sind neue Anmeldungen 10 Minuten gesperrt. Wer angemeldet ist, bleibt drin.

## Serato und Playlist

- Das Windows-Programm liest alle 3 Sekunden den Verlauf von Serato (`%LOCALAPPDATA%\Serato\Library\master.sqlite`), nur lesend. Im Browser gibt es das nicht.
- Gespielt heißt: läuft seit 30 Sekunden. Kürzere Dateien (Ansagen) zählen nicht. Beim Start holt das Programm die letzten 12 Stunden nach.
- Gleicher Titel und Interpret: wird abgehakt, auch als Radio Edit oder Extended. Remix, Cover, live: Rückfrage beim DJ.
- BPM, Dauer und „Passt dazu“ kommen aus der Serato-Bibliothek auf dem Laptop (`desktop/library.js`). „Passt dazu“ heißt: höchstens 6 Prozent Tempounterschied und verwandte Tonart, zuerst aus den offenen Wünschen, sonst aus den eigenen Party-Playlists. Farbige BPM: passt zum laufenden Lied.
- „Kommt noch“ legt das Lied in die Playlist „Kastenkeller Wünsche“, alles andere nimmt es wieder heraus. Selbst hinzugefügte Lieder bleiben. Die Reihenfolge ist dieselbe wie im Programm unter „Kommt noch“. Die Spotify-Freigabe gilt 180 Tage.

## Tests

`cd tests && npm i && ./start.sh`, danach `PORT=8130 DB=postgres://postgres@127.0.0.1:5544/postgres node server.mjs` und `python3 browser.py <Ordner für Bilder>` sowie `python3 serato.py <Ordner für Bilder>`.
