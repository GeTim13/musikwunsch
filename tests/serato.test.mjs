// Serato-Verlauf, Abgleich, "Jetzt läuft" und Spotify-Playlist
import test from "node:test"; import assert from "node:assert/strict"; import pg from "pg"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { randomUUID as handy } from "node:crypto"; import { DatabaseSync } from "node:sqlite"; import { createRequire } from "node:module";
import { createHandler, moves } from "../supabase/functions/playlist/handler.js"; import { fakeSpotify } from "./spotify.mjs"; import "../docs/abgleich.js"; import "../docs/mischen.js";
const { createLibrary } = createRequire(import.meta.url)("../desktop/library.js"); const { createWatcher } = createRequire(import.meta.url)("../desktop/serato.js"); const { compare, find } = globalThis.MW_ABGLEICH;
const pool = new pg.Pool({ connectionString: process.env.DB }), anon = new pg.Client(process.env.DB); await anon.connect(); await anon.query("set role anon");
const uhr = (t) => pool.query("update test_clock set t = $1", [`2026-12-31 ${t}+01`]);
const call = async (fn, ...a) => (await anon.query(`select public.${fn}(${a.map((_, i) => "$" + (i + 1))}) r`, a)).rows[0].r;
const sid = (n) => String(n).padStart(22, "S"), wish = (n, d = handy()) => call("mw_wish", d, sid(n), "Lied " + n, "Band " + n, null, "");
let token; const list = () => call("mw_dj_list", token), play = (key, n, ago = 30, entry = null, sure = false) => call("mw_dj_play", token, key, "Lied " + n, "Band " + n, null, ago, entry, sure);
test.beforeEach(async () => { await uhr("20:00:00"); await pool.query("select mw_reset()"); await pool.query("select mw_set_pin('271828')"); await pool.query("update mw_spotify set refresh_token=null, playlist_id=null, locked_until=null"); await pool.query("delete from mw_playlist"); await uhr("22:00:00"); token = (await call("mw_dj_login", "271828")).token; });
test.after(async () => { await anon.end(); await pool.end(); });

