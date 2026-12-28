# Serato (nachgestellt), Playlist und "Jetzt läuft" im echten Browser. Vorher tests/start.sh und tests/server.mjs starten.
import subprocess, sys, time, json, urllib.request
from playwright.sync_api import sync_playwright, expect
U="http://127.0.0.1:8130"; OUT=sys.argv[1]
sql=lambda s: subprocess.run(["psql","-h","127.0.0.1","-p","5544","-U","postgres","-tAc",s],check=True,capture_output=True,text=True).stdout.strip()
get=lambda p: json.loads(urllib.request.urlopen(U+p).read())
sql("select mw_reset()"); sql("update mw_settings set reset_at=null"); sql("select mw_set_pin('271828')"); sql("update mw_spotify set refresh_token=null,playlist_id=null,locked_until=null")
sid=lambda i: str(i).rjust(22,"A")
with sync_playwright() as p:
    b=p.chromium.launch(); errs=[]
    def neu(w,h):
        c=b.new_context(viewport={"width":w,"height":h},locale="de-DE",timezone_id="Europe/Berlin"); c.route("https://i.scdn.co/**",lambda r:r.fulfill(content_type="image/svg+xml",body='<svg xmlns="http://www.w3.org/2000/svg"/>')); g=c.new_page()
        g.on("pageerror",lambda e:errs.append(str(e))); g.on("console",lambda m:errs.append(m.text) if m.type=="error" and "net::" not in m.text else None); return g
    g=neu(390,844); g.goto(U+"/"); g.fill("#suche","levels"); g.get_by_role("button",name="Levels").click(); g.click("#senden"); expect(g.locator("#fertig")).to_be_visible(); expect(g.locator("#laeuft")).to_be_hidden()
    for i,t,a in [(3,"Mr. Brightside","The Killers"),(5,"99 Luftballons","Nena"),(8,"Angels","Robbie Williams")]: sql(f"select mw_wish(gen_random_uuid(),'{sid(i)}','{t}','{a}',null,'')")
    dj=neu(1280,844); dj.add_init_script("window.MW_SERATO={on:(cb)=>{window.serato=cb},lookup:async(w)=>w.map(x=>({id:x.id,info:({'Levels':{bpm:126,key:'C#m',dur:199,m:{t:'Titanium',a:'David Guetta',b:126}},'99 Luftballons':{bpm:96,key:'E',dur:233,m:null},'Mr. Brightside':{bpm:148,key:'C#',dur:222,m:{t:'Lotusblume',a:'Tobee',b:140}}})[x.title]??{}}))}"); dj.goto(U+"/dj.html"); dj.fill("#pin","271828"); dj.keyboard.press("Enter"); expect(dj.locator("li")).to_have_count(4)
    # Spotify verbinden: Anmeldeseite öffnet sich, Rückkehr über die Gäste-Seite
    dj.context.route("https://accounts.spotify.com/**",lambda r:r.fulfill(body="Spotify"))
    with dj.context.expect_page() as pg: dj.click("#playlist")
    q=pg.value.url.split("state=")[1].split("&")[0]; g2=neu(390,700); g2.goto(U+"/?code=abc&state="+q); expect(g2.locator("#stand")).to_contain_text("Verbunden!"); assert "code" not in g2.url
    g2.goto(U+"/?code=abc&state="+q); expect(g2.locator("#stand")).to_contain_text("abgelaufen"); expect(dj.locator("#playlist")).to_have_text("Playlist 0",timeout=6000)
    zeile=lambda t: dj.locator("li",has_text=t); tab=lambda n: dj.locator("#tabs button",has_text=n).click()
    def liste(want):
        for _ in range(60):
            have=[x[-1] for x in next(iter(get("/spotify-stand").values()),[])]
            if have==want: return
            time.sleep(.2)
        raise AssertionError((have,want))
    zeile("Levels").get_by_role("button",name="Kommt noch").click(); zeile("99 Luft").get_by_role("button",name="Kommt noch").click(); liste(["6","5"]); expect(dj.locator("#playlist")).to_have_text("Playlist 2")
    # Reihenfolge ziehen: die Playlist zieht mit
    tab("Kommt noch"); dj.get_by_role("button",name="Neueste").click(); liste(["5","6"]); dj.locator("li").nth(1).drag_to(dj.locator("li").nth(0),target_position={"x":400,"y":8}); expect(dj.locator("li .titel").nth(0)).to_have_text("Levels"); t=time.time(); liste(["6","5"]); print("Reihenfolge in der Playlist nach %.1f s"%(time.time()-t)); tab("Offen")
    now=int(time.time()*1000)
    songs=[dict(key="1",at=now-400000,title="Freed from Desire",artist="Gala",spotify_id=None),dict(key="2",at=now-35000,title="Levels (Radio Edit)",artist="AVICII",spotify_id=None),dict(key="3",at=now-31000,title="Angels (Party Remix)",artist="DJ X",spotify_id=None)]
    dj.evaluate("s=>window.serato(s)",dict(state="offen",version=1,plays=songs,now=dict(key="2",title="Levels (Radio Edit)",artist="AVICII",left=200,start=now//1000-35,bpm=126,tone="C#m",len=199))); t=time.time()
    expect(dj.locator("#tabs")).to_have_text("Offen 2Kommt noch 1Gespielt 1Nein 0",timeout=8000); expect(dj.locator("#laeuft")).to_have_text("Levels (Radio Edit)AVICII"); expect(dj.locator("#laeuft-info")).to_contain_text("126 BPMnoch 2:"); expect(zeile("Brightside").locator(".bpm")).to_have_text("148+22"); expect(zeile("Brightside")).to_contain_text("Lotusblume140 BPM · Tobee"); expect(zeile("Angels").locator(".dauer")).to_have_text("3:28",timeout=8000); dj.get_by_role("button",name="BPM",exact=True).click(); expect(dj.locator("li .titel").nth(0)).to_have_text("Mr. Brightside"); liste(["5"]); print("abgehakt und aus der Playlist nach %.1f s"%(time.time()-t))
    expect(dj.locator(".frage")).to_contain_text("„Angels (Party Remix)“ von DJ X. War das der Wunsch „Angels“ von Robbie Williams?"); dj.screenshot(path=OUT+"/dj-serato.png")
    expect(g.locator("#laeuft")).to_have_text("Jetzt läuft: Levels (Radio Edit) · AVICII",timeout=12000); expect(g.locator("#meldung")).to_contain_text("„Levels“ lief gerade!",timeout=25000); g.screenshot(path=OUT+"/gast-laeuft.png")
    dj.click("#zeigen"); expect(g.locator("#laeuft")).to_be_hidden(timeout=12000); expect(dj.locator("#zeigen")).to_have_text("Für Gäste aus"); dj.click("#zeigen")
    dj.locator(".frage").get_by_role("button",name="Ja").click(); expect(dj.locator(".frage")).to_have_count(0); expect(dj.locator("#tabs")).to_contain_text("Gespielt 2")
    tab("Offen"); zeile("Brightside").get_by_role("button",name="Gespielt").click(); dj.wait_for_timeout(2500)
    with dj.expect_download() as dl: dj.click("#export")
    dl.value.save_as(OUT+"/abend.xlsx"); import openpyxl; R=[[c.value for c in r] for r in openpyxl.load_workbook(OUT+"/abend.xlsx").active.iter_rows()]; [print(r) for r in R]
    assert [(r[2],r[4]) for r in R]==[("Titel","Gewünscht"),("Freed from Desire",0),("Levels (Radio Edit)",1),("Angels (Party Remix)",1),("Mr. Brightside",1)]
    dj.reload(); expect(dj.locator("#tabs")).to_contain_text("Gespielt 3"); assert sql("select count(*) from mw_plays")=="3"
    for w in (1920,1440,1280,1100): dj.set_viewport_size({"width":w,"height":900}); assert dj.evaluate("document.documentElement.scrollWidth")<=w; assert dj.evaluate("[...document.querySelectorAll('.dj li *')].every(e=>e.scrollWidth<=e.clientWidth+1||getComputedStyle(e).display=='inline'||e.clientWidth==0)"),w
    dj.set_viewport_size({"width":390,"height":844}); assert dj.evaluate("document.documentElement.scrollWidth")<=390; dj.screenshot(path=OUT+"/dj-serato-handy.png"); print("Fehler in der Konsole:",errs or "keine")
