// Hält die Spotify-Playlist "Kastenkeller Wünsche" aktuell. Zugangsdaten und Anmeldung bleiben auf dem Server.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const REDIRECT = "https://getim13.github.io/musikwunsch/";
const API = "https://api.spotify.com/v1";

// Kürzeste Folge von Verschiebungen, bis die gewünschten Lieder in der richtigen Reihenfolge stehen.
// Fremde Lieder behalten ihren Platz. Ergebnis: [von, vor] wie bei Spotify (range_start, insert_before).
export function moves(uris, want) {
  const items = uris.map((uri) => ({ uri })), wanted = new Set(want);
  const first = new Map();
  for (const i of items) if (wanted.has(i.uri) && !first.has(i.uri)) first.set(i.uri, i);
  const sorted = want.map((u) => first.get(u)).filter(Boolean), movable = new Set(sorted);
  const target = items.map((i) => (movable.has(i) ? sorted.shift() : i));
  const out = [];
  for (let i = 0; i < items.length; i++) {
    while (items[i] !== target[i]) {
      const down = items[i + 1] === target[i]; // ein Lied wandert nach unten: ein Schritt statt vieler
      const from = down ? i : items.indexOf(target[i]), to = down ? target.indexOf(items[i]) : i;
      items.splice(to, 0, items.splice(from, 1)[0]);
      out.push([from, down ? to + 1 : to]);
    }
  }
  return out;
}

export function createHandler({ env, fetch }) {
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  const read = (name) => (env(name) ?? "").trim();

  async function db(fn, args) {
    const key = read("SUPABASE_SERVICE_ROLE_KEY");
    const res = await fetch(`${read("SUPABASE_URL")}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json", ...(key.startsWith("eyJ") ? { Authorization: "Bearer " + key } : {}) },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Datenbank ${fn}: ${res.status}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  async function auth(params) {
    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { Authorization: "Basic " + btoa(read("SPOTIFY_CLIENT_ID") + ":" + read("SPOTIFY_CLIENT_SECRET")), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(`Spotify-Anmeldung: ${res.status} ${data.error}`), { reason: data.error });
    return data;
  }

  async function sync(token, order) {
    const plan = await db("mw_sp_plan", { p_token: token });
    if (!plan.ok) return plan;
    try {
      let access;
      try {
        access = await auth({ grant_type: "refresh_token", refresh_token: plan.refresh });
      } catch (e) {
        if (e.reason !== "invalid_grant") throw e;
        await db("mw_sp_token", { p_refresh: null }); // Freigabe abgelaufen oder entzogen: neu verbinden
        return { ok: false, error: "aus" };
      }
      if (access.refresh_token && access.refresh_token !== plan.refresh) await db("mw_sp_token", { p_refresh: access.refresh_token });

      const call = async (method, path, body) => {
        const res = await fetch(API + path, {
          method,
          headers: { Authorization: "Bearer " + access.access_token, "Content-Type": "application/json" },
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) throw Object.assign(new Error(`Spotify ${method} ${path.split("?")[0]}: ${res.status} ${(await res.text()).slice(0, 200)}`), { status: res.status });
        return res.json().catch(() => ({}));
      };

      let id = plan.playlist, ours = new Set(plan.ours);
      let list = [];
      const contents = async () => {
        list = [];
        for (let offset = 0; offset < 1000; offset += 50) {
          const page = await call("GET", `/playlists/${id}/items?limit=50&offset=${offset}`);
          for (const i of page.items ?? []) list.push((i?.item ?? i?.track)?.uri ?? null);
          if (!page.next) return;
        }
      };
      if (id) {
        try { await contents(); } catch (e) { if (e.status !== 404) throw e; id = null; } // Playlist gelöscht
      }
      if (!id) {
        id = (await call("POST", "/me/playlists", { name: "Kastenkeller Wünsche", description: "Musikwünsche, die noch kommen. Gespielte Lieder verschwinden von selbst.", public: false })).id;
        await db("mw_sp_playlist", { p_playlist: id });
        ours = new Set();
        list = [];
      }

      // Was hinein soll, steht in der Datenbank. Die Reihenfolge ist die, die der DJ gerade sieht.
      const rank = new Map(order.map((id, i) => ["spotify:track:" + id, i])), place = (u) => rank.get(u) ?? Infinity;
      const wanted = [...new Set(plan.want)].sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
      const want = new Set(wanted), inside = new Set(list);
      const add = [...want].filter((u) => !inside.has(u));
      const gone = [...ours].filter((u) => !want.has(u));
      const remove = gone.filter((u) => inside.has(u));
      if (add.length) {
        await db("mw_sp_mark", { p_add: add, p_remove: [], p_unlock: false }); // vorher merken: bricht es ab, räumt der nächste Lauf auf
        for (let i = 0; i < add.length; i += 100) await call("POST", `/playlists/${id}/items`, { uris: add.slice(i, i + 100) });
      }
      for (let i = 0; i < remove.length; i += 100) await call("DELETE", `/playlists/${id}/items`, { items: remove.slice(i, i + 100).map((uri) => ({ uri })) });
      if (gone.length) await db("mw_sp_mark", { p_add: [], p_remove: gone, p_unlock: false });

      list = [...list.filter((u) => !remove.includes(u)), ...add];
      const steps = list.length < 1000 ? moves(list, wanted) : [];
      for (const [from, before] of steps) await call("PUT", `/playlists/${id}/items`, { range_start: from, insert_before: before, range_length: 1 });
      return { ok: true, added: add.length, removed: remove.length, moved: steps.length };
    } finally {
      await db("mw_sp_mark", { p_add: [], p_remove: [], p_unlock: true });
    }
  }

  return async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (req.method !== "POST") return json({ ok: false, error: "ungueltig" }, 405);
    try {
      const body = await req.json().catch(() => ({}));
      if (body.action === "start") {
        const state = await db("mw_sp_start", { p_token: String(body.token ?? "") });
        if (!state) return json({ ok: false, error: "pin" });
        return json({ ok: true, url: "https://accounts.spotify.com/authorize?" + new URLSearchParams({
          response_type: "code", client_id: read("SPOTIFY_CLIENT_ID"), redirect_uri: REDIRECT, state,
          scope: "playlist-read-private playlist-modify-private playlist-modify-public",
        }) });
      }
      if (body.action === "finish") {
        if (!(await db("mw_sp_finish", { p_state: String(body.state ?? "") }))) return json({ ok: false, error: "abgelaufen" });
        const data = await auth({ grant_type: "authorization_code", code: String(body.code ?? ""), redirect_uri: REDIRECT });
        await db("mw_sp_token", { p_refresh: data.refresh_token });
        return json({ ok: true });
      }
      if (body.action === "sync") return json(await sync(String(body.token ?? ""), (Array.isArray(body.order) ? body.order : []).slice(0, 1000).map(String)));
      return json({ ok: false, error: "ungueltig" }, 400);
    } catch (e) {
      console.error(String(e));
      return json({ ok: false, error: "spotify" }, 502);
    }
  };
}
