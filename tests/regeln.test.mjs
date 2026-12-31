// Abnahmefälle gegen die echte Datenbank, mit den Rechten eines Gastes.
import test from "node:test"; import assert from "node:assert/strict"; import pg from "pg"; import { randomUUID as handy } from "node:crypto";
import { createHandler } from "../supabase/functions/suche/handler.js";
const admin = new pg.Client(process.env.DB), anon = new pg.Client(process.env.DB);
await admin.connect(); await anon.connect(); await anon.query("set role anon");
const uhr = (t) => admin.query("update test_clock set t = $1", [t.length === 5 ? `2026-12-31 ${t}+01` : t]);
const call = async (fn, ...a) => (await anon.query(`select public.${fn}(${a.map((_, i) => "$" + (i + 1))}) r`, a)).rows[0].r;
const sid = (n) => String(n).padStart(22, "S");
const wish = (d, n, note = "") => call("mw_wish", d, sid(n), "Lied " + n, "Band " + n, "https://i.scdn.co/image/ab12", note);
let token; const dj = async () => (await call("mw_dj_list", token)).entries;
test.beforeEach(async () => { await admin.query("select mw_reset()"); await admin.query("select mw_set_pin('271828')"); await uhr("22:00"); token = (await call("mw_dj_login", "271828")).token; });
test.after(async () => { await admin.end(); await anon.end(); });

