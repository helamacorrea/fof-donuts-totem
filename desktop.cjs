const { app, BrowserWindow, clipboard, dialog, Menu, screen, session, shell } = require('electron');
const { fork } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const { networkInterfaces } = require('node:os');
const { join } = require('node:path');

const settingsPath = join('data', 'desktop-displays.json');
const adminPages = new Set(['/admin', '/admin/login', '/admin/logout', '/api-docs']);
const adminPartition = 'fof-desktop-admin';
const selected = { admin: null, kiosk: null };
let server;
let origin;
let admin;
let kiosk;
let kioskReady = false;
let preview = false;
let quitting = false;
let markers = [];
let markerTimer;

function displays() {
  return screen.getAllDisplays().sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
}

function selectedDisplay(role) {
  return displays().find(display => display.id === selected[role]);
}

function loadDisplays() {
  const primary = screen.getPrimaryDisplay();
  const others = displays().filter(display => display.id !== primary.id);
  selected.admin = primary.id;
  selected.kiosk = others.length === 1 ? others[0].id : null;
  try {
    const saved = JSON.parse(readFileSync(settingsPath, 'utf8'));
    for (const role of ['admin', 'kiosk']) {
      if (Number.isInteger(saved[role]) || saved[role] === null) selected[role] = saved[role];
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Preferências dos monitores:', error.message);
  }
}

function assignDisplay(role, display) {
  const other = role === 'admin' ? 'kiosk' : 'admin';
  if (selected[other] === display.id) selected[other] = selected[role];
  selected[role] = display.id;
  try {
    writeFileSync(settingsPath, JSON.stringify(selected));
  } catch (error) {
    dialog.showErrorBox('Configuração dos monitores', 'Não foi possível salvar a configuração. ' + error.message);
  }
  preview = false;
  syncDisplays({ moveAdmin: true });
}

function clearMarkers() {
  clearTimeout(markerTimer);
  for (const marker of markers) if (!marker.isDestroyed()) marker.destroy();
  markers = [];
}

function identifyDisplays() {
  clearMarkers();
  for (const [index, display] of displays().entries()) {
    const { x, y, width, height } = display.bounds;
    const marker = new BrowserWindow({
      x: x + Math.round((width - 220) / 2), y: y + Math.round((height - 140) / 2),
      width: 220, height: 140, frame: false, show: false, focusable: false,
      alwaysOnTop: true, skipTaskbar: true, backgroundColor: '#351429'
    });
    markers.push(marker);
    marker.setIgnoreMouseEvents(true);
    marker.once('ready-to-show', () => marker.showInactive());
    const label = '<body style="margin:0;display:grid;place-items:center;height:100vh;background:#351429;color:#fff;font:600 36px system-ui">Tela ' +
      (index + 1) + '</body>';
    void marker.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(label)).catch(() => {});
  }
  markerTimer = setTimeout(clearMarkers, 3000);
}

function adminMenu() {
  const monitorChoices = role => displays().map((display, index) => ({
    type: 'radio',
    label: 'Tela ' + (index + 1) + (display.label ? ' · ' + display.label : ''),
    checked: selected[role] === display.id,
    enabled: role === 'admin' || display.id !== (selectedDisplay('admin') ?? screen.getPrimaryDisplay()).id ||
      !!selectedDisplay('kiosk'),
    click: () => assignDisplay(role, display)
  }));
  const station = selectedDisplay('kiosk');
  const adminDisplay = selectedDisplay('admin') ?? screen.getPrimaryDisplay();
  const canOpen = station && station.id !== adminDisplay.id;
  return Menu.buildFromTemplate([
    { label: 'Totem', submenu: [
      { label: 'Identificar monitores', click: identifyDisplays },
      { label: 'Monitor do painel', submenu: monitorChoices('admin') },
      { label: 'Monitor do totem', submenu: monitorChoices('kiosk') },
      { type: 'separator' },
      { label: canOpen ? 'Abrir totem' : 'Selecione um monitor para o totem', enabled: !!canOpen, click: () => syncDisplays() },
      { label: 'Prévia do totem em janela', enabled: !canOpen, accelerator: 'Ctrl+Shift+T', click: () => {
        preview = true;
        syncDisplays();
      } },
      { label: 'Fechar totem', enabled: kiosk?.isVisible() ?? false, click: () => kiosk?.close() },
      { type: 'separator' },
      { label: 'Encerrar Fof Donuts', click: () => app.quit() }
    ] },
    { label: 'Editar', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }
  ]);
}

function isAdminLink(url) {
  if (!url) return false;
  const address = new URL(url);
  const lan = address.protocol === 'http:' && address.port === origin.port &&
    address.pathname === '/admin' && Object.values(networkInterfaces()).flat()
      .some(entry => entry?.family === 'IPv4' && entry.address === address.hostname);
  return lan || address.origin === 'https://auth.openai.com';
}

function openAdminLink(url) {
  if (isAdminLink(url)) void shell.openExternal(url).catch(console.error);
}

