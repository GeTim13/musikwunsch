"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("MW_SERATO", { on: (cb) => ipcRenderer.on("serato", (_e, state) => cb(state)), lookup: (wishes) => ipcRenderer.invoke("lookup", wishes) });
