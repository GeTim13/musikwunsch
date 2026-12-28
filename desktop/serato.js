"use strict";
// Liest den Verlauf von Serato DJ Pro 4 und 5 (master.sqlite). Nur lesend, Serato merkt davon nichts.
const { DatabaseSync } = require("node:sqlite");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");

const MIN = 30; // Sekunden: kürzer Gespieltes und kurze Ansagen zählen nicht
const HOURS = 12; // so weit schaut das Programm beim Start zurück

function rows(file, since) {
  const live = fs.existsSync(file + "-wal"); // gibt es nur, solange Serato offen ist
  const url = pathToFileURL(file);
  if (!live) url.searchParams.set("immutable", "1");
  const db = new DatabaseSync(url, { readOnly: true, timeout: 500 });
  try {
    return { live, list: db.prepare("select id, start_time, end_time, name, artist, file_name, portable_id, length_ms, bpm, key from history_entry where played = 1 and start_time >= ? order by start_time, id").all(since) };
  } finally {
    db.close();
  }
}

// Fehlen Titel oder Interpret in der Datei, hilft oft der Dateiname: "Interpret - Titel.mp3"
function names(r) {
  let title = (r.name ?? "").trim(), artist = (r.artist ?? "").trim();
  if (!title) title = (r.file_name ?? "").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/^\d{1,3}[\s._-]+/, "").replaceAll("_", " ").trim();
  if (!artist) {
    const m = /^(.+?)\s+[-–]\s+(.+)$/.exec(title);
    if (m) [, artist, title] = m;
  }
  return { title, artist };
}

function createWatcher(file) {
  const begun = new Map(); // wann das Lied zu laufen begann
  let first = true;
  return (now = Date.now()) => {
    if (!fs.existsSync(file)) return { state: "fehlt", plays: [], now: null };
    const sec = Math.floor(now / 1000);
    const { live, list } = rows(file, sec - HOURS * 3600);
    const plays = [];
    let current = null;
    for (const r of list) {
      const key = `${r.start_time}-${r.id}`;
      // Wurde das Lied lange vor dem Abspielen geladen, zählt der Moment, in dem es als gespielt auftaucht.
      if (!begun.has(key)) begun.set(key, first || sec - r.start_time < 60 ? r.start_time : sec);
      const start = begun.get(key), ended = r.end_time > 0, length = r.length_ms ? r.length_ms / 1000 : null;
      if ((ended ? r.end_time : sec) - start < MIN || (length !== null && length < MIN)) continue;
      const song = { ...names(r), spotify_id: /^streaming:\/\/spotify\/([A-Za-z0-9]{22})$/.exec(r.portable_id)?.[1] ?? null };
      if (!song.title) continue;
      plays.push({ key, at: start * 1000, ...song });
      const left = Math.round(start + (length ?? 420) + 60 - sec);
      if (live && !ended && left > 0 && (!current || start >= current.start)) current = { key, start, left, title: song.title, artist: song.artist, bpm: r.bpm ? Math.round(r.bpm) : null, tone: r.key || null, len: length && Math.round(length) };
    }
    first = false;
    return { state: live ? "offen" : "zu", plays, now: current };
  };
}
module.exports = { createWatcher };
