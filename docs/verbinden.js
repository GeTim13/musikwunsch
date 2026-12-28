"use strict";
// Schließt die Spotify-Anmeldung des DJs ab. Die Einmal-Kennung (state) hat das DJ-Programm vorher angefordert.
(async () => {
  const q = new URLSearchParams(location.search), say = (t) => { document.getElementById("stand").textContent = t; };
  history.replaceState(null, "", "verbinden.html");
  if (!q.get("code")) return say("Du hast die Verbindung abgebrochen. Klick im DJ-Programm nochmal auf „Spotify-Playlist verbinden“.");
  try {
    const r = await window.MW.playlist("finish", { code: q.get("code"), state: q.get("state") });
    say(r.ok ? "Verbunden! Du kannst dieses Fenster schließen." : "Der Link ist abgelaufen. Klick im DJ-Programm nochmal auf „Spotify-Playlist verbinden“.");
  } catch {
    say("Das hat nicht geklappt. Klick im DJ-Programm nochmal auf „Spotify-Playlist verbinden“.");
  }
})();
