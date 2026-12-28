# Erzeugt den QR-Aushang (A4) und liest den Code aus dem fertigen PDF zurück.
import segno, pathlib, subprocess, sys
from playwright.sync_api import sync_playwright
url="https://getim13.github.io/musikwunsch/"; docs=pathlib.Path(__file__).parent.parent/"docs"
qr=segno.make(url,error="q",micro=False).svg_inline(scale=10,border=4,dark="#120b04",light="#ffffff",omitsize=True)
html=f'''<!doctype html><html lang="de"><meta charset="utf-8"><title>Musikwunsch-Aushang</title><style>
@font-face{{font-family:B;font-weight:600;src:url(assets/barlow-600.woff2)}}@font-face{{font-family:B;font-weight:800;font-style:italic;src:url(assets/barlow-800i.woff2)}}
@page{{size:A4;margin:0}}html{{background:#120b04}}*{{box-sizing:border-box;-webkit-print-color-adjust:exact}}body{{margin:0;width:210mm;height:296.5mm;position:relative;overflow:hidden;font:600 9mm/1.2 B;color:#f8e0b9;background:#120b04}}
.bg{{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:46% 50%}}main{{position:relative;height:100%;padding:12mm 14mm 11mm;display:flex;flex-direction:column;align-items:center;text-align:center}}
.ab{{position:absolute;left:78mm;top:86mm;width:54mm;height:44mm;background:radial-gradient(closest-side,rgba(18,11,4,.93) 62%,rgba(18,11,4,0))}}.logo{{width:78mm;filter:drop-shadow(0 1.5mm 3mm rgba(0,0,0,.7))}}h1{{font:italic 800 31mm/.95 B;margin:4mm 0 2mm;text-transform:uppercase;white-space:nowrap}}.qr{{background:#fff;border-radius:5mm;padding:2mm;width:112mm;margin:7mm 0 6mm}}.qr svg{{display:block;width:100%}}
ol{{list-style:none;margin:auto 0 0;padding:5mm 9mm;background:rgba(18,11,4,.9);border-radius:4mm;font-size:8.5mm}}b{{font:italic 800 9mm B;color:#ffb52e}}.s{{margin:0;background:rgba(18,11,4,.9);padding:1mm 5mm;border-radius:2mm}}.u{{font-size:5.5mm;margin:4mm 0 0;background:rgba(18,11,4,.9);padding:1mm 4mm;border-radius:2mm}}</style>
<img class="bg" src="../desktop/aushang-hintergrund.jpg" alt=""><div class="ab"></div><main><img class="logo" src="../desktop/logo-aushang.png" alt="Kastenkeller"><h1>Wünsch dir was!</h1><p class="s">Dein Lied für die Silvesternacht</p><div class="qr">{qr}</div>
<ol><li><b>1</b> Code scannen</li><li><b>2</b> Lied suchen und antippen</li><li><b>3</b> Ab zum DJ, ohne App und Anmeldung</li></ol><p class="u">{url.removeprefix("https://").rstrip("/")}</p></main></html>'''
tmp=docs/"_aushang.html"; tmp.write_text(html); out=docs/"aushang/Musikwunsch-Aushang-A4.pdf"
with sync_playwright() as p:
    b=p.chromium.launch(); g=b.new_page(); g.goto(tmp.as_uri()); g.evaluate("document.fonts.ready"); g.pdf(path=str(out),prefer_css_page_size=True,print_background=True,page_ranges="1"); b.close()
tmp.unlink(); png=sys.argv[1]; subprocess.run(["pdftoppm","-r","70","-png","-singlefile",str(out),png.removesuffix(".png")],check=True)
import cv2; got=cv2.QRCodeDetector().detectAndDecode(cv2.imread(png))[0]; assert got==url,got
print("QR liest:",got); print(subprocess.run(["pdfinfo",str(out)],capture_output=True,text=True).stdout.split("Pages:")[1][:120])