function createWindow(role, options) {
  const customer = role === 'kiosk';
  const title = customer ? 'Fof Donuts · Totem' : 'Fof Donuts · Painel da loja';
  const window = new BrowserWindow({
    ...options,
    title,
    icon: join(__dirname, 'Totem.ico'),
    backgroundColor: '#fffaf7',
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      ...(customer ? { preload: join(__dirname, 'desktop-kiosk.cjs') } : { partition: adminPartition })
    }
  });
  window.on('page-title-updated', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (!customer) openAdminLink(url);
    return { action: 'deny' };
  });
  const guardNavigation = event => {
    const address = new URL(event.url);
    const localPage = address.origin === origin.origin &&
      (customer ? address.pathname === '/' : adminPages.has(address.pathname));
    if (localPage) return;
    event.preventDefault();
    if (!customer && event.isMainFrame) openAdminLink(address.href);
  };
  window.webContents.on('will-navigate', guardNavigation);
  window.webContents.on('will-redirect', guardNavigation);
  if (customer) {
    window.removeMenu();
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.alt && input.key === 'F4') {
        event.preventDefault();
        window.close();
        return;
      }
      if (input.control && ['+', '=', '-', '0', 'Add', 'Subtract'].includes(input.key)) event.preventDefault();
    });
    // O Electron já mantém o zoom por pinça desativado por padrão.
    window.webContents.setZoomFactor(1);
  } else {
    window.webContents.on('context-menu', (_event, { linkURL }) => {
      if (!isAdminLink(linkURL)) return;
      Menu.buildFromTemplate([
        { label: 'Abrir link no navegador', click: () => openAdminLink(linkURL) },
        { label: 'Copiar endereço do link', click: () => clipboard.writeText(linkURL) }
      ]).popup({ window });
    });
  }
  void window.loadURL(new URL(customer ? '/' : '/admin', origin).href).catch(error => {
    if (!window.isDestroyed()) dialog.showErrorBox(title, error.message);
  });
  return window;
}

function syncDisplays({ moveAdmin = false } = {}) {
  const adminDisplay = selectedDisplay('admin') ?? screen.getPrimaryDisplay();
  if (!admin || admin.isDestroyed()) return;
  if (moveAdmin || screen.getDisplayMatching(admin.getBounds()).id !== adminDisplay.id) {
    if (admin.isMaximized()) admin.unmaximize();
    admin.setBounds(adminDisplay.workArea);
    admin.maximize();
  }

  const station = selectedDisplay('kiosk');
  if (station && station.id !== adminDisplay.id) preview = false;
  const target = preview ? adminDisplay : station;
  if (!target || (!preview && target.id === adminDisplay.id)) {
    if (kiosk?.isFullScreen()) kiosk.setFullScreen(false);
    kiosk?.hide();
  } else {
    const area = preview ? target.workArea : target.bounds;
    const bounds = preview ? {
      x: area.x + 24, y: area.y + 24,
      width: Math.min(1100, area.width - 48), height: Math.min(800, area.height - 48)
    } : area;
    if (!kiosk) {
      kiosk = createWindow('kiosk', { ...bounds, frame: false });
      kiosk.once('ready-to-show', () => {
        kioskReady = true;
        syncDisplays();
      });
      kiosk.on('closed', () => {
        kiosk = null;
        kioskReady = false;
        preview = false;
        if (admin && !admin.isDestroyed()) admin.setMenu(adminMenu());
      });
    } else {
      if (kiosk.isFullScreen() && (preview || screen.getDisplayMatching(kiosk.getBounds()).id !== target.id)) {
        kiosk.setFullScreen(false);
      }
      if (!kiosk.isFullScreen()) {
        kiosk.setBounds(bounds);
        if (!preview) kiosk.setFullScreen(true);
      }
      if (kioskReady) {
        if (preview) kiosk.show();
        else kiosk.showInactive();
      }
    }
  }
  admin.setMenu(adminMenu());
}

function startServer() {
  return new Promise((resolve, reject) => {
    server = fork(join(__dirname, 'server.mjs'), ['--desktop'], {
      execPath: process.env.npm_node_execpath || 'node',
      execArgv: ['--env-file-if-exists=.env'],
      windowsHide: true
    });
    server.once('error', reject);
    server.once('message', resolve);
    server.once('exit', () => {
      if (quitting) return;
      if (!origin) reject(new Error('O servidor encerrou durante a inicialização. Confira o terminal.'));
      else {
        dialog.showErrorBox('Servidor do Fof Donuts', 'O servidor foi encerrado. Abra o Fof Donuts novamente.');
        app.quit();
      }
    });
  });
}

app.on('before-quit', () => {
  quitting = true;
  server?.kill();
});

app.whenReady().then(async () => {
  const { url, desktopSession } = await startServer();
  origin = new URL(url);
  if (desktopSession && (['localhost', '[::1]'].includes(origin.hostname) || origin.hostname.startsWith('127.'))) {
    await session.fromPartition(adminPartition).cookies.set({
      url: origin.href, name: 'fof_admin', value: desktopSession, path: '/', httpOnly: true, sameSite: 'strict'
    });
  }
  loadDisplays();
  const display = selectedDisplay('admin') ?? screen.getPrimaryDisplay();
  admin = createWindow('admin', display.workArea);
  admin.once('ready-to-show', () => {
    admin.maximize();
    admin.show();
  });
  admin.on('closed', () => app.quit());
  syncDisplays();
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(event, () => syncDisplays());
  }
}).catch(error => {
  dialog.showErrorBox('Fof Donuts', error.message);
  app.quit();
});
