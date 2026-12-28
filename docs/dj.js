"use strict";
(() => {
  const { rpc, store, el, ready } = window.MW;
  const $ = (id) => document.getElementById(id);
  const TABS = [["offen", "Offen"], ["spaeter", "Kommt noch"], ["gespielt", "Gespielt"], ["nein", "Nein"]];
  const SORTS = [["anzahl", "Anzahl"], ["neueste", "Neueste"], ["interpret", "Interpret"], ["eigene", "Eigene"]];
  const compare = {
    anzahl: (a, b) => b.count - a.count || a.pos - b.pos,
    neueste: (a, b) => b.last_at.localeCompare(a.last_at) || b.pos - a.pos,
    interpret: (a, b) => a.artist.localeCompare(b.artist, "de") || a.title.localeCompare(b.title, "de"),
    eigene: (a, b) => a.pos - b.pos,
  };

  let token = store.get("mw-dj");
  let sort = compare[store.get("mw-sort")] ? store.get("mw-sort") : "anzahl";
  let tab = "offen", entries = [], paused = false, online = true, shown = "", dragId = null;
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
      render();
    } catch {
      setOnline(false);
      render();
    }
  }

  // Änderung sofort zeigen, dann speichern. Klappt das Speichern nicht, gilt wieder der Stand davor.
  async function change(apply, name, args) {
    if (!online) return;
    const before = structuredClone(entries), pausedBefore = paused;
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

  function row(e) {
    const keys = (ev) => {
      if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
      ev.preventDefault();
      move(e, ev.key === "ArrowUp" ? -1 : 1);
    };
    const actions = {
      offen: [["Gespielt", "gold", "gespielt"], ["Kommt noch", "spaeter", "spaeter"], ["Nein", "", "nein"]],
      spaeter: [["Gespielt", "gold", "gespielt"], ["Zurück", "spaeter", "offen"], ["Nein", "", "nein"]],
      gespielt: [["Rückgängig", "spaeter", "offen"]],
      nein: [["Rückgängig", "spaeter", "offen"]],
    }[e.status];
    return el("li", { "data-id": e.id, draggable: String(online) },
      el("span", { class: "griff", title: "Ziehen zum Sortieren", onkeydown: keys },
        el("button", { type: "button", class: "rauf", "aria-label": e.title + " nach oben", disabled: !online, onclick: () => move(e, -1) }, "▲"),
        el("button", { type: "button", class: "runter", "aria-label": e.title + " nach unten", disabled: !online, onclick: () => move(e, 1) }, "▼")),
      e.cover ? el("img", { class: "cover", src: e.cover, alt: "", draggable: "false" }) : el("span", { class: "cover" }),
      el("div", { class: "song" },
        el("div", { class: "titel" }, e.title), el("div", { class: "neben" }, e.artist),
        e.played_before ? el("span", { class: "marke" }, "lief schon") : null),
      el("div", { class: "grussfeld neben" }, ...e.notes.map((n) => el("div", {}, n))),
      el("span", { class: "neben" }, time(e.played_at ?? e.last_at)),
      el("span", { class: "anzahl" }, e.count + "×"),
      el("div", { class: "aktionen" }, ...actions.map(([t, c, s]) => knopf(t, c, () => setStatus(e, s)))));
  }

  function render() {
    if (!token || dragId) return;
    // Nur neu zeichnen, wenn sich etwas geändert hat: sonst springt die Liste alle 2 Sekunden.
    const state = JSON.stringify([entries, paused, online, tab, sort]);
    if (state === shown) return;
    shown = state;
    $("pausiert").hidden = !paused;
    $("pause").textContent = paused ? "Wünsche wieder annehmen" : "Wünsche pausieren";
    $("pause").disabled = !online;
    $("export").disabled = !entries.some((e) => e.status === "gespielt");
    const pill = (key, text, active, go) => el("button", { type: "button", class: "knopf" + (active ? " gold" : ""), "aria-pressed": String(active), onclick: go }, text);
    $("tabs").replaceChildren(...TABS.map(([k, t]) => pill(k, `${t} ${entries.filter((e) => e.status === k).length}`, k === tab, () => { tab = k; render(); })));
    $("sortierung").replaceChildren(...SORTS.map(([k, t]) => pill(k, t, k === sort, () => { sort = k; store.set("mw-sort", k); render(); })));
    const list = visible();
    // Tastatur-Fokus über das Neuzeichnen retten, sonst reißen die Pfeiltasten beim Aktualisieren ab.
    const active = document.activeElement, li = active?.closest?.("#liste li");
    const keep = li && { id: li.dataset.id, i: [...li.querySelectorAll("button")].indexOf(active) };
    $("liste").replaceChildren(...(list.length ? list.map(row) : [el("p", { class: "leer" }, tab === "offen" ? "Noch keine offenen Wünsche." : "Hier ist noch nichts.")]));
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

  // Gespielte Lieder in der Reihenfolge des Abends als Excel-Datei, ohne Namen und Grüße
  $("export").addEventListener("click", () => {
    const played = entries.filter((e) => e.status === "gespielt" && e.played_at).sort((a, b) => a.played_at.localeCompare(b.played_at));
    if (!played.length) return;
    // Der Abend zählt bis 12 Uhr mittags zum Vortag: Silvester bleibt auch nach Mitternacht der 31.12.
    const day = new Date(new Date(played[0].played_at).getTime() - 12 * 3600_000).toLocaleDateString("sv-SE");
    const url = URL.createObjectURL(window.playedSheet(played));
    el("a", { href: url, download: `Gespielte Lieder ${day}.xlsx` }).click();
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
