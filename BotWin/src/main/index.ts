// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The app's main process: one window (hidden title bar with Windows' own caption buttons in the
// 52 px top row, like the Mac's traffic lights), a tray icon that keeps the app and its agent
// around when the window is closed, the bots-app:// links and .bots files, notifications, and the
// menu shortcuts (sent to the page, which owns all the actions).

import { installation } from "./installation.ts";
import { originalDir } from "./paths.ts";
import { DEFAULT_CENTRAL } from "./centralClient.ts";
import { prepareLocal } from "./botd.ts";
import { dialog, app, BrowserWindow, Menu, Notification, Tray, nativeImage, nativeTheme, powerMonitor, screen, session, shell, systemPreferences } from "electron";
import { join } from "node:path";
import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
// First: in development's demo mode (BOTS_DEMO=1) the data folder and profile move to a temporary one before anything reads them.
import { DEMO } from "./features/demo.ts";
import { installIpc, handle, emit, setEventTarget } from "./ipc.ts";
import { IS_MAC, IS_WINDOWS, resources } from "./paths.ts";
import { releaseAllTakeovers } from "./files.ts";
import { refreshAgentIfNeeded } from "./botd.ts";
import { refreshVoiceIfInstalled } from "./features/setup.ts";
import { SIDE_FRAME, sideWindowOptions, adoptSideWindow } from "./features/sideNotch.ts";
// Every file in features/ registers its own IPC handlers (setup, oauth, computer, voice, updater…).
import.meta.glob("./features/*.ts", { eager: true });
// A failure in one feature (a program that won't start, a file it can't read) goes to the log, not to
// Electron's error box that stops the whole app before the window opens (Pessoa3, 26/10).
process.on("uncaughtException", (e) => console.error("main:", e));
process.on("unhandledRejection", (e) => console.error("main:", e));

const here = fileURLToPath(new URL(".", import.meta.url));

const APP_ID = "app.bots.windows";
const PROTOCOL = "bots-app";
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
/** The tray's small window (MenuBarPanel on the Mac): rendered by the main page into a child window. */
let trayWin: BrowserWindow | null = null;
let trayPanelOn = true;
let trayHiddenAt = 0;
let quitting = false;
/** Links and .bots files that arrive before the page is ready. */
const pendingOpen: string[] = [];

if (IS_WINDOWS) app.setAppUserModelId(APP_ID);
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

// bots-app:// links open this app (in development the protocol points at electron + this folder).
// On a Mac (developing this app there), bots-app:// belongs to the Mac app: don't take it over.
if (process.platform !== "darwin") {
  if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [join(process.cwd(), process.argv[1])]);
  else app.setAsDefaultProtocolClient(PROTOCOL);
}

const opensFromArgv = (argv: string[]) => argv.filter((a) => a.startsWith(`${PROTOCOL}://`) || /\.bots$/i.test(a));

function deliver(urls: string[]) {
  if (!urls.length) return;
  if (win && !win.webContents.isLoading()) for (const u of urls) emit("app:open", u);
  else pendingOpen.push(...urls);
  showWindow();
}

