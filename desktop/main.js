"use strict";
const { app, BrowserWindow, Menu, ipcMain, shell } = require("electron");
const path = require("node:path");
const { createWatcher } = require("./serato.js");
const { createLibrary } = require("./library.js");

// Installiert liegt die Oberfläche neben dem Programm, beim Entwickeln im Ordner docs.
const web = app.isPackaged ? path.join(process.resourcesPath, "web") : path.join(__dirname, "..", "docs");

if (!app.requestSingleInstanceLock()) app.quit();
else {
  let win;
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    win = new BrowserWindow({
      width: 1280, height: 844, minWidth: 420, minHeight: 500,
      title: "Musikwünsche", backgroundColor: "#120b04",
      webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
    });
    // Nur Spotify darf nach außen: Anmeldung und Playlist öffnen im normalen Browser.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\/(accounts|open)\.spotify\.com\//.test(url)) shell.openExternal(url);
      return { action: "deny" };
    });
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.on("before-input-event", (e, input) => { if (input.type === "keyDown" && input.key === "F11") win.setFullScreen(!win.isFullScreen()); });
    win.webContents.session.on("will-download", (_e, item) => item.setSaveDialogOptions({
      title: "Gespielte Lieder speichern", defaultPath: path.join(app.getPath("documents"), item.getFilename()), filters: [{ name: "Excel", extensions: ["xlsx"] }],
    }));

    // Alle 3 Sekunden nachsehen, was in Serato läuft
    const local = process.env.LOCALAPPDATA ?? path.join(app.getPath("home"), "AppData", "Local");
    const file = process.env.MW_SERATO ?? path.join(local, "Serato", "Library", "master.sqlite");
    const watch = createWatcher(file);
    require(path.join(web, "abgleich.js"));
    require(path.join(web, "mischen.js"));
    const library = createLibrary(file, globalThis.MW_ABGLEICH, globalThis.MW_MISCHEN);
    ipcMain.handle("lookup", (_e, wishes) => library.lookup(wishes));
    let version = 0, round = 0;
    let lastError = "";
    const timer = setInterval(() => {
      let state;
      try { state = watch(); } catch (e) {
        if (lastError !== e.message) console.error("Serato:", (lastError = e.message));
        state = { state: "fehler", plays: [], now: null };
      }
      // Bibliothek beim Start und dann jede Minute auf Neues prüfen
      if (round++ % 20 === 0) try { version = library.refresh(); } catch (e) { console.error("Serato-Bibliothek:", e.message); }
      win.webContents.send("serato", { ...state, version });
    }, 3000);
    win.on("closed", () => clearInterval(timer));
    win.loadFile(path.join(web, "dj.html"));
  });
  app.on("window-all-closed", () => app.quit());
}
