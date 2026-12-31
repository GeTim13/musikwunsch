"use strict";
// Baut eine kleine Excel-Datei (.xlsx) direkt im Programm, ohne Zusatzpaket und ohne Internet.
(() => {
  const enc = new TextEncoder();
  const esc = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${esc(target)}"${ext ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;

  function crc32(data) {
    let c = -1;
    for (const b of data) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); }
    return (c ^ -1) >>> 0;
  }

  // ZIP ohne Kompression
  function zip(files) {
    const parts = [], central = [];
    let offset = 0;
    for (const [name, text] of files) {
      const n = enc.encode(name), d = enc.encode(text), crc = crc32(d);
      const h = new DataView(new ArrayBuffer(26));
      [[0, 20], [2, 0x800], [4, 0], [6, 0], [8, 0x21]].forEach(([o, v]) => h.setUint16(o, v, true));
      h.setUint32(10, crc, true); h.setUint32(14, d.length, true); h.setUint32(18, d.length, true); h.setUint16(22, n.length, true);
      parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), new Uint8Array(h.buffer), n, d);
      const tail = new DataView(new ArrayBuffer(14));
      tail.setUint32(10, offset, true);
      central.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), new Uint8Array(h.buffer), new Uint8Array(tail.buffer), n);
      offset += 30 + n.length + d.length;
    }
    const size = central.reduce((s, p) => s + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, size, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  // Excel zählt Tage seit 1899-12-30, in Ortszeit
  const serial = (iso) => { const d = new Date(iso); return (d.getTime() - d.getTimezoneOffset() * 60000) / 86400000 + 25569; };

  window.playedSheet = (entries, info) => {
    const text = (ref, v, s = 0) => `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    const links = [];
    const rows = entries.map((e, i) => {
      const r = i + 2;
      const link = e.spotify_id ? "https://open.spotify.com/track/" + e.spotify_id : "";
      if (link) links.push([`F${r}`, `rId${links.length + 1}`, link]);
      return `<row r="${r}"><c r="A${r}"><v>${i + 1}</v></c><c r="B${r}" s="2"><v>${serial(e.played_at)}</v></c>${text("C" + r, e.title)}${text("D" + r, e.artist)}<c r="E${r}"><v>${e.count}</v></c>${text("F" + r, link, link ? 3 : 0)}</row>`;
    });
    const header = ["Nr.", "Gespielt um", "Titel", "Interpret", "Gewünscht", "Spotify"].map((t, i) => text("ABCDEF"[i] + "1", t, 1)).join("");
    const cols = [6, 18, 42, 36, 10, 56].map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
    const sheet = `${HEAD}<worksheet ${NS}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData><row r="1">${header}</row>${rows.join("")}</sheetData>${links.length ? `<hyperlinks>${links.map(([ref, id]) => `<hyperlink ref="${ref}" r:id="${id}"/>`).join("")}</hyperlinks>` : ""}</worksheet>`;
    let row = 0;
    const line = (style, ...cells) => { row++; return `<row r="${row}">${cells.map((v, i) => { const ref = "ABC"[i] + row; return typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : text(ref, v ?? "", style); }).join("")}</row>`; };
    const s = info?.stats, hour = (iso) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    const numbers = s && [
      line(1, info.party_at ? "Statistik der Party" : "Statistik aus dem Probelauf", "Wert"),
      line(0, "Wünsche", s.wuensche), line(0, "Handys", s.handys), line(0, "Lieder gespielt", s.gespielt), line(0, "Wunschlieder", s.lieder), line(0, "davon gespielt", s.erfuellt),
      line(0, "davon abgelehnt", s.abgelehnt), line(0, "davon offen", s.offen), line(0, "Typische Wartezeit in Minuten", s.warten ?? "–"),
      line(0), line(1, "Top-Lieder", "Wünsche", "Interpret"), ...s.top_lieder.map((t) => line(0, t.title, t.n, t.artist)),
      line(0), line(1, "Top-Interpreten", "Wünsche"), ...s.top_interpreten.map((t) => line(0, t.artist, t.n)),
      line(0), line(1, "Wünsche ab", "Anzahl"), ...s.stunden.map((h) => line(0, hour(h.ab) + " Uhr", h.n)),
    ].join("");
    const second = numbers && `${HEAD}<worksheet ${NS}><cols><col min="1" max="1" width="42" customWidth="1"/><col min="2" max="2" width="12" customWidth="1"/><col min="3" max="3" width="36" customWidth="1"/></cols><sheetData>${numbers}</sheetData></worksheet>`;
    const styles = `${HEAD}<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy\\ hh:mm"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFB52E"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf fontId="2" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Standard" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    const type = (part, t) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${t}+xml"/>`;
    return zip([
      ["[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type("/xl/workbook.xml", "sheet.main")}${type("/xl/worksheets/sheet1.xml", "worksheet")}${second ? type("/xl/worksheets/sheet2.xml", "worksheet") : ""}${type("/xl/styles.xml", "styles")}</Types>`],
      ["_rels/.rels", rels([["rId1", "officeDocument", "xl/workbook.xml"]])],
      ["xl/workbook.xml", `${HEAD}<workbook ${NS}><sheets><sheet name="Gespielt" sheetId="1" r:id="rId1"/>${second ? '<sheet name="Statistik" sheetId="2" r:id="rId3"/>' : ""}</sheets></workbook>`],
      ["xl/_rels/workbook.xml.rels", rels([["rId1", "worksheet", "worksheets/sheet1.xml"], ["rId2", "styles", "styles.xml"], ...(second ? [["rId3", "worksheet", "worksheets/sheet2.xml"]] : [])])],
      ["xl/styles.xml", styles],
      ["xl/worksheets/sheet1.xml", sheet],
      ...(second ? [["xl/worksheets/sheet2.xml", second]] : []),
      ...(links.length ? [["xl/worksheets/_rels/sheet1.xml.rels", rels(links.map(([, id, url]) => [id, "hyperlink", url, true]))]] : []),
    ]);
  };
})();