app.on("second-instance", (_e, argv) => deliver(opensFromArgv(argv)));
app.on("open-url", (e, url) => { e.preventDefault(); deliver([url]); }); // macOS (development)
app.on("open-file", (e, path) => { e.preventDefault(); deliver([path]); });

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// A dark layer over the whole window (the viewer, a full-screen video, the teach stage, the search's dim): the window
// buttons go light on it in the light theme too, or the dark ones vanish on black (audit 09/11). The page says when.
let darkLayer = false;
const titleBar = () => ({
  color: "#00000000",
  symbolColor: nativeTheme.shouldUseDarkColors || darkLayer ? "#ECECEC" : "#171717",
  height: 52,
});

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 820, minWidth: 820, minHeight: 560,
    show: false, title: "Bots",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#161616" : "#FFFFFF",
    titleBarStyle: "hidden",
    ...(IS_MAC ? { trafficLightPosition: { x: 18, y: 18 } } : { titleBarOverlay: titleBar() }),
    icon: existsSync(resources("icon.png")) ? resources("icon.png") : undefined,
    webPreferences: {
      preload: join(here, "../preload/index.cjs"),
      contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: true,
    },
  });
  setEventTarget(win.webContents);
  win.once("ready-to-show", () => { if (!process.argv.includes("--hidden")) win!.show(); });
  win.on("focus", () => emit("app:active", true));
  win.on("blur", () => emit("app:active", false));
  win.on("close", (e) => {
    // Closing the window keeps Bots in the tray (the agent and notifications keep going).
    if (!quitting && IS_WINDOWS) { e.preventDefault(); win!.hide(); }
  });
  win.on("closed", () => { win = null; });
  win.webContents.on("did-finish-load", () => { const urls = pendingOpen.splice(0); for (const u of urls) emit("app:open", u); });
  // Links in messages open in the browser, never inside the app.
  if (app.isPackaged) win.webContents.on("devtools-opened", () => win?.webContents.closeDevTools());
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    // Mascotes na lateral (features/sideNotch.ts): the same kind of blank page, clear and on the screen's edge.
    if (frameName === SIDE_FRAME && url === "about:blank") return { action: "allow", overrideBrowserWindowOptions: sideWindowOptions() };
    // The tray's window: a blank page the main page fills (same document, same state).
    if (frameName === "bots-tray" && url === "about:blank") return { action: "allow", overrideBrowserWindowOptions: {
      width: TRAY_SIZE.width, height: TRAY_SIZE.height, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: "Bots", backgroundColor: nativeTheme.shouldUseDarkColors ? "#1C1C1E" : "#FFFFFF",
    } };
    void shell.openExternal(url); return { action: "deny" };
  });
  win.webContents.on("did-create-window", (child, { frameName }) => {
    if (frameName === SIDE_FRAME) { adoptSideWindow(child); return; }
    if (frameName !== "bots-tray") return;
    trayWin = child;
    child.setMenu(null);
    child.on("blur", () => { child.hide(); trayHiddenAt = Date.now(); });
    child.on("closed", () => { if (trayWin === child) trayWin = null; });
    child.webContents.once("did-finish-load", () => showTrayWindow());
    setTimeout(() => { if (trayWin === child && !child.isVisible()) showTrayWindow(); }, 300);
  });
  win.webContents.on("will-navigate", (e, url) => { if (url !== win!.webContents.getURL()) { e.preventDefault(); void shell.openExternal(url); } });

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(here, "../renderer/index.html"));
}

nativeTheme.on("updated", () => {
  if (win && IS_WINDOWS) win.setTitleBarOverlay(titleBar());
  emit("app:theme", nativeTheme.shouldUseDarkColors ? "dark" : "light");
});

/** Shortcuts from the Mac's menu bar (⌘ → Ctrl, ⌥ → Alt); the page decides what each does. */
function installMenu() {
  const send = (cmd: string) => () => emit("app:menu", cmd);
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(IS_MAC ? [{ role: "appMenu" as const }] : []),
    { label: "Bots", submenu: [
      { label: "Sobre o Bots", click: send("about") },
      { label: "Bots no iPhone…", click: send("phoneQR") },
      { label: "Procurar atualizações…", click: send("checkUpdates") },
      { label: "Ajustes…", accelerator: "CmdOrCtrl+,", click: send("settings") },
      { type: "separator" },
      { label: "Novo Bot…", accelerator: "CmdOrCtrl+N", click: send("newBot") },
      // Servers group the Bots now (the Mac 1.4): Ctrl+Shift+N makes a channel in the open server.
      { label: "Novo canal…", accelerator: "CmdOrCtrl+Shift+N", click: send("newChannel") },
      { label: "Buscar…", accelerator: "CmdOrCtrl+K", click: send("search") },
      { label: "Mostrar detalhes", accelerator: IS_MAC ? "Alt+Cmd+I" : "Ctrl+Alt+I", click: send("togglePanel") },
      // Through the list without the mouse, in the order it shows (SidebarView.chatOrder).
      { label: "Conversa anterior", accelerator: IS_MAC ? "Alt+Cmd+Up" : "Ctrl+Alt+Up", click: send("previousConversation") },
      { label: "Conversa seguinte", accelerator: IS_MAC ? "Alt+Cmd+Down" : "Ctrl+Alt+Down", click: send("nextConversation") },
      { label: "Atalhos de teclado", accelerator: "CmdOrCtrl+/", click: send("shortcuts") },
      { type: "separator" },
      { label: "Sair do Bots", accelerator: IS_MAC ? "Cmd+Q" : "Ctrl+Q", click: () => { quitting = true; app.quit(); } },
    ] },
    { label: "Editar", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    // The installed app has no developer tools: they would show its code and data (Alex, 26/10).
    { label: "Ver", submenu: [{ role: "reload" }, ...(app.isPackaged ? [] : [{ role: "toggleDevTools" } as const]), { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }] },
  ];
  // Windows: the shortcuts work, the bar itself stays hidden (the app draws its own chrome).
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  if (win && IS_WINDOWS) win.setMenuBarVisibility(false);
}

