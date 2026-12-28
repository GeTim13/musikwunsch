"use strict";
(() => {
  // Rückkehr von der Spotify-Anmeldung des DJs: gehört nicht auf die Gäste-Seite
  if (new URLSearchParams(location.search).get("state")?.startsWith("dj-")) return location.replace("verbinden.html" + location.search);

  const { rpc, search, store, el, icon, ready } = window.MW;
  const $ = (id) => document.getElementById(id);
  const clock = (iso) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

  let device = store.get("mw-handy");
  if (!/^[0-9a-f-]{36}$/.test(device ?? "")) {
    device = crypto.randomUUID();
    store.set("mw-handy", device);
  }

  let chosen = null, freetext = false, sending = false, quota = null, timer = 0, running = null;

  function notice(text) {
    $("hinweis").textContent = text;
    $("hinweis").hidden = !text;
  }

  function showQuota(q) {
    quota = q;
    const blocked = q.paused || q.left === 0;
    const done = !$("fertig").hidden;
    $("formular").hidden = blocked || done;
    $("nochmal").hidden = blocked;
    if (q.paused) notice("Der DJ nimmt gerade keine Wünsche an. Probier es später nochmal.");
    else if (q.left === 0) notice(`Deine 5 Wünsche sind verbraucht. Ab ${clock(q.next_at)} Uhr geht wieder einer.`);
    else notice("");
    $("rest").textContent = q.paused ? "" : `Noch ${q.left} von 5 Wünschen in dieser Stunde`;
  }

  const STAND = {
    offen: () => "Beim DJ",
    spaeter: () => "Kommt noch!",
    gespielt: (w) => `Lief um ${clock(w.played_at)} Uhr`,
    nein: () => "Klappt heute leider nicht",
  };
  const NEWS = {
    spaeter: (w) => `„${w.title}“ kommt noch!`,
    gespielt: (w) => Date.now() - new Date(w.played_at) < 600_000 ? `„${w.title}“ lief gerade!` : `„${w.title}“ lief um ${clock(w.played_at)} Uhr.`,
    nein: (w) => `„${w.title}“ klappt heute leider nicht. Wünsch dir gern was anderes!`,
  };
  let hideNews = 0;

  // Zeigt den Stand der eigenen Wünsche und meldet, was sich seit dem letzten Blick geändert hat.
  function showWishes(wishes) {
    $("meine").hidden = !wishes.length;
    $("meine-liste").replaceChildren(...wishes.map((w) => el("div", { class: "lied stand-" + w.status },
      w.cover ? el("img", { class: "cover", src: w.cover, alt: "", width: 48, height: 48 }) : el("span", { class: "cover" }),
      el("span", { class: "text" }, el("div", { class: "titel" }, w.title), el("div", { class: "neben" }, w.artist)),
      el("span", { class: "stand" }, w.status === "offen" ? null : icon(w.status), STAND[w.status](w)))));
    let known = {};
    try { known = JSON.parse(store.get("mw-stand")) ?? {}; } catch { /* unlesbar: neu anfangen */ }
    const news = wishes.filter((w) => NEWS[w.status] && (known[w.id] ?? "offen") !== w.status).map((w) => NEWS[w.status](w));
    store.set("mw-stand", JSON.stringify(Object.fromEntries(wishes.map((w) => [w.id, w.status]))));
    if (!news.length) return;
    $("meldung").replaceChildren(...news.map((t) => el("div", {}, t)));
    $("meldung").hidden = false;
    navigator.vibrate?.(200);
    clearTimeout(hideNews);
    hideNews = setTimeout(() => { $("meldung").hidden = true; }, 12000);
  }
  $("meldung").addEventListener("click", () => { $("meldung").hidden = true; });

  async function refresh() {
    if (sending) return;
    try {
      const q = await rpc("mw_status", { p_device: device });
      if (sending) return;
      showQuota(q);
      $("laeuft").hidden = !q.now;
      if (q.now) $("laeuft").replaceChildren("Jetzt läuft: ", el("b", {}, q.now.title), q.now.artist ? " · " + q.now.artist : "");
      showWishes(q.wishes ?? []);
    } catch {
      if (!quota) notice("Keine Verbindung. Bitte prüf dein Handynetz.");
    }
  }

  function choose(song) {
    chosen = song;
    $("abschluss").hidden = !song && !freetext;
  }

  function songButton(song) {
    const on = chosen?.id === song.id;
    return el("button", { type: "button", class: "lied" + (on ? " gold" : ""), "aria-pressed": String(on), onclick: () => pick(song) },
      song.cover ? el("img", { class: "cover", src: song.cover, alt: "", width: 48, height: 48 }) : el("span", { class: "cover" }),
      el("span", { class: "text" }, el("div", { class: "titel" }, song.title), el("div", { class: "neben" }, song.artist)),
      el("span", { class: "zeichen", "aria-hidden": "true" }, on ? "✓" : "+"));
  }

  function pick(song) {
    // Nach dem Antippen bleibt nur das gewählte Lied stehen, damit "Ab zum DJ" sofort sichtbar ist.
    choose(song);
    $("suche").blur();
    $("treffer").replaceChildren(songButton(song), el("button", { type: "button", class: "zweit", onclick: () => { choose(null); run(); $("suche").focus(); } }, "Anderes Lied wählen"));
    $("senden").scrollIntoView({ block: "nearest" });
  }

  function useFreetext() {
    freetext = true;
    choose(null);
    $("treffer").replaceChildren(el("p", { class: "hinweis" }, "Die Suche klappt gerade nicht. Schreib dein Lied einfach hin."));
    $("freitext").hidden = false;
    if (!$("ft-titel").value) $("ft-titel").value = $("suche").value.trim();
    $("abschluss").hidden = false;
  }

  function endFreetext() {
    freetext = false;
    $("freitext").hidden = true;
    choose(null);
  }

  async function run() {
    const q = $("suche").value.trim();
    running?.abort();
    if (q.length < 2) return $("treffer").replaceChildren();
    const ctrl = (running = new AbortController());
    const limit = setTimeout(() => ctrl.abort("zeit"), 8000);
    try {
      const songs = await search(q, ctrl.signal);
      if (running !== ctrl) return;
      if (freetext) endFreetext();
      $("treffer").replaceChildren(...(songs.length ? songs.map(songButton) : [el("p", { class: "hinweis" }, "Nichts gefunden. Schreib es mal anders.")]));
    } catch {
      if (running === ctrl) useFreetext();
    } finally {
      clearTimeout(limit);
    }
  }

  $("suche").addEventListener("input", () => {
    clearTimeout(timer);
    if (!freetext) choose(null);
    timer = setTimeout(run, 400);
  });

  $("formular").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (document.activeElement === $("suche")) { clearTimeout(timer); $("suche").blur(); return run(); }
    const song = chosen ?? (freetext ? { id: null, title: $("ft-titel").value.trim(), artist: $("ft-interpret").value.trim(), cover: null } : null);
    if (sending || !song) return;
    if (!song.title) return $("ft-titel").focus();
    sending = true;
    $("senden").disabled = true;
    $("senden").textContent = "Moment …";
    try {
      const r = await rpc("mw_wish", {
        p_device: device, p_spotify_id: song.id, p_title: song.title, p_artist: song.artist, p_cover: song.cover, p_note: $("gruss").value,
      });
      if (r.ok) {
        $("fertig-titel").textContent = r.duplicate ? "Hast du schon!" : "Ist beim DJ!";
        $("fertig-lied").textContent = r.duplicate ? `„${song.title}“ steht schon auf der Liste und zählt einmal.` : `„${song.title}“${song.artist ? " von " + song.artist : ""}`;
        $("fertig").hidden = false;
        showQuota({ ...r, paused: false });
        $("fertig-titel").focus();
      } else if (r.error === "limit" || r.error === "pausiert") {
        showQuota({ ...r, paused: r.error === "pausiert" });
      } else {
        notice("Das hat nicht geklappt. Probier es gleich nochmal.");
      }
    } catch {
      notice("Keine Verbindung. Dein Wunsch ist noch nicht raus, tipp gleich nochmal.");
    } finally {
      sending = false;
      $("senden").disabled = false;
      $("senden").textContent = "Ab zum DJ";
      refresh();
    }
  });

  $("nochmal").addEventListener("click", () => {
    $("fertig").hidden = true;
    $("suche").value = "";
    $("ft-titel").value = $("ft-interpret").value = "";
    endFreetext();
    $("treffer").replaceChildren();
    showQuota(quota);
    $("suche").focus();
  });

  if (!ready) return notice("Die Wunschliste ist noch nicht eingerichtet.");
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 10000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
})();
