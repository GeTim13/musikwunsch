# Gast und DJ gleichzeitig im echten Browser. Vorher tests/start.sh und tests/server.mjs starten.
import subprocess, sys, time, urllib.request, base64
from playwright.sync_api import sync_playwright, expect
U="http://127.0.0.1:8130"; OUT=sys.argv[1]
sql=lambda s: subprocess.run(["psql","-h","127.0.0.1","-p","5544","-U","postgres","-tAc",s],check=True,capture_output=True,text=True).stdout.strip()
flag=lambda s: urllib.request.urlopen(U+"/flags?"+s).read()
sql("select mw_reset()"); sql("select mw_set_pin('271828')"); flag("net=1&spotify=1")
def cover(r):
    i=int(r.request.url.split("/c")[1].split("w")[0]); c=["#c98a1b","#7a4a12","#8a6a2c","#4d5a66","#a8431c","#8a7a5a","#5a2c1c","#2f5a4a","#6a3a5a"][i]
    r.fulfill(content_type="image/svg+xml",body=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="{c}"/></svg>')
with sync_playwright() as p:
    b=p.chromium.launch(); errs=[]
    def neu(w,h,m=False):
        c=b.new_context(viewport={"width":w,"height":h},is_mobile=m,has_touch=m,locale="de-DE",timezone_id="Europe/Berlin"); c.route("https://i.scdn.co/**",cover); g=c.new_page()
        g.on("pageerror",lambda e:errs.append(str(e))); g.on("console",lambda m:errs.append(m.text) if m.type=="error" and "net::" not in m.text and "502" not in m.text else None); return g
    dj=neu(1280,844); dj.goto(U+"/dj.html"); dj.screenshot(path=OUT+"/dj-login.png")
    dj.fill("#pin","000000"); dj.keyboard.press("Enter"); expect(dj.locator("#login-fehler")).to_have_text("Falsche PIN.")
    dj.fill("#pin","271828"); dj.keyboard.press("Enter"); expect(dj.locator("#liste")).to_contain_text("Noch keine")
    g=neu(390,844,True); g.goto(U+"/"); t0=time.time()
    calls=lambda: __import__("json").loads(flag(""))["calls"]
    g.locator("#suche").press_sequentially("a"); g.wait_for_timeout(600); assert calls()==0, "Suche schon ab 1 Zeichen"
    g.locator("#suche").press_sequentially("bba",delay=60); expect(g.locator(".lied")).to_have_count(3); assert calls()==2,"nicht verzögert"
    g.screenshot(path=OUT+"/gast-suche.png"); g.get_by_role("button",name="Happy New Year").tap(); g.fill("#gruss","<b>Lisa</b>: Prost Neujahr!"); g.screenshot(path=OUT+"/gast-wahl.png")
    g.tap("#senden"); expect(g.locator("#fertig")).to_be_visible(); print("Gast fertig nach %.1f s (Automat)"%(time.time()-t0)); t=time.time()
    expect(dj.locator("li")).to_contain_text("<b>Lisa</b>: Prost Neujahr!",timeout=5000); print("DJ sieht ihn nach %.1f s"%(time.time()-t)); g.screenshot(path=OUT+"/gast-fertig.png")
    expect(g.locator("#rest")).to_have_text("Noch 4 von 5 Wünschen in dieser Stunde")
    def w(n,title,art,cnt,i):
        for k in range(cnt): sql(f"select mw_wish(gen_random_uuid(),'{str(i).rjust(22,'A')}','{title}','{art}','https://i.scdn.co/image/c{i}w300','{n if k==0 else ''}')")
    w("Jonas","Mr. Brightside","The Killers",5,3); w("Die von der Theke","Freed from Desire","Gala",4,4); w("","Happy New Year","ABBA",6,2); w("Mara: für Papa","99 Luftballons","Nena",3,5); w("","Levels","Avicii",2,6); w("Team Kasten","Major Tom (völlig losgelöst)","Peter Schilling",1,7)
    titles=lambda: dj.locator("li .titel").all_inner_texts(); nums=lambda: dj.locator(".anzahl").all_inner_texts()
    expect(dj.locator("li")).to_have_count(6); assert nums()==["7×","5×","4×","3×","2×","1×"],nums(); dj.screenshot(path=OUT+"/dj.png")
    dj.get_by_role("button",name="Interpret").click(); assert titles()[0]=="Happy New Year" and titles()[1]=="Levels",titles()
    dj.get_by_role("button",name="Neueste").click(); assert titles()[0].startswith("Major"),titles()
    dj.get_by_role("button",name="Anzahl",exact=True).click(); a=titles(); dj.wait_for_timeout(500)
    dj.locator("li").nth(3).drag_to(dj.locator("li").nth(0),target_position={"x":400,"y":10}); assert titles()==[a[3],a[0],a[1],a[2],a[4],a[5]],titles()
    dj.locator("li").nth(0).locator(".runter").focus(); dj.keyboard.press("ArrowDown"); dj.keyboard.press("ArrowDown"); want=[a[0],a[1],a[3],a[2],a[4],a[5]]; assert titles()==want,titles()
    dj.wait_for_timeout(2600); assert titles()==want; dj.reload(); expect(dj.locator("li")).to_have_count(6); assert titles()==want,"nach Neustart"
    dj.locator("li").nth(0).get_by_role("button",name="Gespielt").click(); dj.locator("li").nth(0).get_by_role("button",name="Kommt noch").click()
    expect(dj.locator("#tabs")).to_have_text("Offen 4Kommt noch 1Gespielt 1Nein 0"); dj.get_by_role("button",name="Gespielt 1").click(); dj.get_by_role("button",name="Rückgängig").click(); expect(dj.locator("#tabs")).to_have_text("Offen 5Kommt noch 1Gespielt 0Nein 0")
    dj.get_by_role("button",name="Offen 5").click(); dj.wait_for_timeout(500)
    flag("net=0"); expect(dj.locator("#offline")).to_be_visible(timeout=6000); assert dj.locator("li").count()==5; dj.screenshot(path=OUT+"/dj-offline.png")
    w("nach Ausfall","Angels","Robbie Williams",1,8); flag("net=1"); expect(dj.locator("li")).to_have_count(6,timeout=6000); expect(dj.locator("#offline")).to_be_hidden()
    # Stand beim Gast: der eigene Wunsch ist Happy New Year
    tab=lambda n: dj.locator("#tabs button",has_text=n).click()
    zeile=lambda t: dj.locator("li",has_text=t)
    zeile("Happy New Year").get_by_role("button",name="Kommt noch").click()
    expect(g.locator("#meldung")).to_contain_text("kommt noch!",timeout=25000); expect(g.locator("#meine")).to_contain_text("Kommt noch!"); g.wait_for_timeout(300); g.screenshot(path=OUT+"/gast-kommt.png")
    g.tap("#meldung"); g.reload(); expect(g.locator("#meine")).to_contain_text("Kommt noch!"); expect(g.locator("#meldung")).to_be_hidden()
    tab("Kommt noch"); zeile("Happy New Year").get_by_role("button",name="Nein").click()
    expect(g.locator("#meldung")).to_contain_text("leider nicht",timeout=25000); g.screenshot(path=OUT+"/gast-nein.png"); g.tap("#meldung")
    tab("Nein"); zeile("Happy New Year").get_by_role("button",name="Rückgängig").click(); tab("Offen")
    assert dj.locator("#export").is_disabled()
    for n in ["Levels","Happy New Year"]: zeile(n).get_by_role("button",name="Gespielt").click(); dj.wait_for_timeout(700)
    tab("Gespielt"); dj.screenshot(path=OUT+"/dj-gespielt.png")
    with dj.expect_download() as dl: dj.click("#export")
    dl.value.save_as(OUT+"/export.xlsx"); print("Datei:",dl.value.suggested_filename)
    import openpyxl; ws=openpyxl.load_workbook(OUT+"/export.xlsx").active; R=[[c.value for c in r] for r in ws.iter_rows()]; [print(r) for r in R]
    assert [r[2] for r in R[1:]]==["Levels","Happy New Year"] and [r[4] for r in R[1:]]==[2,7] and ws["F2"].hyperlink.target.startswith("https://open.spotify.com/track/") and "Lisa" not in str(R)
    expect(g.locator("#meldung")).to_contain_text("lief gerade",timeout=25000); g.screenshot(path=OUT+"/gast-lief.png")
    for n in ["Levels","Happy New Year"]: zeile(n).get_by_role("button",name="Rückgängig").click(); dj.wait_for_timeout(700)
    tab("Offen"); expect(dj.locator("li")).to_have_count(6)
    dj.click("#pause"); expect(dj.locator("#pausiert")).to_be_visible(); g.reload(); expect(g.locator("#hinweis")).to_contain_text("keine Wünsche"); expect(g.locator("#formular")).to_be_hidden(); dj.click("#pause"); dj.wait_for_timeout(400)
    flag("spotify=0"); g.reload(); g.fill("#suche","skandal"); expect(g.locator("#freitext")).to_be_visible(); g.fill("#ft-titel","Skandal im Sperrbezirk"); g.fill("#ft-interpret","Spider Murphy Gang"); g.screenshot(path=OUT+"/gast-freitext.png",full_page=True); g.tap("#senden"); expect(g.locator("#fertig")).to_be_visible(); flag("spotify=1")
    for q,n in [("levels","Levels"),("gala","Freed"),("nena","99")]:
        g.tap("#nochmal"); g.fill("#suche",q); g.get_by_role("button",name=n).tap(); g.tap("#senden"); expect(g.locator("#fertig")).to_be_visible()
    expect(g.locator("#hinweis")).to_contain_text("verbraucht"); expect(g.locator("#nochmal")).to_be_hidden(); g.screenshot(path=OUT+"/gast-limit.png")
    # Statistik, Reset mit Bestätigung, Party starten und beenden
    zeile("Levels").get_by_role("button",name="Gespielt").click(); dj.wait_for_timeout(500)
    dj.click("#statistik"); expect(dj.locator("#zahlen")).to_contain_text("Vorschau aus dem Probelauf"); expect(dj.locator("#zahlen")).to_contain_text("Happy New Year"); expect(dj.locator("#sortieren")).to_be_hidden(); dj.wait_for_timeout(300); dj.screenshot(path=OUT+"/dj-zahlen.png",full_page=True)
    dj.set_viewport_size({"width":390,"height":844}); assert dj.evaluate("document.documentElement.scrollWidth")<=390; dj.screenshot(path=OUT+"/dj-zahlen-handy.png",full_page=True); dj.set_viewport_size({"width":1280,"height":844})
    with dj.expect_download() as dl: dj.click("#export")
    dl.value.save_as(OUT+"/export2.xlsx"); wb=openpyxl.load_workbook(OUT+"/export2.xlsx"); assert wb.sheetnames==["Gespielt","Statistik"]; [print([c.value for c in r]) for r in wb["Statistik"].iter_rows()]
    tab("Offen"); vorher=dj.locator("li").count(); assert vorher>3
    dj.click("#reset"); expect(dj.locator("#frage")).to_contain_text("nicht rückgängig"); dj.screenshot(path=OUT+"/dj-reset.png"); dj.click("#frage-nein"); expect(dj.locator("#frage")).to_be_hidden(); dj.wait_for_timeout(2300); assert dj.locator("li").count()==vorher,"Abbrechen löscht"
    dj.set_viewport_size({"width":390,"height":844}); dj.screenshot(path=OUT+"/dj-handy.png")
    assert dj.evaluate("document.documentElement.scrollWidth")<=390; dj.set_viewport_size({"width":1280,"height":844})
    dj.click("#reset"); dj.click("#frage-ja"); expect(dj.locator("#liste")).to_contain_text("Noch keine"); g.reload(); expect(g.locator("#rest")).to_have_text("Noch 5 von 5 Wünschen in dieser Stunde"); expect(g.locator("body")).not_to_contain_text("Deine Wünsche",use_inner_text=True)
    w("","Levels","Avicii",1,6); expect(dj.locator("li")).to_have_count(1); dj.click("#starten"); dj.click("#frage-ja"); expect(dj.locator("#probe")).to_be_hidden(); expect(dj.locator("#liste")).to_contain_text("Noch keine")
    w("","Levels","Avicii",2,6); expect(dj.locator("li")).to_have_count(1); dj.screenshot(path=OUT+"/dj-party.png"); dj.click("#statistik"); expect(dj.locator("#zahlen")).to_contain_text("Party läuft seit")
    dj.get_by_role("button",name="Party beenden").click(); dj.fill("#frage-pin input","000000"); dj.keyboard.press("Enter"); expect(dj.locator("#frage-fehler")).to_have_text("Falsche PIN."); dj.fill("#frage-pin input","271828"); dj.keyboard.press("Enter"); expect(dj.locator("#probe")).to_be_visible(); expect(dj.locator("#zahlen .wahl")).to_contain_text("Probelauf")
    print("Fehler in der Konsole:",errs or "keine")
