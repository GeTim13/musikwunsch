// Spotify-Suche. Die Zugangsdaten liegen nur hier auf dem Server.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

export function createHandler({ env, fetch, now = Date.now }) {
  let token = null;
  const cache = new Map();

  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

  async function getToken(fresh) {
    if (!fresh && token && token.until > now()) return token.value;
    const read = (name) => (env(name) ?? "").trim(); // beim Kopieren rutscht leicht ein Leerzeichen mit
    const id = read("SPOTIFY_CLIENT_ID"), secret = read("SPOTIFY_CLIENT_SECRET"), refresh = read("SPOTIFY_REFRESH_TOKEN");
    if (!id || !secret) throw new Error("Spotify-Zugangsdaten fehlen");
    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { Authorization: "Basic " + btoa(id + ":" + secret), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(refresh ? { grant_type: "refresh_token", refresh_token: refresh } : { grant_type: "client_credentials" }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      // Nur Fehlergrund und Form der Werte, nie die Werte selbst.
      const reason = (await res.json().catch(() => ({}))).error;
      const form = (v) => (/^[0-9a-f]{32}$/.test(v) ? "ok" : v.length + " Zeichen statt 32");
      throw new Error(`Spotify-Anmeldung: ${res.status} ${reason}, ID ${form(id)}, Secret ${form(secret)}, gleich: ${id === secret}`);
    }
    const data = await res.json();
    token = { value: data.access_token, until: now() + (data.expires_in - 60) * 1000 };
    return token.value;
  }

  async function search(q, fresh = false) {
    const url = "https://api.spotify.com/v1/search?" + new URLSearchParams({ q, type: "track", limit: "10", market: "DE" });
    const res = await fetch(url, {
      headers: { Authorization: "Bearer " + (await getToken(fresh)) },
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 401 && !fresh) return search(q, true);
    if (!res.ok) throw new Error("Spotify-Suche: " + res.status + " " + (await res.text()).slice(0, 200));
    const data = await res.json();
    const seen = new Set();
    return (data.tracks?.items ?? []).filter(Boolean).slice(0, 10).map((t) => {
      const images = t.album?.images ?? [];
      return {
        id: t.id,
        title: t.name,
        artist: (t.artists ?? []).map((a) => a.name).join(", "),
        dur: t.duration_ms ? Math.round(t.duration_ms / 1000) : null,
        // kleinstes Bild, das auf dem Handy noch scharf ist
        cover: ([...images].reverse().find((i) => i.width >= 150) ?? images[0])?.url ?? null,
      };
    }).filter((t) => {
      // Dasselbe Lied von mehreren Alben nur einmal zeigen
      const key = (t.title.replace(/\s+-\s+[^-]*remaster[^-]*$/i, "") + "|" + t.artist).toLowerCase();
      return !seen.has(key) && seen.add(key);
    });
  }

  return async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 80);
    if (q.length < 2) return json({ tracks: [] });
    const hit = cache.get(q);
    if (hit && hit.until > now()) return json({ tracks: hit.tracks });
    try {
      const tracks = await search(q);
      if (cache.size > 500) cache.clear();
      cache.set(q, { tracks, until: now() + 3600_000 });
      return json({ tracks });
    } catch (e) {
      console.error(String(e));
      return json({ error: "spotify" }, 502);
    }
  };
}
