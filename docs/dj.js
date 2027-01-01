"use strict";
(() => {
  const { rpc, search, playlist, store, el, icon, ready } = window.MW;
  const $ = (id) => document.getElementById(id);
  const TABS = [["offen", "Offen"], ["spaeter", "Kommt noch"], ["gespielt", "Gespielt"], ["nein", "Nein"]];
  const SORTS = [["anzahl", "Anzahl"], ["neueste", "Neueste"], ["passt", "Passt jetzt"], ["bpm", "BPM"], ["interpret", "Interpret"], ["eigene", "Eigene"]];
  const fitNow = (e) => window.MW_MISCHEN.fit(e.info, playing);
  const compare = {
    passt: (a, b) => { const x = fitNow(a), y = fitNow(b); return y.fit - x.fit || Math.abs(x.diff ?? 999) - Math.abs(y.diff ?? 999) || b.count - a.count || a.pos - b.pos; },
    bpm: (a, b) => (a.info.bpm ?? 999) - (b.info.bpm ?? 999) || a.pos - b.pos,
    anzahl: (a, b) => b.count - a.count || a.pos - b.pos,
    neueste: (a, b) => b.last_at.localeCompare(a.last_at) || b.pos - a.pos,
    interpret: (a, b) => a.artist.localeCompare(b.artist, "de") || a.title.localeCompare(b.title, "de"),
    eigene: (a, b) => a.pos - b.pos,
  };

  let token = store.get("mw-dj");
  let sort = compare[store.get("mw-sort")] ? store.get("mw-sort") : "anzahl";
  let tab = "offen", partyAt = null, resetAt = null, stats = null, pastId = null, entries = [], plays = [], playing = null, playingSince = 0, showNow = true, spotify = { on: false }, paused = false, online = true, shown = "", dragId = null;
  let busy = 0, version = 0; // version: ein Abruf, der vor einer Änderung begann, darf sie nicht überschreiben

  const visible = () => entries.filter((e) => e.status === tab).sort(compare[sort]);

  function showLogin(message = "") {
    token = null;
    store.set("mw-dj", null);
    entries = [];
    shown = "";
    $("liste").replaceChildren();
    $("app").hidden = true;
    $("login").hidden = false;
    $("login-fehler").textContent = message;
    $("pin").value = "";
    $("pin").focus();
  }

  function setOnline(yes) {
    online = yes;
    $("offline").hidden = yes;
  }

  async function load() {
    if (!token || busy || dragId) return;
    const mine = version;
    try {
      const r = await rpc("mw_dj_list", { p_token: token });
      if (mine !== version || dragId || !token) return;
      setOnline(true);
      if (!r.ok) return showLogin("Bitte neu anmelden.");
      entries = r.entries;
      paused = r.paused;
      plays = r.plays;
      playing = r.now;
      playingSince = Date.now() - (r.now_ago ?? 0) * 1000;
      showNow = r.show_now;
      spotify = r.playlist;
      partyAt = r.party_at;
      // Nach einem Reset muss Serato das laufende Lied noch einmal melden.
      if (resetAt !== null && resetAt !== r.reset_at) sentNow = null;
      resetAt = r.reset_at;
      if (tab === "zahlen") {
        const s = await rpc("mw_dj_stats", { p_token: token });
        if (mine !== version || !token) return;
        if (s.ok) stats = s;
      }
      render();
      fromSerato();
      songInfo();
      syncPlaylist();
    } catch {
      setOnline(false);
      render();
    }
  }

  // Änderung sofort zeigen, dann speichern. Klappt das Speichern nicht, gilt wieder der Stand davor.
  async function change(apply, name, args) {
    if (!online) return;
    const before = structuredClone(entries), pausedBefore = paused, playsBefore = plays, showBefore = showNow;
    version++;
    busy++;
    apply();
    render();
    try {
      const r = await rpc(name, { p_token: token, ...args });
      if (r.error === "pin") return showLogin("Bitte neu anmelden.");
    } catch {
      entries = before;
      paused = pausedBefore;
      plays = playsBefore;
      showNow = showBefore;
      setOnline(false);
      render();
    } finally {
      busy--;
      version++;
    }
    load();
  }

  const setStatus = (e, status) => change(() => { e.status = status; }, "mw_dj_set_status", { p_id: e.id, p_status: status });

  function reorder(list) {
    if (sort !== "eigene") { sort = "eigene"; store.set("mw-sort", sort); }
    const slots = list.map((e) => e.pos).sort((a, b) => a - b);
    change(() => list.forEach((e, i) => { e.pos = slots[i]; }), "mw_dj_order", { p_ids: list.map((e) => e.id) });
  }

  function move(e, step) {
    const list = visible(), i = list.indexOf(e), j = i + step;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    reorder(list);
  }

  const time = (iso) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  const knopf = (text, cls, onclick) => el("button", { type: "button", class: "knopf " + cls, disabled: !online, onclick }, text);
  const mmss = (sec) => Math.floor(sec / 60) + ":" + String(Math.floor(sec % 60)).padStart(2, "0");

  function row(e) {
    const keys = (ev) => {
      if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
      ev.preventDefault();
      move(e, ev.key === "ArrowUp" ? -1 : 1);
    };
    const actions = {
      offen: [["Kommt noch", "spaeter"], ["Gespielt", "gespielt"], ["Nein", "nein"]],
      spaeter: [["Zurück", "offen"], ["Gespielt", "gespielt"], ["Nein", "nein"]],
      gespielt: [["Rückgängig", "offen"]],
      nein: [["Rückgängig", "offen"]],
    }[e.status];
    const { bpm, dur, m } = e.info, f = fitNow(e);
    return el("li", { "data-id": e.id, draggable: String(online) },
      el("span", { class: "griff", title: "Ziehen zum Sortieren", onkeydown: keys },
        el("button", { type: "button", class: "rauf", "aria-label": e.title + " nach oben", disabled: !online, onclick: () => move(e, -1) }, "▲"),
        el("button", { type: "button", class: "runter", "aria-label": e.title + " nach unten", disabled: !online, onclick: () => move(e, 1) }, "▼")),
      el("div", { class: "lied" },
        e.cover ? el("img", { class: "cover", src: e.cover, alt: "", draggable: "false" }) : el("span", { class: "cover" }),
        el("div", { class: "song" },
          el("div", { class: "titel" }, e.title), el("div", { class: "neben" }, e.artist),
          e.played_before ? el("span", { class: "marke" }, "lief schon") : null)),
      el("div", { class: "gruss" }, ...e.notes.map((n) => el("div", {}, n)), el("div", { class: "neben" }, time(e.played_at ?? e.last_at))),
      el("div", { class: "bpm" + (f.fit === 2 ? " passt" : "") }, el("b", {}, bpm ? String(bpm) : "–"), f.diff === null ? null : el("span", { class: "neben" }, (f.diff > 0 ? "+" : f.diff < 0 ? "−" : "±") + Math.abs(f.diff))),
      el("div", { class: "dauer" }, dur ? mmss(dur) : "–"),
      el("div", { class: "dazu" }, el("div", {}, m?.t ?? "–"), m ? el("div", { class: "neben" }, `${m.b} BPM · ${m.a}`) : null),
      el("span", { class: "anzahl" }, e.count + "×"),
      el("div", { class: "aktionen" }, ...actions.map(([t, s]) => {
        const b = knopf(t, "tun-" + s, () => setStatus(e, s));
        b.prepend(icon(s));
        return b;
      })));
  }

  // Zeilen gleiten an ihren neuen Platz, statt zu springen
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let shownTab = "";
  function glide(draw) {
    const at = new Map([...document.querySelectorAll("#liste li")].map((n) => [n.dataset.id, n.getBoundingClientRect().top]));
    draw();
    if (calm.matches || shownTab !== tab) { shownTab = tab; return; }
    for (const n of document.querySelectorAll("#liste li")) {
      const old = at.get(n.dataset.id), y = old === undefined ? 0 : old - n.getBoundingClientRect().top;
      if (old === undefined) n.animate([{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "ease-out" });
      else if (Math.abs(y) > 1) n.animate([{ transform: `translateY(${y}px)` }, { transform: "none" }], { duration: 360, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  }

  function render() {
    if (!token || dragId) return;
    // Nur neu zeichnen, wenn sich etwas geändert hat: sonst springt die Liste alle 2 Sekunden.
    const state = JSON.stringify([entries, plays, playing, showNow, spotify, syncError, serato?.state, paused, online, tab, sort, partyAt, tab === "zahlen" && [stats, pastId]]);
    if (state === shown) return;
    shown = state;
    $("pausiert").hidden = !paused;
    $("pause").textContent = paused ? "Wieder annehmen" : "Pausieren";
    $("pause").disabled = !online;
    $("export").disabled = !evening().length;
    renderStatus();
    const numbers = tab === "zahlen";
    $("probe").hidden = Boolean(partyAt);
    $("reset").disabled = $("starten").disabled = !online;
    $("statistik").classList.toggle("an", numbers);
    $("statistik").setAttribute("aria-pressed", String(numbers));
    $("sortieren").hidden = $("liste").hidden = numbers;
    document.querySelector(".spalten").hidden = numbers;
    $("zahlen").hidden = !numbers;
    const pill = (key, text, active, go) => el("button", { type: "button", class: "knopf" + (active ? " an" : ""), "aria-pressed": String(active), onclick: go }, text);
    $("tabs").replaceChildren(...TABS.map(([k, t]) => pill(k, `${t} ${entries.filter((e) => e.status === k).length}`, k === tab, () => { tab = k; render(); })));
    $("sortierung").replaceChildren(...SORTS.map(([k, t]) => pill(k, t, k === sort, () => { sort = k; store.set("mw-sort", k); render(); })));
    if (numbers) return renderNumbers();
    $("zahlen").replaceChildren();
    const list = visible();
    // Tastatur-Fokus über das Neuzeichnen retten, sonst reißen die Pfeiltasten beim Aktualisieren ab.
    const active = document.activeElement, li = active?.closest?.("#liste li");
    const keep = li && { id: li.dataset.id, i: [...li.querySelectorAll("button")].indexOf(active) };
    glide(() => $("liste").replaceChildren(...(list.length ? list.map(row) : [el("p", { class: "leer" }, tab === "offen" ? "Noch keine offenen Wünsche." : "Hier ist noch nichts.")])));
    if (keep) document.querySelectorAll(`[data-id="${keep.id}"] button`)[keep.i]?.focus();
  }

  // ---------- Ziehen ----------
  const list = $("liste");
  const clearMarks = () => list.querySelectorAll(".ziel, .ziel-unten").forEach((n) => n.classList.remove("ziel", "ziel-unten"));
  const isLower = (li, ev) => { const r = li.getBoundingClientRect(); return ev.clientY > r.top + r.height / 2; };
  list.addEventListener("dragstart", (ev) => {
    const li = ev.target.closest?.("li");
    if (!li || !online) return ev.preventDefault();
    dragId = Number(li.dataset.id);
    ev.dataTransfer.effectAllowed = "move";
    ev.dataTransfer.setData("text/plain", li.dataset.id);
    li.classList.add("zieht");
  });
  list.addEventListener("dragover", (ev) => {
    if (!dragId) return;
    ev.preventDefault();
    clearMarks();
    const li = ev.target.closest("li");
    if (li && Number(li.dataset.id) !== dragId) li.classList.add(isLower(li, ev) ? "ziel-unten" : "ziel");
  });
  list.addEventListener("drop", (ev) => {
    if (!dragId) return;
    ev.preventDefault();
    const li = ev.target.closest("li"), id = dragId;
    dragId = null;
    if (!li || Number(li.dataset.id) === id) return;
    const all = visible(), moved = all.find((e) => e.id === id), rest = all.filter((e) => e.id !== id);
    rest.splice(rest.findIndex((e) => e.id === Number(li.dataset.id)) + (isLower(li, ev) ? 1 : 0), 0, moved);
    reorder(rest);
  });
  list.addEventListener("dragend", () => {
    dragId = null;
    clearMarks();
    list.querySelectorAll(".zieht").forEach((n) => n.classList.remove("zieht"));
    load();
  });

  // ---------- Anmelden ----------
  $("login").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fail = {
      pin: "Falsche PIN.",
      gesperrt: "Zu viele Fehlversuche. Warte 10 Minuten.",
      keine_pin: "Es ist noch keine PIN gesetzt.",
    };
    try {
      const r = await rpc("mw_dj_login", { p_pin: $("pin").value });
      if (!r.ok) return showLogin(fail[r.error] ?? "Das hat nicht geklappt.");
      token = r.token;
      store.set("mw-dj", token);
      start();
    } catch {
      $("login-fehler").textContent = "Offline: keine Verbindung zum Internet.";
    }
  });
  $("abmelden").addEventListener("click", () => showLogin());
  $("pause").addEventListener("click", () => { const next = !paused; change(() => { paused = next; }, "mw_dj_pause", { p_paused: next }); });

  // ---------- Probelauf, Party, Rückfrage ----------
  let answer = null;
  function ask({ title, text, yes, pin = false, red = false, run }) {
    answer = run;
    $("frage-titel").textContent = title;
    $("frage-text").textContent = text;
    $("frage-fehler").textContent = "";
    $("frage-pin").hidden = !pin;
    $("frage-pin").querySelector("input").value = "";
    $("frage-ja").textContent = yes;
    $("frage-ja").className = "knopf " + (red ? "rot" : "gold");
    $("frage-ja").disabled = false;
    $("frage").showModal();
    (pin ? $("frage-pin").querySelector("input") : $("frage-nein")).focus();
  }
  $("frage-nein").addEventListener("click", () => $("frage").close());
  $("frage-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if ($("frage-ja").disabled) return;
    $("frage-ja").disabled = true;
    busy++; // solange keine alten Listen anzeigen
    try {
      const r = await answer($("frage-pin").querySelector("input").value);
      if (r.error === "pin") { $("frage").close(); return showLogin("Bitte neu anmelden."); }
      if (!r.ok) {
        $("frage-fehler").textContent = { falsch: "Falsche PIN.", gesperrt: "Zu viele Fehlversuche. Warte 10 Minuten.", party: "Die Party läuft schon. Ein Reset geht nur im Probelauf." }[r.error] ?? "Das hat nicht geklappt.";
        return;
      }
      $("frage").close();
    } catch {
      $("frage-fehler").textContent = "Keine Verbindung. Versuch es gleich noch einmal.";
    } finally {
      busy--;
      version++;
      $("frage-ja").disabled = false;
      load();
    }
  });
  const empty = (start) => async () => {
    const r = await rpc("mw_dj_reset", { p_token: token, p_start: start });
    if (r.ok) { tab = "offen"; stats = null; }
    return r;
  };
  const count = () => entries.length === 1 ? "1 Wunschlied" : `${entries.length} Wunschlieder`;
  $("reset").addEventListener("click", () => ask({
    title: "Alles löschen?", yes: "Ja, alles löschen", red: true, run: empty(false),
    text: `${count()} und alle gespielten Lieder werden gelöscht, dazu die 5-Wünsche-Zähler der Handys. Das lässt sich nicht rückgängig machen.`,
  }));
  $("starten").addEventListener("click", () => ask({
    title: "Party starten?", yes: "Ja, Party starten", run: empty(true),
    text: `Die Liste vom Probelauf wird geleert (${count()}), dann zählt die Statistik. Der Reset-Knopf verschwindet.`,
  }));
  $("statistik").addEventListener("click", () => { tab = "zahlen"; pastId = null; render(); load(); });

  // ---------- Statistik ----------
  const day = (iso) => new Date(new Date(iso).getTime() - 12 * 3600_000).toLocaleDateString("de-DE");
  function renderNumbers() {
    if (!stats) return $("zahlen").replaceChildren(el("p", { class: "leer" }, online ? "Moment …" : "Offline: Statistik nicht verfügbar."));
    const old = stats.past.find((p) => p.id === pastId), s = old?.stats ?? stats.stats;
    const share = (n) => (s.lieder ? ` (${Math.round((n / s.lieder) * 100)} %)` : "");
    const max = Math.max(1, ...s.stunden.map((h) => h.n));
    const fact = (n, text) => el("div", {}, el("b", {}, String(n)), el("span", {}, text));
    const pick = (id, text) => el("button", { type: "button", class: "knopf" + (id === pastId ? " an" : ""), "aria-pressed": String(id === pastId), onclick: () => { pastId = id; render(); } }, text);
    const top = (title, list, line) => el("div", {}, el("h2", {}, title), list.length ? el("ol", {}, ...list.map(line)) : el("p", {}, "Noch nichts."));
    $("zahlen").replaceChildren(...[
      stats.past.length ? el("div", { class: "wahl" }, el("span", { class: "reihe" }, pick(null, stats.party_at ? "Heute" : "Probelauf"), ...stats.past.map((p) => pick(p.id, p.name ?? day(p.party_at))))) : null,
      el("p", { class: "neben" }, old ? `${old.name ? old.name + ", Party" : "Party"} vom ${day(old.party_at)}, ${time(old.party_at)} bis ${time(old.ended_at)} Uhr` : stats.party_at ? `Party läuft seit ${time(stats.party_at)} Uhr` : "Vorschau aus dem Probelauf. Diese Zahlen werden nicht gespeichert."),
      el("div", { class: "fakten" }, fact(s.wuensche, "Wünsche"), fact(s.handys, "Handys"), fact(s.gespielt, "Lieder gespielt"),
        fact(s.erfuellt, "Wunschlieder gespielt" + share(s.erfuellt)), fact(s.abgelehnt, "abgelehnt" + share(s.abgelehnt)), fact(s.warten === null ? "–" : s.warten + " min", "typische Wartezeit")),
      el("div", { class: "tops" },
        top("Top-Lieder", s.top_lieder, (t) => el("li", {}, el("span", {}, t.title, el("span", { class: "neben" }, (t.artist ? " · " + t.artist : "") + (t.gespielt ? " · lief" : ""))), el("b", {}, t.n + "×"))),
        top("Top-Interpreten", s.top_interpreten, (t) => el("li", {}, el("span", {}, t.artist), el("b", {}, t.n + "×"))),
        el("div", {}, el("h2", {}, "Wünsche pro Stunde"), ...(s.stunden.length ? s.stunden.map((h) => {
          const bar = el("i", {});
          bar.style.width = (h.n / max) * 100 + "%";
          return el("div", { class: "stunde" }, el("span", {}, time(h.ab).slice(0, 2) + " Uhr"), el("span", {}, bar), el("b", {}, String(h.n)));
        }) : [el("p", {}, "Noch nichts.")]))),
      stats.party_at && !old ? knopf("Party beenden", "", () => ask({
        title: "Party beenden?", yes: "Party beenden", pin: true, run: (pin) => rpc("mw_dj_end", { p_token: token, p_pin: pin }),
        text: "Die Statistik wird gespeichert, danach bist du wieder im Probelauf. Mach vorher den Export: Der nächste Reset löscht die Liste der gespielten Lieder.",
      })) : null,
    ].filter(Boolean));
  }

  // ---------- Serato ----------
  let serato = null, sending = false, sentNow = null;
  const sent = new Set();

  // Meldet, was Serato gespielt hat. Scheitert es am Netz, kommt es beim nächsten Durchlauf wieder dran.
  async function fromSerato() {
    if (!serato || !token || !online || sending || busy) return;
    sending = true;
    try {
      let changed = false;
      const known = new Set(plays.map((p) => p.key)), taken = new Set(plays.map((p) => p.entry_id).filter(Boolean));
      for (const p of serato.plays) {
        if (sent.has(p.key) || known.has(p.key)) continue;
        const hit = window.MW_ABGLEICH.find(p, entries, taken);
        const r = await rpc("mw_dj_play", {
          p_token: token, p_key: p.key, p_title: p.title, p_artist: p.artist, p_spotify_id: p.spotify_id,
          p_ago: Math.round((Date.now() - p.at) / 1000), p_entry: hit?.id ?? null, p_sure: hit?.sure ?? false,
        });
        if (r.error === "pin") return;
        sent.add(p.key);
        if (hit?.sure) taken.add(hit.id);
        changed = true;
      }
      const now = serato.now;
      if ((now?.key ?? null) !== sentNow) {
        await rpc("mw_dj_now", { p_token: token, p_title: now?.title ?? null, p_artist: now?.artist ?? null, p_left: now?.left ?? 0,
          p_info: now ? { bpm: now.bpm, key: now.tone, len: now.len, ago: Math.round(Date.now() / 1000) - now.start } : null });
        sentNow = now?.key ?? null;
        changed = true;
      }
      if (changed) version++; // ein schon laufender Abruf wäre veraltet
    } catch { /* offline: load() zeigt es an */ } finally {
      sending = false;
    }
  }
  window.MW_SERATO?.on((state) => { serato = state; });

  // ---------- BPM, Dauer, passendes Lied ----------
  // Aus der Serato-Bibliothek, sobald sich Wünsche oder Bibliothek ändern. Fehlt die Dauer, hilft die Spotify-Suche.
  let asked = "", looking = false;
  const searched = new Set();
  async function songInfo() {
    if (looking || busy || !online || !token) return;
    const wishes = entries.map((e) => ({ id: e.id, title: e.title, artist: e.artist, spotify_id: e.spotify_id, status: e.status }));
    const state = JSON.stringify([wishes, serato?.version]);
    const missing = entries.filter((e) => e.spotify_id && !e.info.dur && !searched.has(e.id)).slice(0, 3);
    if (state === asked && !missing.length) return;
    looking = true;
    try {
      let found = [];
      if (serato?.version && state !== asked) found = await window.MW_SERATO.lookup(wishes);
      for (const e of missing) {
        if (found.find((f) => f.id === e.id)?.info.dur) continue;
        searched.add(e.id);
        const hit = (await search(`${e.title} ${e.artist}`.slice(0, 80)).catch(() => [])).find((t) => t.id === e.spotify_id);
        if (hit?.dur) found = [...found, { id: e.id, info: { dur: hit.dur } }];
      }
      const same = (e, info) => Object.entries(info).every(([k, v]) => JSON.stringify(e.info[k] ?? null) === JSON.stringify(v ?? null));
      const news = found.filter((f) => { const e = entries.find((x) => x.id === f.id); return e && !same(e, f.info); });
      if (news.length) {
        const r = await rpc("mw_dj_info", { p_token: token, p_infos: news });
        if (!r.ok) return;
        version++;
      }
      asked = state;
    } catch { /* beim nächsten Durchlauf wieder */ } finally {
      looking = false;
    }
  }

  // ---------- Spotify-Playlist ----------
  let synced = null, syncing = false, syncError = false, retryAt = 0;

  // Hält "Kommt noch" und Playlist gleich, auch in der Reihenfolge, sobald sich die Liste geändert hat.
  async function syncPlaylist() {
    if (!spotify.on) { synced = null; syncError = false; return; }
    const order = entries.filter((e) => e.status === "spaeter" && e.spotify_id).sort(compare[sort]).map((e) => e.spotify_id), want = order.join();
    if (syncing || busy || want === synced || Date.now() < retryAt) return;
    syncing = true;
    try {
      const r = await playlist("sync", { token, order });
      if (r.ok) { synced = want; syncError = false; } else retryAt = Date.now() + 5000;
    } catch {
      retryAt = Date.now() + 15000;
      syncError = online;
    } finally {
      syncing = false;
    }
  }
  $("playlist").addEventListener("click", async () => {
    if (spotify.on) return spotify.id && window.open("https://open.spotify.com/playlist/" + spotify.id, "_blank", "noopener");
    $("playlist").disabled = true;
    try {
      const r = await playlist("start", { token });
      if (r.ok) window.open(r.url, "_blank", "noopener");
    } catch { syncError = true; render(); } finally { $("playlist").disabled = false; }
  });
  $("zeigen").addEventListener("click", () => { const next = !showNow; change(() => { showNow = next; }, "mw_dj_show_now", { p_show: next }); });

  function renderStatus() {
    const TEXT = { offen: "Serato verbunden", zu: "Serato ist zu", fehlt: "Serato nicht gefunden", fehler: "Serato nicht lesbar" };
    $("serato").hidden = !serato;
    $("serato").textContent = TEXT[serato?.state] ?? "";
    $("serato").classList.toggle("an", serato?.state === "offen");
    $("laeuft").replaceChildren(...(playing ? [el("div", { class: "gross" }, playing.title), el("div", {}, playing.artist)] : [el("div", { class: "gross" }, "Gerade läuft nichts"), el("div", {}, "Serato meldet das Lied nach 30 Sekunden.")]));
    tick();
    $("zeigen").textContent = showNow ? "Gäste sehen das" : "Für Gäste aus";
    $("zeigen").setAttribute("aria-pressed", String(showNow));
    $("zeigen").disabled = $("playlist").disabled = !online;
    const n = entries.filter((e) => e.status === "spaeter" && e.spotify_id).length;
    $("playlist").textContent = spotify.on ? `Playlist ${n}` : "Playlist verbinden";
    $("playlist").classList.toggle("gold", !spotify.on);
    $("playlist-fehler").hidden = !syncError;
    $("playlist-fehler").textContent = "Die Spotify-Playlist lässt sich gerade nicht aktualisieren. Das Programm versucht es weiter.";
    $("fragen").replaceChildren(...plays.filter((p) => p.ask_id).map((p) => {
      const e = entries.find((x) => x.id === p.ask_id);
      if (!e) return "";
      const answer = (yes) => change(() => {
        plays = plays.map((x) => (x.id === p.id ? { ...x, ask_id: null, entry_id: yes ? e.id : null } : x));
        if (yes) { e.status = "gespielt"; e.played_at = p.played_at; }
      }, "mw_dj_answer", { p_play: p.id, p_yes: yes });
      return el("div", { class: "frage" },
        el("span", {}, `Gespielt: „${p.title}“${p.artist ? " von " + p.artist : ""}. War das der Wunsch „${e.title}“ von ${e.artist || "unbekannt"}?`),
        knopf("Ja, abhaken", "gold", () => answer(true)), knopf("Nein", "", () => answer(false)));
    }));
  }

  // Restzeit und Balken, ohne die Liste neu zu zeichnen
  function tick() {
    const len = playing?.len, gone = (Date.now() - playingSince) / 1000;
    $("zeit").style.width = len ? Math.min(100, (gone / len) * 100) + "%" : "0";
    const info = playing ? [playing.bpm ? el("div", { class: "gross" }, playing.bpm + " BPM") : "", len ? el("div", {}, "noch " + mmss(Math.max(0, len - gone))) : ""] : [];
    $("laeuft-info").replaceChildren(...info);
  }
  setInterval(() => { if (token && !document.hidden) tick(); }, 1000);

  // Der ganze Abend: alles aus Serato, dazu von Hand abgehakte Wünsche, die Serato nicht kennt.
  function evening() {
    const byId = new Map(entries.map((e) => [e.id, e])), linked = new Set(plays.map((p) => p.entry_id));
    return [
      ...plays.map((p) => { const e = byId.get(p.entry_id); return { ...p, spotify_id: p.spotify_id ?? e?.spotify_id, count: e?.count ?? 0 }; }),
      ...entries.filter((e) => e.status === "gespielt" && e.played_at && !linked.has(e.id)),
    ].sort((a, b) => new Date(a.played_at) - new Date(b.played_at));
  }

  // Alle gespielten Lieder in der Reihenfolge des Abends als Excel-Datei, ohne Namen und Grüße
  $("export").addEventListener("click", async () => {
    const played = evening();
    if (!played.length) return;
    // Der Abend zählt bis 12 Uhr mittags zum Vortag: Silvester bleibt auch nach Mitternacht der 31.12.
    const date = new Date(new Date(played[0].played_at).getTime() - 12 * 3600_000).toLocaleDateString("sv-SE");
    const s = await rpc("mw_dj_stats", { p_token: token }).catch(() => null); // offline: nur die Lieder
    const url = URL.createObjectURL(window.playedSheet(played, s?.ok ? s : null));
    el("a", { href: url, download: `Gespielte Lieder ${date}.xlsx` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });

  function start() {
    $("login").hidden = true;
    $("app").hidden = false;
    render();
    load();
  }

  if (!ready) {
    showLogin("Die Wunschliste ist noch nicht eingerichtet.");
    return;
  }
  token ? start() : showLogin();
  // Alle 2 Sekunden nachsehen. Nach einem Verbindungsabbruch läuft es dadurch von selbst weiter.
  (async function loop() { await load(); setTimeout(loop, 2000); })();
  window.addEventListener("online", load);
})();