function installTray() {
  if (!IS_WINDOWS) return;
  const icon = existsSync(resources("tray.png")) ? nativeImage.createFromPath(resources("tray.png")) : nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip("Bots");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Abrir o Bots", click: showWindow },
    { type: "separator" },
    { label: "Sair do Bots", click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on("click", () => (trayPanelOn ? toggleTrayWindow() : showWindow()));
}

const TRAY_SIZE = { width: 380, height: 560 };

/** Next to the tray icon, inside the screen's work area (above a bottom taskbar, below a top one). */
function showTrayWindow() {
  if (!trayWin || !tray) return;
  const at = tray.getBounds();
  const area = screen.getDisplayMatching(at).workArea;
  const x = Math.round(Math.min(Math.max(at.x + at.width / 2 - TRAY_SIZE.width / 2, area.x + 8), area.x + area.width - TRAY_SIZE.width - 8));
  const below = at.y < area.y + area.height / 2;
  const y = Math.round(below ? area.y + 8 : area.y + area.height - TRAY_SIZE.height - 8);
  trayWin.setBounds({ x, y, ...TRAY_SIZE });
  trayWin.show();
  trayWin.focus();
}

function toggleTrayWindow() {
  // A click on the icon first takes the focus from the window (which hides it): don't reopen at once.
  if (trayWin?.isVisible()) { trayWin.hide(); return; }
  if (Date.now() - trayHiddenAt < 250) return;
  if (trayWin) showTrayWindow(); else emit("tray:open");
}

handle("shell", {
  /** The waiting count: the tray's icon and tooltip, and the taskbar's badge (the Mac's menu bar label and Dock badge). */
  setWaiting: (w: { count: number; chats: number; tray: string | null; overlay: string | null }) => {
    if (tray) {
      tray.setToolTip(w.count > 0 ? `Bots: ${w.count} esperando você` : "Bots");
      const base = resources("tray.png");
      tray.setImage(w.tray ? nativeImage.createFromBuffer(nativeImage.createFromDataURL(w.tray).toPNG(), { scaleFactor: 2 }) : existsSync(base) ? nativeImage.createFromPath(base) : nativeImage.createEmpty());
    }
    if (win && IS_WINDOWS) {
      const badge = w.overlay ? nativeImage.createFromBuffer(nativeImage.createFromDataURL(w.overlay).toPNG(), { scaleFactor: 2 }) : null;
      win.setOverlayIcon(badge, w.chats > 0 ? `${w.chats} esperando você` : "");
    }
    if (IS_MAC) app.setBadgeCount(w.chats); // developing on a Mac
    return true;
  },
  /** The tray icon at 2x, for the page to draw the count on. */
  trayBase: () => { const p = resources("tray@2x.png"); return existsSync(p) ? nativeImage.createFromPath(p).toDataURL() : null; },
  setTrayPanel: (on: boolean) => { trayPanelOn = on; if (!on) trayWin?.close(); return on; },
  hideTray: () => { trayWin?.hide(); return true; },
});

handle("app", {
  version: () => app.getVersion(),
  isPackaged: () => app.isPackaged,
  osVersion: () => (IS_WINDOWS ? `Windows ${process.getSystemVersion()}` : `${process.platform} ${process.getSystemVersion()}`),
  exeMtime: () => { try { return statSync(process.execPath).mtimeMs; } catch { return Date.now(); } },
  setTheme: (t: "system" | "light" | "dark") => { nativeTheme.themeSource = t; return nativeTheme.shouldUseDarkColors ? "dark" : "light"; },
  isDark: () => nativeTheme.shouldUseDarkColors,
  setDarkLayer: (on: boolean) => { if (darkLayer !== !!on) { darkLayer = !!on; if (win && IS_WINDOWS) win.setTitleBarOverlay(titleBar()); } return darkLayer; },
  focused: () => !!win?.isFocused(),
  show: () => { showWindow(); return true; },
  quit: () => { quitting = true; app.quit(); return true; },
  relaunch: () => { quitting = true; app.relaunch(); app.quit(); return true; },
  /** Starts hidden in the tray at login, so the agent comes back after a restart. */
  setOpenAtLogin: (on: boolean) => { app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] }); return on; },
  openAtLogin: () => app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin,
  notify: (n: { id: string; title: string; body: string; conversationId?: string; silent?: boolean }) => {
    if (!Notification.isSupported()) return false;
    const note = new Notification({ title: n.title, body: n.body, silent: n.silent });
    note.on("click", () => { showWindow(); if (n.conversationId) emit("app:openConversation", n.conversationId); });
    note.show();
    return true;
  },
  notificationsSupported: () => Notification.isSupported(),
  microphoneAccess: () => (IS_WINDOWS || IS_MAC ? systemPreferences.getMediaAccessStatus("microphone") : "granted"),
  openNotificationSettings: () => { void shell.openExternal(IS_WINDOWS ? "ms-settings:notifications" : "x-apple.systempreferences:com.apple.Notifications-Settings.extension"); return true; },
  openPrivacySettings: () => { void shell.openExternal(IS_WINDOWS ? "ms-settings:privacy-microphone" : "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"); return true; },
  /** Links and files that arrived before the page could take them. */
  takePendingOpens: () => pendingOpen.splice(0),
});

