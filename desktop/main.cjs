// Minimal Electron shell for Konvo (not installed yet: `npm i -D electron` in this folder).
// Loads the hosted web app, or a local build with KONVO_LOCAL=1. Hardened defaults:
// no Node in the page, context isolation on, sandboxed, external links open in the browser.
const { app, BrowserWindow, shell } = require("electron");
const path = require("node:path");

const APP_URL = process.env.KONVO_URL || "http://localhost:8080";

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600, title: "Konvo",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(APP_URL) && !url.startsWith("file://")) { e.preventDefault(); shell.openExternal(url); }
  });
  if (process.env.KONVO_LOCAL) win.loadFile(path.join(__dirname, "../web/dist/index.html"));
  else win.loadURL(APP_URL);
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
