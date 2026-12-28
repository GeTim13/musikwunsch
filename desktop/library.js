"use strict";
// Liest BPM, Tonart, Dauer und Playlists aus der Serato-Bibliothek. Nur lesend.
const { DatabaseSync } = require("node:sqlite");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");

const NO_PARTY = /weihnacht|christmas|chill|schlaf|sleep|focus|lernen|hörspiel|podcast/i;
const PARTY = /silvester|new year|party|hits|fas(t|ch|en|n)|malle|baller|apr[eè]|ultimativ|dance|disco|lagerabend/i;

function open(file) {
  const url = pathToFileURL(file);
  if (!fs.existsSync(file + "-wal")) url.searchParams.set("immutable", "1");
  return new DatabaseSync(url, { readOnly: true, timeout: 500 });
}

// abgleich und mischen kommen aus docs/, damit Programm und Browser gleich rechnen
function createLibrary(file, { compare, base }, { fit }) {
  let stamp = "", version = 0, byId = new Map(), byBase = new Map(), party = [];

  // Lädt nur neu, wenn Serato etwas geändert hat (neue Playlist, neue Analyse)
  function refresh() {
    if (!fs.existsSync(file)) return version;
    const db = open(file);
    try {
      const s = JSON.stringify(db.prepare("select count(*) n, max(id) i, max(time_modified) t, sum(bpm > 0) b, (select count(*) from container_asset) c from asset").get());
      if (s === stamp) return version;
      const tracks = new Map();
      for (const r of db.prepare("select id, portable_id, name, artist, bpm, key, length_ms from asset where name <> '' and (bpm > 0 or length_ms > 0)").all()) {
        tracks.set(r.id, { title: r.name, artist: r.artist, bpm: r.bpm || null, key: r.key || null, dur: r.length_ms ? Math.round(r.length_ms / 1000) : null, sid: /^streaming:\/\/spotify\/([A-Za-z0-9]{22})$/.exec(r.portable_id)?.[1] ?? null, lists: new Set() });
      }
      const names = new Map(db.prepare("select lc.id, c.name from location_container lc join container c on c.id = lc.container_id").all().map((r) => [r.id, r.name]));
      for (const r of db.prepare("select asset_id a, location_container_id c from container_asset").all()) {
        if (!NO_PARTY.test(names.get(r.c) ?? "")) tracks.get(r.a)?.lists.add(r.c);
      }
      const hot = new Set([...names].filter(([, n]) => PARTY.test(n) && !NO_PARTY.test(n)).map(([id]) => id));
      byId = new Map(); byBase = new Map(); party = [];
      for (const t of tracks.values()) {
        t.hot = [...t.lists].filter((l) => hot.has(l)).length;
        if (t.sid) byId.set(t.sid, t);
        const b = base(t.title);
        if (b) byBase.has(b) ? byBase.get(b).push(t) : byBase.set(b, [t]);
        if (t.bpm && t.key && t.hot && t.dur >= 90 && t.dur <= 480) party.push(t);
      }
      stamp = s;
      version++;
    } finally {
      db.close();
    }
    return version;
  }

  const find = (w) => {
    const hit = w.spotify_id && byId.get(w.spotify_id);
    if (hit?.bpm) return hit;
    return (byBase.get(base(w.title)) ?? []).filter((t) => t.bpm && compare(t, w) === "sure")[0] ?? hit ?? null;
  };

  // Bestes Lied zum Weiterspielen: zuerst aus den offenen Wünschen, sonst aus den eigenen Party-Playlists.
  // Je mehr Playlists zwei Lieder gemeinsam haben, desto eher passt auch der Stil.
  function partner(me, song, wishes) {
    if (!song.bpm || !song.key) return null;
    const own = base(song.title);
    let best = null;
    const rate = (t, bonus) => {
      const f = fit(t, song);
      if (f.fit < 2 || base(t.title) === own) return;
      let shared = 0;
      for (const l of t.lists) if (song.lists.has(l)) shared++;
      const score = bonus + shared * 2 + t.hot * 0.5 - Math.abs(f.diff) * 0.6;
      if (!best || score > best.score) best = { score, t };
    };
    for (const w of wishes) if (w.id !== me.id && w.song && (w.status === "offen" || w.status === "spaeter")) rate(w.song, 6);
    for (const t of party) rate(t, 0);
    return best && { t: best.t.title.replace(/\s+-\s.*$/, "").replace(/\s*[([](feat|ft|with)\b.*$/i, ""), a: best.t.artist, b: Math.round(best.t.bpm) };
  }

  function lookup(wishes) {
    const all = wishes.map((w) => ({ ...w, song: find(w) }));
    return all.map((w) => ({
      id: w.id,
      info: w.song ? { bpm: w.song.bpm && Math.round(w.song.bpm), key: w.song.key, ...(w.song.dur ? { dur: w.song.dur } : {}), m: partner(w, w.song, all) } : {},
    }));
  }
  return { refresh, lookup, find };
}
module.exports = { createLibrary };
