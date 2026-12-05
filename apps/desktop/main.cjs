const { app, BrowserWindow, dialog, Menu, shell } = require('electron');
const { ORIGIN, isHubUrl, orderTicket } = require('./navigation.cjs');

let window;
let lastHubUrl = ORIGIN;
let isOffline = false;
const ticketWindows = new Map();

function webPreferences() {
  return {
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webviewTag: false,
    devTools: !app.isPackaged,
    partition: 'persist:on2go-hub',
  };
}

function confine(contents, allowUrl, onOpen = () => ({ action: 'deny' }), onDenied) {
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  contents.session.setPermissionCheckHandler(() => false);
  contents.setWindowOpenHandler(onOpen);
  contents.on('will-attach-webview', (event) => event.preventDefault());
  for (const eventName of ['will-navigate', 'will-redirect']) {
    contents.on(eventName, (event) => {
      if (event.isMainFrame && !allowUrl(event.url)) {
        event.preventDefault();
        onDenied?.();
      }
    });
  }
}

function attachOrderTicket({ url, key }, parent, fr, contents) {
  const ticket = new BrowserWindow({
    webContents: contents,
    parent,
    width: 480,
    height: 780,
    title: fr ? 'Billet de commande' : 'Order ticket',
  });
  ticket.removeMenu();
  ticketWindows.set(key, ticket);
  ticket.on('closed', () => {
    ticketWindows.delete(key);
    if (!parent.isDestroyed()) parent.focus();
  });
  let loaded = false;
  let warning = false;
  function loadFailed() {
    if (loaded || warning || ticket.isDestroyed() || parent.isDestroyed()) return;
    warning = true;
    ticket.close();
    if (parent.isDestroyed()) return;
    void dialog.showMessageBox(parent, {
      type: 'warning',
      buttons: [fr ? 'Fermer' : 'Close'],
      message: fr ? 'Impossible d’ouvrir le billet de commande.' : 'Could not open the order ticket.',
      detail: fr
        ? 'Vérifiez votre connexion à Food Hub, puis rouvrez le billet depuis la commande.'
        : 'Check your Food Hub connection, then reopen the ticket from the order.',
    }).catch(() => {});
  }
  confine(contents, (destination) => destination === url, undefined, () => queueMicrotask(loadFailed));
  contents.once('did-finish-load', () => { loaded = true; });
  contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) loadFailed();
  });
  // Chromium opens the requested URL once. The page handles preview and printing.
  return contents;
}

function openHub(path) {
  lastHubUrl = new URL(path, ORIGIN).href;
  isOffline = false;
  return window.loadURL(lastHubUrl).catch(() => {});
}

function retryHub() {
  if (!isOffline && window.webContents.getURL() === lastHubUrl) {
    window.webContents.reloadIgnoringCache();
    return;
  }
  return openHub(lastHubUrl);
}

function setMenu(fr) {
  const nav = [
    [fr ? 'Accueil' : 'Home', '/'],
    [fr ? 'Commandes' : 'Orders', '/orders'],
    [fr ? 'Cuisine' : 'Kitchen', '/kitchen'],
    [fr ? 'Réglages' : 'Settings', '/settings'],
  ];
  const items = nav.map(([label, path]) => ({ label, click: () => openHub(path) }));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'ON2GO Hub',
      submenu: [
        ...items,
        { type: 'separator' },
        { label: fr ? 'Réessayer la connexion' : 'Retry connection', accelerator: 'CmdOrCtrl+R', click: retryHub },
        { label: fr ? 'Ouvrir dans le navigateur' : 'Open in browser', click: () => shell.openExternal(lastHubUrl).catch(() => {}) },
        { role: 'quit', label: fr ? 'Quitter' : 'Quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ]));
}

function createWindow() {
  const fr = app.getLocale().startsWith('fr');
  window = new BrowserWindow({
    width: 1280,
    height: 880,
    minWidth: 360,
    minHeight: 540,
    title: 'ON2GO Hub',
    webPreferences: webPreferences(),
  });
  const parent = window;
  const contents = parent.webContents;
  confine(contents, isHubUrl, ({ url, postBody }) => {
    const ticket = !postBody && isHubUrl(contents.getURL()) && orderTicket(url);
    if (!ticket || parent.isDestroyed()) return { action: 'deny' };
    const existing = ticketWindows.get(ticket.key);
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      existing.focus();
      return { action: 'deny' };
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: { webPreferences: webPreferences() },
      createWindow: ({ webContents }) => attachOrderTicket(ticket, parent, fr, webContents),
    };
  });
  const rememberHubUrl = (url) => {
    if (isHubUrl(url)) lastHubUrl = url;
  };
  contents.on('did-navigate', (_event, url) => rememberHubUrl(url));
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) rememberHubUrl(url);
  });
  contents.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
    if (code === -3 || !isMainFrame || isOffline || !isHubUrl(url)) return;
    isOffline = true;
    window.loadFile(fr ? 'offline-fr.html' : 'offline-en.html').catch(() => {});
  });
  window.on('closed', () => { window = null; });
  setMenu(fr);
  openHub('/orders');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
