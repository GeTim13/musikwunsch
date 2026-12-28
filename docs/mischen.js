"use strict";
// Passt ein Lied zum anderen? Verglichen werden Tempo und (nur im Hintergrund) Tonart.
(() => {
  const FLAT = { DB: "C#", EB: "D#", GB: "F#", AB: "G#", BB: "A#", CB: "B", FB: "E" };
  const FIFTHS = ["C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#", "F"];
  // Tonart als Platz im Quintenzirkel (0 bis 11) und Dur oder Moll. Kennt "Ebm", "F#" und "8A".
  function wheel(key) {
    const s = String(key ?? "").trim();
    let m = /^(\d{1,2})([ABab])$/.exec(s);
    if (m) return { n: (Number(m[1]) + 4) % 12, minor: m[2].toUpperCase() === "A" };
    m = /^([A-Ga-g][#b]?)\s*(m|min)?/.exec(s);
    if (!m) return null;
    const name = m[1].toUpperCase(), i = FIFTHS.indexOf(FLAT[name] ?? name);
    return i < 0 ? null : { n: m[2] ? (i + 9) % 12 : i, minor: Boolean(m[2]) };
  }
  function keyFits(a, b) {
    const x = wheel(a), y = wheel(b);
    if (!x || !y) return false;
    const d = (x.n - y.n + 12) % 12;
    return d === 0 || (x.minor === y.minor && (d === 1 || d === 11));
  }
  // 0 = passt nicht, 1 = Tempo oder Tonart, 2 = beides
  function fit(a, b) {
    if (!a?.bpm || !b?.bpm) return { fit: 0, diff: null, tempo: false };
    const diff = Math.round(a.bpm) - Math.round(b.bpm), tempo = Math.abs(a.bpm - b.bpm) / b.bpm <= 0.06;
    return { fit: Number(tempo) + Number(keyFits(a.key, b.key)), diff, tempo };
  }
  globalThis.MW_MISCHEN = { wheel, keyFits, fit };
})();
