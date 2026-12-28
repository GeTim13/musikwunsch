// Testserver: echte Postgres-Datenbank mit den Rechten eines Gastes (Rolle anon), Spotify nachgestellt.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import pg from "pg";
import { createHandler } from "../supabase/functions/suche/handler.js";
import { createHandler as playlistHandler } from "../supabase/functions/playlist/handler.js"; import { fakeSpotify } from "./spotify.mjs";
const docs = new URL("../docs", import.meta.url).pathname, port = Number(process.env.PORT ?? 8130);
const pool = new pg.Pool({ connectionString: process.env.DB });
export const flags = { net: true, spotify: true, calls: 0 };
const songs = [["Dancing Queen","ABBA"],["Gimme! Gimme! Gimme! (A Man After Midnight)","ABBA"],["Happy New Year","ABBA"],["Mr. Brightside","The Killers"],["Freed from Desire","Gala"],["99 Luftballons","Nena"],["Levels","Avicii"],["Major Tom (völlig losgelöst)","Peter Schilling"],["Angels","Robbie Williams"]]
  .map(([name, a], i) => ({ id: String(i).padStart(22, "A"), name, duration_ms: 200000 + i * 1000, artists: [{ name: a }], album: { images: [640,300,64].map((w) => ({ width: w, url: "https://i.scdn.co/image/c" + i + "w" + w })) } }));
export const spotify = async (url) => {
  flags.calls++;
  if (!flags.spotify) return new Response("", { status: 503 });
  if (url.includes("/api/token")) return Response.json({ access_token: "t", expires_in: 3600 });
  const q = new URL(url).searchParams.get("q");
  return Response.json({ tracks: { items: songs.filter((s) => (s.name + " " + s.artists[0].name).toLowerCase().includes(q)) } });
};
const suche = createHandler({ env: (k) => ({ SPOTIFY_CLIENT_ID: "x", SPOTIFY_CLIENT_SECRET: "geheim" })[k], fetch: spotify });
const fake = fakeSpotify(pool);
const playlist = playlistHandler({ env: fake.env, fetch: fake.fetch });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  try {
    if (u.pathname === "/flags") { Object.assign(flags, Object.fromEntries([...u.searchParams].map(([k, v]) => [k, v === "1"]))); return res.end(JSON.stringify(flags)); }
    const api = u.pathname.startsWith("/rest/") || u.pathname.startsWith("/functions/");
    if (api && !flags.net) return req.socket.destroy();
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    if (u.pathname.startsWith("/functions/v1/suche")) { const r = await suche(new Request("http://x" + req.url)); res.writeHead(r.status, { ...cors, "Content-Type": "application/json" }); return res.end(await r.text()); }
    if (u.pathname === "/spotify-stand") return res.end(JSON.stringify(fake.lists));
    if (u.pathname === "/functions/v1/playlist") { let b = ""; for await (const c of req) b += c; const r = await playlist(new Request("http://x/", { method: "POST", body: b })); res.writeHead(r.status, { ...cors, "Content-Type": "application/json" }); return res.end(await r.text()); }
    if (u.pathname.startsWith("/rest/v1/rpc/")) {
      let b = ""; for await (const c of req) b += c;
      const args = JSON.parse(b || "{}"), keys = Object.keys(args), fn = u.pathname.split("/").pop();
      const c = await pool.connect();
      try { await c.query("begin"); await c.query("set local role anon");
        const r = await c.query(`select public.${pg.escapeIdentifier(fn)}(${keys.map((k, i) => `${pg.escapeIdentifier(k)} => $${i + 1}`)}) as r`, keys.map((k) => (Array.isArray(args[k]) && typeof args[k][0] === "object" ? JSON.stringify(args[k]) : args[k])));
        await c.query("commit"); res.writeHead(200, { ...cors, "Content-Type": "application/json" }); res.end(JSON.stringify(r.rows[0].r));
      } catch (e) { await c.query("rollback"); res.writeHead(e.code === "42501" ? 401 : 400, cors); res.end(e.message); } finally { c.release(); }
      return;
    }
    if (u.pathname === "/config.js") return res.end(`window.MW_CONFIG={url:"http://127.0.0.1:${port}",key:"test"}`);
    const f = path.join(docs, u.pathname === "/" ? "index.html" : u.pathname); let body = fs.readFileSync(f);
    if (f.endsWith(".html")) body = body.toString().replace("https://*.supabase.co", "http://127.0.0.1:*");
    res.writeHead(200, { "Content-Type": { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".jpg": "image/jpeg", ".woff2": "font/woff2" }[path.extname(f)] ?? "application/octet-stream" }); res.end(body);
  } catch (e) { res.writeHead(404); res.end(String(e)); }
}).listen(port, "127.0.0.1");
