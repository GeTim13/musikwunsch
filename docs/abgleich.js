"use strict";
// Findet zu einem gespielten Lied den passenden Wunsch.
// sure: gleicher Titel und Interpret, auch als Radio Edit oder Extended. Sonst fragt das Programm nach (Remix, Cover, live).
(() => {
  const HARMLESS = /\b(radio|single|album|extended|original|official|full|long|short|club|clean|explicit|main)\s+(version|edit|mix|video|audio|cut)\b|\b(digital(ly)?\s+)?re-?master(ed)?(\s+version)?\b|\b(official|lyrics?|video|audio|hq|hd|explicit|clean|extended|mono|stereo|original|album|single|radio|version)\b|\b(19|20)\d\d\b/g;
  const VARIANT = /\b(remix|rmx|mix|edit|bootleg|mash-?up|live|cover|acoustic|akustik|unplugged|karaoke|instrumental|vip|sped|slowed|nightcore|demo|reprise|rework|hardstyle|dub|medley)\b/;
  const plain = (s) => String(s ?? "").toLowerCase().replace(/ß/g, "ss").normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’'`´]/g, "");
  const words = (s) => plain(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

  function parse(title) {
    const extras = [];
    let base = plain(title).replace(/[([{]([^)\]}]*)[)\]}]/g, (_, x) => { extras.push(x); return " "; });
    base = base.replace(/\s(feat|ft|featuring)\b.*$/, "");
    const [first, ...rest] = base.split(/\s+[-–—]\s+/);
    extras.push(...rest);
    const variants = [], other = [];
    for (const x of extras) {
      if (/^\s*(feat|ft|featuring|with|mit)\b/.test(x)) continue;
      const left = words(x.replace(HARMLESS, " "));
      if (left) (VARIANT.test(left) ? variants : other).push(left);
    }
    return { base: words(first), variants: variants.sort().join("|"), other: other.sort().join("|") };
  }
  const artists = (s) => plain(s).split(/[,;/&+]|\s(?:x|vs|feat|ft|featuring|with|und|and|mit)\b\.?/).map((a) => words(a).replace(/^(the|die|der|das)\s/, "")).filter((a) => a && a !== "the");

  function compare(play, wish) {
    if (play.spotify_id && play.spotify_id === wish.spotify_id) return "sure";
    const p = parse(play.title), w = parse(wish.title);
    if (!p.base || p.base !== w.base) return null;
    const known = artists(wish.artist), same = artists(play.artist).some((a) => known.includes(a));
    return same && p.variants === w.variants && (!p.other || !w.other || p.other === w.other) ? "sure" : "ask";
  }

  // play.at: Beginn in Millisekunden. taken: Wünsche, die schon einem gespielten Lied zugeordnet sind.
  function find(play, entries, taken = new Set()) {
    const RANK = { spaeter: 0, offen: 1, nein: 2, gespielt: 3 };
    let ask = null;
    for (const e of [...entries].sort((a, b) => RANK[a.status] - RANK[b.status])) {
      // Wer sich ein Lied erst wünscht, nachdem es lief, bekommt es nicht abgehakt.
      if (taken.has(e.id) || new Date(e.created_at) > play.at + 45_000) continue;
      if (e.status === "gespielt" && Math.abs(new Date(e.played_at) - play.at) > 15 * 60_000) continue;
      const r = compare(play, e);
      if (r === "sure") return { id: e.id, sure: true };
      if (r === "ask" && !ask && (e.status === "offen" || e.status === "spaeter")) ask = { id: e.id, sure: false };
    }
    return ask;
  }
  globalThis.MW_ABGLEICH = { compare, find, base: (title) => parse(title).base };
})();
