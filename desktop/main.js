"use strict";
const { app, BrowserWindow, Menu } = require("electron");
const path = require("node:path");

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
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.on("before-input-event", (e, input) => { if (input.type === "keyDown" && input.key === "F11") win.setFullScreen(!win.isFullScreen()); });
    win.webContents.session.on("will-download", (_e, item) => item.setSaveDialogOptions({
      title: "Gespielte Lieder speichern", defaultPath: path.join(app.getPath("documents"), item.getFilename()), filters: [{ name: "Excel", extensions: ["xlsx"] }],
    }));
    win.loadFile(path.join(web, "dj.html"));
  });
  app.on("window-all-closed", () => app.quit());
}
