// Nachgestelltes Spotify für die Playlist-Funktion. Datenbankaufrufe laufen echt, mit der Rolle service_role.
import pg from "pg";
export function fakeSpotify(pool) {
  const f = { lists: {}, mode: "ok", calls: [], env: (k) => ({ SPOTIFY_CLIENT_ID: "id", SPOTIFY_CLIENT_SECRET: "geheim", SUPABASE_URL: "http://db", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_x" })[k] };
  f.fetch = async (url, o = {}) => {
    const u = new URL(url);
    if (u.host === "db") {
      const a = JSON.parse(o.body), k = Object.keys(a), c = await pool.connect();
      try { await c.query("begin"); await c.query("set local role service_role"); const r = await c.query(`select public.${pg.escapeIdentifier(u.pathname.split("/").pop())}(${k.map((x, i) => `${x} => $${i + 1}`)}) r`, k.map((x) => a[x])); await c.query("commit"); return Response.json(r.rows[0].r === "" ? null : r.rows[0].r); }
      catch (e) { await c.query("rollback"); return new Response(e.message, { status: 400 }); } finally { c.release(); }
    }
    if (u.host === "accounts.spotify.com") {
      const p = Object.fromEntries(o.body); if (f.mode === "weg") return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json(p.grant_type === "authorization_code" ? { access_token: "a", refresh_token: "r1" } : { access_token: "a" });
    }
    const m = o.method, [, , , id] = u.pathname.split("/"); f.calls.push(m + " " + u.pathname);
    if (f.mode === "aus") return new Response("", { status: 503 });
    if (u.pathname === "/v1/me/playlists") { const n = "PL" + (Object.keys(f.lists).length + 1); f.lists[n] = []; return Response.json({ id: n }, { status: 201 }); }
    if (!f.lists[id]) return new Response("", { status: 404 });
    const b = o.body && JSON.parse(o.body);
    if (m === "GET") { const off = +u.searchParams.get("offset"); return Response.json({ items: f.lists[id].slice(off, off + 50).map((uri) => ({ item: { uri } })), next: f.lists[id].length > off + 50 ? "x" : null }); }
    if (m === "PUT") { const [x] = f.lists[id].splice(b.range_start, 1); f.lists[id].splice(b.insert_before - (b.insert_before > b.range_start ? 1 : 0), 0, x); }
    if (m === "POST") f.lists[id].push(...b.uris);
    if (m === "DELETE") f.lists[id] = f.lists[id].filter((x) => !b.items.some((i) => i.uri === x));
    return Response.json({ snapshot_id: "s" });
  };
  return f;
}