test("5 um 22:00: der 6. um 22:30 abgelehnt, um 23:01 angenommen", async () => {
  const d = handy(); for (let i = 1; i <= 5; i++) assert.equal((await wish(d, i)).left, 5 - i);
  await uhr("22:30"); const r = await wish(d, 6); assert.equal(r.error, "limit"); assert.equal(new Date(r.next_at).toISOString(), "2026-12-31T22:00:00.000Z");
  await uhr("23:01"); assert.equal((await wish(d, 6)).ok, true);
});
test("rollierend, nicht pro voller Stunde; andere Handys unberührt", async () => {
  const d = handy(); await wish(d, 1); await uhr("22:40"); for (let i = 2; i <= 5; i++) await wish(d, i);
  await uhr("23:01"); assert.equal((await wish(d, 6)).ok, true); assert.equal((await wish(d, 7)).error, "limit"); assert.equal((await wish(handy(), 7)).ok, true);
});
test("3 Handys, ein Lied: 1 Eintrag, Zähler 3, alle Grüße", async () => {
  for (const n of ["Lisa", "", "Tom"]) await wish(handy(), 1, n);
  const e = await dj(); assert.equal(e.length, 1); assert.equal(e[0].count, 3); assert.deepEqual(e[0].notes, ["Lisa", "Tom"]);
});
test("gleiches Handy, gleiches Lied zählt einmal und kostet nichts", async () => {
  const d = handy(); await wish(d, 1); const r = await wish(d, 1, "Nachtrag"); assert.equal(r.duplicate, true); assert.equal(r.left, 4);
  const e = await dj(); assert.equal(e[0].count, 1); assert.deepEqual(e[0].notes, ["Nachtrag"]);
});
test("gleichzeitig: 12 Wünsche eines Handys ergeben genau 5", async () => {
  const d = handy(), cs = await Promise.all([...Array(12)].map(async () => { const c = new pg.Client(process.env.DB); await c.connect(); return c; }));
  const r = await Promise.all(cs.map((c, i) => c.query("select mw_wish($1,$2,$3,'b',null,'') r", [d, sid(100 + i), "Lied " + i])));
  await Promise.all(cs.map((c) => c.end())); assert.equal(r.filter((x) => x.rows[0].r.ok).length, 5); assert.equal((await dj()).length, 5);
});
test("7 offen, 1x Gespielt, 1x Später: 5 / 1 / 1, und zurück", async () => {
  for (let i = 1; i <= 7; i++) await wish(handy(), i); const e = await dj(); const n = async (s) => (await dj()).filter((x) => x.status === s).length;
  await call("mw_dj_set_status", token, e[0].id, "gespielt"); await call("mw_dj_set_status", token, e[1].id, "spaeter");
  assert.deepEqual([await n("offen"), await n("gespielt"), await n("spaeter")], [5, 1, 1]);
  await call("mw_dj_set_status", token, e[0].id, "offen"); assert.equal(await n("offen"), 6);
});
test("gespielt und neu gewünscht: neuer Eintrag 'lief schon'; Rückgängig legt zusammen", async () => {
  await wish(handy(), 1, "A"); let e = await dj(); const first = e[0].id; await call("mw_dj_set_status", token, first, "gespielt"); await wish(handy(), 1, "B");
  e = await dj(); assert.equal(e.length, 2); assert.equal(e.find((x) => x.id !== first).played_before, true);
  await call("mw_dj_set_status", token, first, "offen"); e = await dj(); assert.equal(e.length, 1); assert.equal(e[0].count, 2);
});
test("eigene Reihenfolge bleibt gespeichert", async () => {
  for (let i = 1; i <= 4; i++) await wish(handy(), i); const [a, b, c, d] = (await dj()).map((x) => x.id);
  await call("mw_dj_order", token, [c, a, d]); assert.deepEqual((await dj()).map((x) => x.id), [c, b, a, d]);
});
test("Pause", async () => {
  await call("mw_dj_pause", token, true); assert.equal((await wish(handy(), 1)).error, "pausiert"); assert.equal((await call("mw_status", handy())).paused, true);
  await call("mw_dj_pause", token, false); assert.equal((await wish(handy(), 1)).ok, true);
});
test("ohne PIN kein Zugriff auf Wünsche und Grüße", async () => {
  await wish(handy(), 1, "privat");
  for (const t of [null, "", "falsch"]) assert.deepEqual(await call("mw_dj_list", t), { ok: false, error: "pin" });
  assert.equal((await call("mw_dj_set_status", "x", 1, "nein")).error, "pin"); assert.equal((await call("mw_dj_order", "x", [1])).error, "pin"); assert.equal((await call("mw_dj_pause", "x", true)).error, "pin");
  for (const t of ["entries", "wishes", "settings", "sessions", "login_fails"]) await assert.rejects(anon.query("select * from public.mw_" + t), /permission denied/);
  for (const f of ["mw_set_pin('111111')", "mw_reset()", "mw_is_dj('x')", `mw_quota('${handy()}')`]) await assert.rejects(anon.query("select public." + f), /permission denied/);
});
test("PIN raten: nach 10 Fehlern gesperrt, angemeldeter DJ läuft weiter", async () => {
  for (let i = 0; i < 10; i++) assert.equal((await call("mw_dj_login", "000000")).error, "pin");
  assert.equal((await call("mw_dj_login", "271828")).error, "gesperrt"); assert.ok(await dj()); await uhr("22:11"); assert.equal((await call("mw_dj_login", "271828")).ok, true);
});
test("Eingaben: Gruß 60 Zeichen, fremde Bilder raus, Freitext zählt zusammen", async () => {
  await call("mw_wish", handy(), null, " Major  Tom ", "Peter Schilling", "https://boese.de/x.png", "x".repeat(99)); await call("mw_wish", handy(), null, "major tom", "peter schilling", null, "");
  const e = await dj(); assert.equal(e.length, 1); assert.equal(e[0].count, 2); assert.equal(e[0].cover, null); assert.equal(e[0].notes[0].length, 60);
  assert.equal((await call("mw_wish", handy(), "kurz", "a", "b", null, "")).error, "ungueltig"); assert.equal((await call("mw_wish", handy(), null, "  ", "b", null, "")).error, "ungueltig");
});
test("verschiedene Spotify-Versionen desselben Lieds: 1 Eintrag, Zähler 3", async () => {
  for (const [n, t] of [[1, "Mr. Brightside"], [2, "Mr. Brightside"], [3, "Mr. Brightside - 2024 Remaster"]]) await call("mw_wish", handy(), sid(n), t, "The Killers", null, "");
  await call("mw_wish", handy(), sid(4), "Mr. Brightside", "ItaloBrothers", null, "");
  assert.deepEqual((await dj()).map((x) => x.count), [3, 1]);
});
test("Stand für Gäste: erst nach 10 Sekunden, Zurücknehmen bleibt unsichtbar", async () => {
  const d = handy(); await wish(d, 1); const id = (await dj())[0].id, stand = async (h = d) => (await call("mw_status", h)).wishes.map((w) => w.status);
  assert.deepEqual(await stand(), ["offen"]);
  await uhr("2026-12-31 22:01:00+01"); await call("mw_dj_set_status", token, id, "nein"); await uhr("2026-12-31 22:01:09+01"); assert.deepEqual(await stand(), ["offen"]);
  await call("mw_dj_set_status", token, id, "offen"); await uhr("2026-12-31 22:01:12+01"); assert.deepEqual(await stand(), ["offen"]);
  await uhr("2026-12-31 22:02:00+01"); await call("mw_dj_set_status", token, id, "spaeter"); await uhr("2026-12-31 22:02:10+01"); assert.deepEqual(await stand(), ["spaeter"]);
  await call("mw_dj_set_status", token, id, "gespielt"); assert.equal((await call("mw_status", d)).wishes[0].played_at, null); await uhr("2026-12-31 22:02:20+01"); assert.deepEqual(await stand(), ["gespielt"]);
  assert.deepEqual(await stand(handy()), []);
});
test("Spielzeit: gesetzt bei Gespielt, weg nach Rückgängig", async () => {
  await wish(handy(), 1); const id = (await dj())[0].id; await uhr("2026-12-31 23:10:00+01"); await call("mw_dj_set_status", token, id, "gespielt");
  assert.equal(new Date((await dj())[0].played_at).toISOString(), "2026-12-31T22:10:00.000Z"); await uhr("2026-12-31 23:20:00+01"); await call("mw_dj_set_status", token, id, "gespielt");
  assert.equal(new Date((await dj())[0].played_at).toISOString(), "2026-12-31T22:10:00.000Z"); await call("mw_dj_set_status", token, id, "offen"); assert.equal((await dj())[0].played_at, null);
});
test("Suche: ab 2 Zeichen, max. 10, Zwischenspeicher, neue Anmeldung bei 401, 502 bei Ausfall", async () => {
  let api = 0, tok = 0, mode = "ok"; const f = async (u) => { if (u.includes("token")) { tok++; return Response.json({ access_token: "t" + tok, expires_in: 3600 }); } api++; if (mode === "401") { mode = "ok"; return new Response("", { status: 401 }); } if (mode === "aus") return new Response("", { status: 500 });
    return Response.json({ tracks: { items: [...Array(15)].map((_, i) => ({ id: "i" + i, name: i < 3 ? "Hit" + (i === 2 ? " - Remastered 2011" : "") : "n" + i, artists: [{ name: "a" }, { name: "b" }], album: { images: [] } })) } }); };
  const h = createHandler({ env: () => "geheim", fetch: f }), get = async (q) => { const r = await h(new Request("http://x/?q=" + q)); return [r.status, await r.json()]; };
  assert.deepEqual((await get("a"))[1].tracks, []); assert.equal(api, 0); const [, r] = await get("abba"); assert.equal(r.tracks.length, 8); assert.equal(r.tracks[0].artist, "a, b"); assert.ok(!JSON.stringify(r).includes("geheim"));
  await get("ABBA"); assert.equal(api, 1); mode = "401"; assert.equal((await get("nena"))[0], 200); assert.equal(tok, 2); mode = "aus"; assert.equal((await get("gala"))[0], 502);
});
test("Reset nur im Probelauf, Party starten leert, Ende nur mit PIN und Statistik bleibt", async () => {
  const d = handy(); for (let i = 1; i <= 5; i++) await wish(d, i); assert.equal((await wish(d, 6)).error, "limit");
  assert.equal((await call("mw_dj_reset", "falsch", false)).error, "pin"); assert.equal((await dj()).length, 5);
  assert.equal((await call("mw_dj_reset", token, false)).ok, true); assert.equal((await dj()).length, 0); assert.equal((await wish(d, 1)).left, 4); assert.equal((await call("mw_dj_list", token)).party_at, null);
  assert.equal((await call("mw_dj_reset", token, true)).ok, true); assert.equal((await dj()).length, 0); assert.ok((await call("mw_dj_list", token)).party_at);
  await wish(d, 1, "Lisa"); for (const x of [false, true]) assert.equal((await call("mw_dj_reset", token, x)).error, "party"); assert.equal((await dj()).length, 1);
  assert.equal((await call("mw_dj_end", token, "000000")).error, "falsch"); assert.equal((await call("mw_dj_end", "falsch", "271828")).error, "pin"); assert.ok((await call("mw_dj_list", token)).party_at);
  const n = (await call("mw_dj_stats", token)).past.length; assert.equal((await call("mw_dj_end", token, "271828")).ok, true); assert.equal((await dj()).length, 1);
  await call("mw_dj_reset", token, false); const s = await call("mw_dj_stats", token); assert.equal(s.past.length, n + 1); assert.equal(s.past[0].stats.wuensche, 1); assert.equal(s.stats.wuensche, 0); assert.ok(!JSON.stringify(s).includes("Lisa"));
  await assert.rejects(anon.query("select * from public.mw_parties"), /permission denied/); await assert.rejects(anon.query("select public.mw_stats()"), /permission denied/);
  assert.equal((await call("mw_dj_stats", "falsch")).error, "pin");
});
test("Statistik: feste Zahlen", async () => {
  const [a, b, c] = [handy(), handy(), handy()]; for (const d of [a, b, c]) await wish(d, 1); await wish(a, 2); await uhr("23:05"); await wish(b, 3);
  const e = await dj(), id = (n) => e.find((x) => x.title === "Lied " + n).id; await uhr("23:10"); await call("mw_dj_set_status", token, id(1), "gespielt"); await call("mw_dj_set_status", token, id(2), "nein"); await call("mw_dj_play", token, "k1", "Ohne Wunsch", "X", null, 0, null, false);
  const s = (await call("mw_dj_stats", token)).stats;
  assert.deepEqual([s.wuensche, s.handys, s.lieder, s.erfuellt, s.abgelehnt, s.offen, s.gespielt, s.warten], [5, 3, 3, 1, 1, 1, 2, 70]);
  assert.deepEqual(s.stunden.map((x) => x.n), [4, 1]); assert.equal(s.top_lieder[0].title, "Lied 1"); assert.equal(s.top_lieder[0].n, 3); assert.equal(s.top_lieder[0].gespielt, true); assert.equal(s.top_interpreten[0].artist, "Band 1");
});
