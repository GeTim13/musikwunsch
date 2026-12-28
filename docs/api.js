"use strict";
(() => {
  const { url, key } = window.MW_CONFIG;
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key; // ältere anon-Schlüssel

  // Wirft einen Fehler, wenn keine Verbindung besteht. Fachliche Fehler stehen im Ergebnis ({ok:false, error}).
  async function rpc(name, args) {
    const res = await fetch(`${url}/rest/v1/rpc/${name}`, {
      method: "POST", headers, body: JSON.stringify(args), cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error("Server " + res.status);
    return res.json();
  }
  async function search(q, signal) {
    const res = await fetch(`${url}/functions/v1/suche?q=${encodeURIComponent(q)}`, { headers, signal });
    if (!res.ok) throw new Error("Suche " + res.status);
    return (await res.json()).tracks;
  }
  async function playlist(action, args) {
    const res = await fetch(`${url}/functions/v1/playlist`, {
      method: "POST", headers, body: JSON.stringify({ action, ...args }), signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) throw new Error("Playlist " + res.status);
    return res.json();
  }
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* privater Modus */ } },
  };
  // Elemente nur über textContent füllen: Gästetexte werden nie als HTML gelesen.
  function el(tag, props = {}, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (v === true) n.setAttribute(k, "");
      else if (v !== false && v != null) n.setAttribute(k, v);
    }
    n.append(...children.filter((c) => c != null));
    return n;
  }
  // Zeichen der Knöpfe als Linien, damit sie in jeder Größe scharf sind
  const ICON = {
    spaeter: "M4 6h10M4 11h10M4 16h6M17 12v8M13 16h8",
    gespielt: "M5 12.5l4.5 4.5L19 7.5",
    nein: "M6.5 6.5l11 11M17.5 6.5l-11 11",
    offen: "M9 7L4 12l5 5M4.5 12H15a5 5 0 0 1 0 10",
  };
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    p.setAttribute("d", ICON[name]);
    svg.append(p);
    return svg;
  }
  window.MW = { rpc, search, playlist, store, el, icon, ready: Boolean(url && key) };
})();