test("Abgleich: was von selbst abgehakt wird und wann nachgefragt wird", () => {
  const c = (t1, a1, t2, a2) => compare({ title: t1, artist: a1 }, { title: t2, artist: a2 });
  for (const x of [["Mr. Brightside", "The Killers", "Mr Brightside", "Killers"], ["Levels (Radio Edit)", "Avicii", "Levels", "Avicii"], ["Levels - Extended Mix", "AVICII", "Levels - Radio Edit", "Avicii"], ["Titanium (feat. Sia)", "David Guetta", "Titanium", "David Guetta, Sia"],
    ["Titanium feat. Sia", "David Guetta feat. Sia", "Titanium (feat. Sia)", "David Guetta, Sia"], ["Major Tom", "Peter Schilling", "Major Tom (völlig losgelöst)", "Peter Schilling"], ["Schones Madchen", "Die Ärzte", "Schönes Mädchen", "Ärzte"], ["Dancing Queen - Remastered 2011", "ABBA", "Dancing Queen", "ABBA"],
    ["In My Mind (Robin Schulz Remix)", "X", "In My Mind - Robin Schulz Remix", "X"], ["Zeit, dass sich was dreht (2024 Version)", "Herbert Grönemeyer", "Zeit, dass sich was dreht", "Herbert Grönemeyer"]]) assert.equal(c(...x), "sure", x.join(" / "));
  for (const x of [["Levels (Skrillex Remix)", "Avicii", "Levels", "Avicii"], ["Angels", "Coverband", "Angels", "Robbie Williams"], ["Angels (Live)", "Robbie Williams", "Angels", "Robbie Williams"], ["Angels", "", "Angels", "Robbie Williams"], ["Cruel Summer (Tiësto Edit)", "T", "Cruel Summer", "T"]]) assert.equal(c(...x), "ask", x.join(" / "));
  for (const x of [["Levels", "Avicii", "Wake Me Up", "Avicii"], ["Shot Hour 18 Uhr", "Sündenkeller", "Shot", "X"]]) assert.equal(c(...x), null);
  assert.equal(compare({ title: "ganz anders", artist: "", spotify_id: "a" }, { title: "y", artist: "z", spotify_id: "a" }), "sure");
});
test("Abgleich: Kommt noch vor Offen, kein Abhaken für nachträgliche Wünsche", () => {
  const at = Date.parse("2026-12-31T21:00:00Z"), e = (id, status, min, x = {}) => ({ id, title: "Levels", artist: "Avicii", status, created_at: new Date(at + min * 60000).toISOString(), ...x }), p = { title: "Levels", artist: "Avicii", at };
  assert.deepEqual(find(p, [e(1, "offen", -5), e(2, "spaeter", -5)]), { id: 2, sure: true }); assert.equal(find(p, [e(1, "offen", 2)]), null); assert.equal(find(p, [e(1, "offen", -5)], new Set([1])), null);
  assert.equal(find(p, [e(1, "gespielt", -90, { played_at: new Date(at - 3600_000).toISOString() })]), null); assert.equal(find(p, [e(1, "gespielt", -90, { played_at: new Date(at + 60_000).toISOString() })]).id, 1);
});
test("Serato: ab 30 Sekunden gespielt, Ansagen und Anspielen zählen nicht, Jetzt läuft stimmt", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ser")), file = path.join(dir, "master #1.sqlite"), T = 1798750000;
  assert.equal(createWatcher(file)().state, "fehlt");
  const db = new DatabaseSync(file); db.exec("pragma journal_mode=wal; create table history_entry(id integer primary key, start_time int, end_time int default -1, name text default '', artist text default '', file_name text, portable_id text default '', length_ms int, played int default 0, bpm real, key text)");
  const add = (id, start, o = {}) => { const r = { id, start_time: start, played: 1, length_ms: 200000, name: "T" + id, artist: "A" + id, ...o }; const k = Object.keys(r); db.prepare(`insert into history_entry(${k}) values(${k.map(() => "?")})`).run(...Object.values(r)); };
  const w = createWatcher(file); add(1, T); add(2, T + 5, { length_ms: 9691, name: "Höllenglocke" });
  let s = w((T + 29) * 1000); assert.deepEqual([s.state, s.plays.length, s.now], ["offen", 0, null]);
  s = w((T + 30) * 1000); assert.deepEqual(s.plays.map((p) => p.title), ["T1"]); assert.equal(s.now.title, "T1"); assert.equal(s.now.left, 230);
  add(3, T + 180, { name: "", artist: "", file_name: "06 Nena - 99 Luftballons.mp3" }); add(4, T + 181, { end_time: T + 190 }); s = w((T + 185) * 1000); assert.equal(s.now.title, "T1");
  s = w((T + 212) * 1000); assert.deepEqual([s.now.artist, s.now.title, s.plays.length], ["Nena", "99 Luftballons", 2]);
  add(5, T - 100, { played: 0 }); w((T + 215) * 1000); db.exec("update history_entry set played=1 where id=5"); s = w((T + 220) * 1000); assert.equal(s.plays.length, 2); s = w((T + 251) * 1000); assert.equal(s.plays.length, 3); // früh geladen, spät gespielt
  add(6, T + 300, { portable_id: "streaming://spotify/5nX3I77YWsvTN904eOxIlx" }); s = w((T + 340) * 1000); assert.equal(s.now.title, "T6"); assert.equal(s.plays.at(-1).spotify_id, "5nX3I77YWsvTN904eOxIlx");
  s = w((T + 700) * 1000); assert.equal(s.now, null); assert.equal(createWatcher(file)((T + 13 * 3600) * 1000).plays.length, 0);
  const before = db.prepare("select count(*) n from history_entry").get().n; db.close(); const size = fs.statSync(file).mtimeMs; s = createWatcher(file)((T + 700) * 1000); assert.equal(s.state, "zu"); assert.equal(s.plays.length, 4); assert.equal(before, 6); assert.deepEqual(fs.readdirSync(dir), ["master #1.sqlite"]); assert.equal(fs.statSync(file).mtimeMs, size);
});
test("gespielt aus Serato: Wunsch abgehakt mit Startzeit, Gast sieht es, doppelt gemeldet zählt einmal", async () => {
  const d = handy(); await wish(1, d); await wish(2); const [a] = (await list()).entries; await uhr("22:10:30");
  for (let i = 0; i < 3; i++) await play("k1", 1, 30, a.id, true); await play("k2", 1, 5, null); // zweites Laden kurz danach
  let l = await list(); assert.equal(l.plays.length, 1); assert.equal(l.plays[0].entry_id, a.id); assert.equal(l.entries[0].status, "gespielt"); assert.equal(new Date(l.entries[0].played_at).toISOString(), "2026-12-31T21:10:00.000Z");
  await uhr("22:10:41"); assert.equal((await call("mw_status", d)).wishes[0].status, "gespielt");
  await call("mw_dj_set_status", token, a.id, "offen"); await play("k1", 1, 60, a.id, true); l = await list(); assert.equal(l.entries[0].status, "offen"); assert.equal(l.plays[0].entry_id, null);
});
test("Rückfrage: Ja hakt ab, Nein nicht; von Hand abgehakt beantwortet sie", async () => {
  for (const n of [1, 2, 3]) await wish(n); const id = (await list()).entries.map((e) => e.id); for (const n of [1, 2, 3]) await play("k" + n, 10 + n, 40, id[n - 1], false);
  let l = await list(); assert.deepEqual(l.plays.map((p) => p.ask_id), id); assert.ok(l.entries.every((e) => e.status === "offen"));
  await call("mw_dj_answer", token, l.plays[0].id, true); await call("mw_dj_answer", token, l.plays[1].id, false); await call("mw_dj_set_status", token, id[2], "gespielt");
  l = await list(); assert.deepEqual(l.plays.map((p) => [p.ask_id, p.entry_id]), [[null, id[0]], [null, null], [null, id[2]]]); assert.deepEqual(l.entries.map((e) => e.status), ["gespielt", "offen", "gespielt"]);
});
test("ohne Wunsch gespielt: steht im Abend, späterer Wunsch heißt 'lief schon'; Leeren vergisst alles", async () => {
  await play("k1", 5); await wish(5); let l = await list(); assert.equal(l.plays.length, 1); assert.equal(l.entries[0].played_before, true); assert.equal(l.entries[0].status, "offen");
  await uhr("22:05:00"); await pool.query("select mw_reset()"); await uhr("22:06:00"); await play("k1", 5, 390); await play("k9", 6, 90); l = await list(); assert.equal(l.plays.length, 0); await play("k10", 7, 30); assert.equal((await list()).plays.length, 1);
});
test("Jetzt läuft: sichtbar, ausblendbar, läuft von selbst ab", async () => {
  const now = async () => (await call("mw_status", handy())).now; assert.equal(await now(), null); await call("mw_dj_now", token, "Levels", "Avicii", 200); assert.deepEqual(await now(), { title: "Levels", artist: "Avicii" });
  await call("mw_dj_show_now", token, false); assert.equal(await now(), null); assert.equal((await list()).now.title, "Levels"); await call("mw_dj_show_now", token, true); await uhr("22:03:21"); assert.equal(await now(), null);
  await call("mw_dj_now", token, "Levels", "Avicii", 200); await call("mw_dj_now", token, null, null, 0); assert.equal(await now(), null);
});
test("neue Funktionen: ohne PIN und für Gäste gesperrt", async () => {
  for (const r of [call("mw_dj_play", "x", "k", "t", "a", null, 0, null, false), call("mw_dj_answer", "x", 1, true), call("mw_dj_now", "x", "t", "a", 9), call("mw_dj_show_now", "x", false)]) assert.equal((await r).error, "pin");
  for (const t of ["plays", "spotify", "playlist"]) await assert.rejects(anon.query("select * from public.mw_" + t), /permission denied/);
  for (const f of ["mw_set(1,'nein',now())", `mw_sp_start('${token}')`, "mw_sp_finish('x')", "mw_sp_token('x')", "mw_sp_playlist('x')", `mw_sp_plan('${token}')`, "mw_sp_mark('{}','{}',true)"]) await assert.rejects(anon.query("select public." + f), /permission denied/);
});
test("Playlist: Kommt noch hinein, Gespielt/Nein/Zurück heraus, eigene Lieder bleiben", async () => {
  const f = fakeSpotify(pool), h = createHandler({ env: f.env, fetch: f.fetch }), go = async (b) => (await h(new Request("http://x", { method: "POST", body: JSON.stringify(b) }))).json(), sync = () => go({ action: "sync", token });
  const u = (n) => "spotify:track:" + sid(n), set = (id, s) => call("mw_dj_set_status", token, id, s);
  assert.equal((await go({ action: "start", token: "x" })).error, "pin"); assert.equal((await sync()).error, "aus"); assert.equal((await list()).playlist.on, false);
  const url = new URL((await go({ action: "start", token })).url), state = url.searchParams.get("state"); assert.equal(url.searchParams.get("redirect_uri"), "https://getim13.github.io/musikwunsch/"); assert.ok(!url.href.includes("geheim"));
  assert.equal((await go({ action: "finish", code: "c", state: "dj-falsch" })).error, "abgelaufen"); assert.equal((await go({ action: "finish", code: "c", state })).ok, true); assert.equal((await go({ action: "finish", code: "c", state })).error, "abgelaufen"); assert.equal((await list()).playlist.on, true);
  for (let n = 1; n <= 4; n++) await wish(n); await call("mw_wish", handy(), null, "Freitext", "", null, ""); const id = (await list()).entries.map((e) => e.id);
  for (const n of [0, 1, 2, 4]) await set(id[n], "spaeter"); assert.deepEqual(await sync(), { ok: true, added: 3, removed: 0, moved: 0 }); assert.deepEqual(f.lists.PL1, [u(1), u(2), u(3)]);
  f.lists.PL1.push(u(4), u(77)); await set(id[3], "spaeter"); assert.deepEqual(await sync(), { ok: true, added: 0, removed: 0, moved: 0 }); // Lied 4 hat der DJ selbst hineingelegt
  await call("mw_dj_play", token, "k1", "Lied 1", "Band 1", null, 30, id[0], true); await set(id[1], "nein"); await set(id[2], "offen"); await set(id[3], "gespielt"); assert.deepEqual(await sync(), { ok: true, added: 0, removed: 3, moved: 0 }); assert.deepEqual(f.lists.PL1, [u(4), u(77)]);
  f.mode = "aus"; await set(id[1], "spaeter"); assert.equal((await sync()).error, "spotify"); f.mode = "ok"; assert.equal((await sync()).added, 1);
  delete f.lists.PL1; f.lists.x = []; assert.equal((await sync()).added, 1); assert.equal((await list()).playlist.id, "PL2"); assert.deepEqual(f.lists.PL2, [u(2)]);
  await pool.query("select mw_reset()"); assert.equal((await sync()).removed, 1); await pool.query("update mw_spotify set locked_until = mw_now() + interval '9 seconds'"); assert.equal((await sync()).error, "belegt"); await uhr("22:00:10");
  f.mode = "weg"; assert.equal((await sync()).error, "aus"); assert.equal((await list()).playlist.on, false);
});
test("Reihenfolge: 5 auf 1 und 1 auf 5 je ein Schritt, fremde Lieder bleiben stehen", async () => {
  const run = (l, w) => { const a = [...l], m = moves(l, w); for (const [f, b] of m) { const [x] = a.splice(f, 1); a.splice(b - (b > f ? 1 : 0), 0, x); } return [a.join(""), m.length]; }, L = [..."abcde"];
  assert.deepEqual(run(L, [..."eabcd"]), ["eabcd", 1]); assert.deepEqual(run(L, [..."bcdea"]), ["bcdea", 1]); assert.deepEqual(run(L, L), ["abcde", 0]); assert.equal(run([..."aXbYc"], [..."cab"])[0], "cXaYb");
  for (let i = 0; i < 3000; i++) { const mix = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((x) => x[1]), n = i % 9, w = mix([..."abcdefghi"].slice(0, n)), l = mix([...w, "X", "Y", null, w[0] ?? "Z"]), [r, c] = run(l.map((x) => x ?? "-"), w); let first = [...new Set([...r].filter((x) => w.includes(x)))]; assert.ok(c <= l.length * 2, "Schritte " + c); if (!w[0]) assert.equal(c, 0); else { const seen = new Set(), pos = l.map((x) => w.includes(x) && !seen.has(x) && seen.add(x)); assert.equal([...r].filter((_, k) => pos[k]).join(""), w.join("")); assert.equal([...r].filter((_, k) => !pos[k]).join(""), l.filter((_, k) => !pos[k]).map((x) => x ?? "-").join("")); } }
  const f = fakeSpotify(pool), h = createHandler({ env: f.env, fetch: f.fetch }), sync = async (order) => (await h(new Request("http://x", { method: "POST", body: JSON.stringify({ action: "sync", token, order }) }))).json(), nums = () => f.lists.PL1.map((x) => +x.slice(-1)).join("");
  await pool.query("update mw_spotify set refresh_token='r'"); for (let n = 1; n <= 5; n++) await wish(n); for (const e of (await list()).entries) await call("mw_dj_set_status", token, e.id, "spaeter");
  await sync([1, 2, 3, 4, 5].map(sid)); assert.equal(nums(), "12345"); assert.equal((await sync([5, 1, 2, 3, 4].map(sid))).moved, 1); assert.equal(nums(), "51234"); f.lists.PL1.splice(1, 0, "spotify:track:X9"); await sync([1, 2, 3, 4, 5, 9].map(sid)); assert.equal(nums(), "192345"); await sync("quatsch"); assert.equal(nums(), "192345");
});
test("Mischen: Tonarten in beiden Schreibweisen, Tempo bis 6 Prozent", () => {
  const { keyFits, fit } = globalThis.MW_MISCHEN; for (const [a, b] of [["D", "10B"], ["Bm", "10A"], ["Ebm", "2A"], ["Bb", "6B"], ["D", "Bm"], ["C#m", "E"], ["G", "D"], ["Am", "Em"], ["F#", "Db"]]) assert.ok(keyFits(a, b), a + b);
  for (const [a, b] of [["D", "Dm"], ["C", "D"], ["", "C"], ["x", "C"], ["Am", "G"]]) assert.ok(!keyFits(a, b), a + b);
  const now = { bpm: 123, key: "D" }; assert.deepEqual(fit({ bpm: 124, key: "D" }, now), { fit: 2, diff: 1, tempo: true }); assert.equal(fit({ bpm: 101, key: "A" }, now).fit, 1); assert.equal(fit({ bpm: 148, key: "C#" }, now).fit, 0); assert.equal(fit({}, now).diff, null); assert.equal(fit({ bpm: 1 }, null).fit, 0);
});
test("Bibliothek: BPM und Dauer je Wunsch, passendes Lied aus Wünschen und Party-Playlists", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bib")), file = path.join(dir, "master.sqlite"), db = new DatabaseSync(file), sp = (n) => "streaming://spotify/" + sid(n);
  db.exec("create table asset(id integer primary key, portable_id text, name text, artist text, bpm real, key text, length_ms int, time_modified int default 1); create table container(id integer primary key, name text); create table location_container(id integer primary key, container_id int); create table container_asset(asset_id int, location_container_id int); insert into container values (1,'Silvester 2025'),(2,'Weihnachten Party'),(3,'Auto'); insert into location_container select id+10, id from container");
  const add = (id, pid, name, artist, bpm, key, len, ...lists) => { db.prepare("insert into asset(id,portable_id,name,artist,bpm,key,length_ms) values(?,?,?,?,?,?,?)").run(id, pid, name, artist, bpm, key, len); for (const l of lists) db.prepare("insert into container_asset values(?,?)").run(id, l); };
  add(1, sp(1), "Wake Me Up", "Avicii", 124, "D", 247000, 11, 13); add(2, "Users/x/onemore.mp3", "One More Time (Radio Edit)", "Daft Punk", 123, "D", 320000, 11, 13); add(3, sp(3), "Jingle Bells", "X", 124, "D", 200000, 12); add(4, sp(4), "Leise", "Y", 124, "D", 200000, 13); add(5, sp(5), "Neu", "Z", 0, "", 180000); add(6, sp(6), "Starships - Clean", "Nicki", 125, "Bm", 210000, 11);
  const l = createLibrary(file, globalThis.MW_ABGLEICH, globalThis.MW_MISCHEN); assert.equal(l.refresh(), 1); assert.equal(l.refresh(), 1);
  const w = (id, n, title, artist, status = "offen") => ({ id, spotify_id: n && sid(n), title, artist, status }); const get = (...x) => l.lookup(x).map((r) => r.info);
  assert.deepEqual(get(w(1, 1, "Wake Me Up", "Avicii")), [{ bpm: 124, key: "D", dur: 247, m: { t: "One More Time (Radio Edit)", a: "Daft Punk", b: 123 } }]); // gemeinsame Playlists schlagen einzelne
  const [a, b, c, d] = get(w(1, 1, "Wake Me Up", "Avicii"), w(2, 6, "Starships", "Nicki"), w(3, 5, "Neu", "Z"), w(4, 99, "One More Time", "Daft Punk", "gespielt")); assert.equal(a.m.t, "Starships"); assert.equal(b.m.t, "Wake Me Up"); assert.deepEqual(c, { bpm: null, key: null, dur: 180, m: null }); assert.equal(d.bpm, 123);
  assert.deepEqual(get(w(9, 98, "Unbekannt", "Q")), [{}]); db.exec("update asset set bpm=100, key='C' where id=5"); assert.equal(l.refresh(), 2); assert.equal(get(w(3, 5, "Neu", "Z"))[0].bpm, 100); db.close();
});
test("Liedinfos und laufendes Lied für alle DJ-Ansichten", async () => {
  await wish(1); const id = (await list()).entries[0].id; assert.deepEqual((await list()).entries[0].info, {}); await call("mw_dj_info", token, JSON.stringify([{ id, info: { bpm: 124, dur: 247 } }, { id: 999999, info: { bpm: 1 } }])); await call("mw_dj_info", token, JSON.stringify([{ id, info: { m: null } }]));
  assert.deepEqual((await list()).entries[0].info, { bpm: 124, dur: 247, m: null }); assert.equal((await call("mw_dj_info", "x", "[]")).error, "pin"); assert.equal((await call("mw_dj_info", token, "{}")).error, "ungueltig");
  await call("mw_dj_now", token, "Levels", "Avicii", 200, JSON.stringify({ bpm: 126, key: "C#m", len: 199, ago: 35 })); await uhr("22:00:10"); const l = await list(); assert.deepEqual([l.now.bpm, l.now.len, l.now_ago], [126, 199, 45]); assert.deepEqual((await call("mw_status", handy())).now, { title: "Levels", artist: "Avicii" });
  await call("mw_dj_now", token, "Alt", "", 200); assert.equal((await list()).now.bpm, null);
});
