# Musikwunsch · Kastenkeller

Gäste scannen den QR-Code, suchen ein Lied und schicken es ab. Der DJ sieht die Wünsche am Laptop.

- Gäste: https://getim13.github.io/musikwunsch/
- DJ im Browser: https://getim13.github.io/musikwunsch/dj.html
- Windows-Programm und Aushang: unter „Releases“

## Aufbau

| Ordner | Inhalt |
|---|---|
| `docs/` | Gäste-Seite und DJ-Ansicht (GitHub Pages) |
| `supabase/` | Datenbank mit allen Regeln, Spotify-Suche |
| `desktop/` | Windows-Programm, zeigt `docs/dj.html` |
| `tests/` | Abnahmetests |

## Einrichten

1. Supabase-Projekt anlegen (Region Frankfurt), `supabase/migrations/*.sql` im SQL-Editor ausführen.
2. Edge Function `suche` aus `supabase/functions/suche` anlegen, „Verify JWT“ aus.
3. Unter Edge Functions → Secrets: `SPOTIFY_CLIENT_ID` und `SPOTIFY_CLIENT_SECRET` (developer.spotify.com, Konto mit Premium). Lehnt Spotify die Suche ohne Nutzer-Anmeldung ab, zusätzlich `SPOTIFY_REFRESH_TOKEN`.
4. Projekt-URL und Publishable Key in `docs/config.js` eintragen. Beides ist öffentlich.
5. PIN im SQL-Editor setzen: `select mw_set_pin('DEINE-PIN');` (6 bis 12 Ziffern, eigene wählen, nicht ins Repo schreiben)
6. GitHub Pages: Branch `main`, Ordner `/docs`.
7. Installer bauen: Version in `desktop/package.json` und `desktop/installer.nsi` setzen, dann Actions → „Windows-Installer“ → Run workflow.

## Vor der Party

- Testwünsche löschen: `select mw_reset();`
- Der Laptop braucht Internet, auch wenn er am Soundcraft-Pult hängt.

## Regeln, die man kennen sollte

- Das Limit hängt am Browser des Handys. Wer Browserdaten löscht oder im privaten Fenster surft, bekommt neue Wünsche.
- Wird ein mit „Nein“ markiertes Lied nochmal gewünscht, steigt dort nur der Zähler.
- Gäste sehen auf ihrer Seite den Stand ihrer eigenen Wünsche. Änderungen erscheinen dort 10 Sekunden nach dem Klick des DJs.
- „Export“ speichert alle als „Gespielt“ markierten Lieder als Excel-Datei. Vor `mw_reset()` exportieren.
- Nach 10 falschen PINs sind neue Anmeldungen 10 Minuten gesperrt. Wer angemeldet ist, bleibt drin.

## Tests

`cd tests && npm i && ./start.sh`, danach `PORT=8130 DB=postgres://postgres@127.0.0.1:5544/postgres node server.mjs` und `python3 browser.py <Ordner für Bilder>`.