app.whenReady().then(() => {
  // The page may use the microphone (calls, dictation) and the clipboard; nothing else.
  const allowed = new Set(["media", "clipboard-read", "clipboard-sanitized-write", "notifications"]);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  if (!DEMO && IS_WINDOWS && app.isPackaged) {
    try {
      const mode = installation(originalDir());
      const transition = !DEFAULT_CENTRAL.endsWith(".invalid");
      if (mode.kind === "legacy" && !transition)
        throw new Error("Conclua a transferência na versão de transição antes de abrir esta edição.");
      if (mode.kind === "local" || mode.kind === "migrate") prepareLocal(mode.kind === "migrate" ? mode.id : undefined);
      if (mode.kind === "new") {
        const choice = dialog.showMessageBoxSync({ type: "question", title: "Bots", message: "Onde estão seus dados?",
          detail: "Se já usava o Bots, transfira a conta anterior antes de começar neste PC.",
          buttons: ["Começar neste PC", transition ? "Entrar na conta anterior" : "Sair e transferir primeiro"], cancelId: 1 });
        if (choice === 0) prepareLocal();
        else if (!transition) { app.quit(); return; }
      }
    } catch (e) { dialog.showErrorBox("Bots", (e as Error).message); app.quit(); return; }
  }
  installIpc();
  createWindow();
  installMenu();
  if (!DEMO) installTray();
  deliver(opensFromArgv(process.argv));
  if (app.isPackaged && IS_WINDOWS && !app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin) app.setLoginItemSettings({ openAtLogin: true, args: ["--hidden"] });
  // The demo starts no agent and no local voice (features/demo.ts).
  if (!DEMO) { refreshAgentIfNeeded(); refreshVoiceIfInstalled(); }
  powerMonitor.on("resume", () => emit("app:resume"));
});

app.on("before-quit", () => { quitting = true; });
app.on("will-quit", () => { try { releaseAllTakeovers(); } catch { /* best effort */ } });
app.on("window-all-closed", () => { if (!IS_WINDOWS) app.quit(); });
app.on("activate", showWindow);
