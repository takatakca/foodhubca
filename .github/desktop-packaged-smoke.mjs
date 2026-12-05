import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const executable = resolve(process.argv[2] ?? 'dist/ON2GO-Hub-win32-x64/ON2GO-Hub.exe');
const profile = await mkdtemp(join(tmpdir(), 'on2go-fixture-'));
const controllerTimeout = 10_000;

async function awaitCondition(verify, description) {
  const deadline = Date.now() + controllerTimeout;
  do {
    const value = await verify();
    if (value) return value;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(`Did not observe ${description}`);
}

// The only reachable proxy rejects requests, including the one that boots Electron before inspection attaches.
const proxy = createServer((socket) => {
  socket.on('error', () => {});
  socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
});
await new Promise((listen) => proxy.listen(0, '127.0.0.1', listen));
const linuxHeadless = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'] : [];
const child = spawn(executable, [
  `--user-data-dir=${profile}`, '--inspect=127.0.0.1:0',
  `--proxy-server=http://127.0.0.1:${proxy.address().port}`, '--proxy-bypass-list=<-loopback>', ...linuxHeadless,
], { stdio: ['ignore', 'ignore', 'pipe'] });
let startupError;
let diagnostics = '';
child.on('error', (error) => { startupError = error; });
child.stderr.setEncoding('utf8');
child.stderr.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-8000); });
let socket;
let nextId = 0;
const pending = new Map();

function attach(endpoint) {
  assert.match(endpoint, /^ws:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]+$/i);
  return new Promise((accept, reject) => {
    socket = new WebSocket(endpoint);
    socket.addEventListener('open', accept, { once: true });
    socket.addEventListener('error', () => reject(new Error('Could not connect to the loopback Electron inspector')), { once: true });
    socket.addEventListener('message', ({ data }) => {
      const response = JSON.parse(data);
      pending.get(response.id)?.(response);
    });
  });
}

async function evaluate(expression) {
  const id = ++nextId;
  return new Promise((accept, reject) => {
    const finish = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Electron inspector did not answer'));
    }, controllerTimeout);
    pending.set(id, ({ result, error }) => {
      clearTimeout(finish);
      pending.delete(id);
      const failure = result?.exceptionDetails?.exception?.description ?? result?.exceptionDetails?.text ?? error?.message;
      if (failure) reject(new Error(failure));
      else accept(result?.result?.value);
    });
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
}

// These helpers execute in the packaged main process. The fixture never fetches the network.
async function installFixture() {
  const { app, BrowserWindow, Menu, shell } = process.mainModule.require('electron');
  const window = BrowserWindow.getAllWindows()[0];
  const contents = window.webContents;
  const storedId = '046f42d0-e042-4da5-9a13-d934a4244fd0';
  const directId = 'dir_mj0kb3aab12cd34e';
  const stored = '/ticket/' + storedId;
  const direct = '/ticket/direct/' + directId;
  const tickets = new Map([[stored, 'Billet de commande'], [direct, 'Copie du billet direct']]);
  const routes = new Set(['/orders', '/orders/fixture', '/kitchen', '/settings', ...tickets.keys()]);
  const cookie = { name: 'on2go-fixture', value: 'synthetic-operator' };
  const state = { online: true, hits: [], unexpected: [], external: [], printRequests: 0, closeWarnings: [] };
  await contents.session.cookies.set({ url: 'https://foodhub.on2go.ca', ...cookie, httpOnly: true, secure: true });
  shell.openExternal = (url) => {
    state.external.push(url);
    return Promise.resolve();
  };
  const blockPrint = (viewer) => {
    viewer.print = () => { state.printRequests++; };
    viewer.on('console-message', (_event, details, legacyMessage) => {
      const message = details?.message ?? legacyMessage ?? '';
      if (/scripts may close|window\.close/i.test(message)) state.closeWarnings.push(message);
    });
  };
  blockPrint(contents);
  app.on('web-contents-created', (_event, viewer) => blockPrint(viewer));

  const links = [
    ['stored', stored, 'Billet 80 mm'],
    ['direct', direct + '?copy=RPR&autoprint=0', 'Imprimer la reproduction'],
    ['external', 'https://external.fixture.invalid' + stored, 'Billet externe'],
    ['other', '/r/fixture', 'Autre fenêtre interne'],
  ].map(([id, url, label]) => '<p><a id="' + id + '" href="' + url + '" target="_blank" rel="noreferrer">' + label + '</a></p>').join('');
  const observeClick = '<script>document.addEventListener("click", event => {' +
    'document.documentElement.dataset.clicked = event.target.closest("a")?.id ?? "";});</script>';
  contents.session.protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    if (url.origin !== 'https://foodhub.on2go.ca' || !routes.has(url.pathname)) {
      state.unexpected.push(url.pathname);
      return new Response('Unexpected fixture request', { status: 404 });
    }
    if (!state.online) return Response.error();
    state.hits.push(url.pathname + url.search);
    const ticket = tickets.get(url.pathname);
    let body = '<title>ON2GO Hub fixture</title><main>Desktop operator fixture' + links + '</main>' + observeClick;
    if (ticket) {
      const sessionCookies = await contents.session.cookies.get({ url: request.url, name: cookie.name });
      if (!sessionCookies.some(({ value, httpOnly }) => value === cookie.value && httpOnly)) {
        return new Response('Session missing from fixture ticket', { status: 401 });
      }
      const copy = url.searchParams.get('copy') === 'RPR' ? 'RPR' : '';
      const preview = url.searchParams.get('autoprint') === '0' ? '0' : '';
      // The fixture returns a ticket preview without a printer or a fiscal route.
      body = '<title>ON2GO Hub ticket fixture</title><main data-copy="' + copy + '" data-autoprint="' + preview + '">' +
        '<h1>' + ticket + '</h1><button id="close" type="button" onclick="localStorage.setItem(\'on2go-fixture-closed\', \'clicked\'); window.close()">Fermer</button></main>';
    }
    return new Response('<!doctype html><meta charset="utf-8">' + body, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    });
  });
  globalThis.on2goSmoke = {
    state, window, contents, stored, direct,
    ticket() {
      return BrowserWindow.getAllWindows().find((other) => other.getParentWindow()?.id === window.id);
    },
    windowCount() { return BrowserWindow.getAllWindows().length; },
    async pointerClick(id) {
      window.focus();
      const { x, y } = await contents.executeJavaScript(
        '(() => { const link = document.getElementById(' + JSON.stringify(id) + '); link.scrollIntoView(); ' +
        'const rect = link.getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }; })()',
      );
      const point = { x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 };
      contents.sendInputEvent({ type: 'mouseDown', ...point });
      contents.sendInputEvent({ type: 'mouseUp', ...point });
    },
    async clickTicketClose() {
      const ticket = this.ticket();
      try {
        await ticket.webContents.executeJavaScript("document.getElementById('close').click()", true);
      } catch (error) {
        if (!ticket.isDestroyed()) throw error;
      }
    },
    click(labels) {
      const menu = Menu.getApplicationMenu().items[0].submenu.items;
      const item = menu.find(({ label }) => labels.includes(label));
      if (!item) throw new Error(`Menu entry absent: ${labels.join('/')}`);
      item.click({}, window, contents);
    },
  };
  return app.isPackaged && window.isVisible();
}

const inspectWindow = `(() => {
  const contents = globalThis.on2goSmoke?.contents ?? process.mainModule?.require('electron').BrowserWindow.getAllWindows()[0]?.webContents;
  return contents && !contents.isLoadingMainFrame() ? contents.getURL() : null;
})()`;
const isOffline = (url) => typeof url === 'string' && /^file:.*\/offline-(en|fr)\.html$/i.test(url);
const click = (labels) => evaluate(`on2goSmoke.click(${JSON.stringify(labels)})`);
const retry = () => click(['Réessayer la connexion', 'Retry connection']);
const navigateWithin = (source) => evaluate(`on2goSmoke.contents.executeJavaScript(${JSON.stringify(source)})`);
const hitsFor = (path) => evaluate(`on2goSmoke.state.hits.filter((hit) => hit === ${JSON.stringify(path)}).length`);

async function visit(path, action) {
  const before = await hitsFor(path);
  await action();
  await awaitCondition(async () => {
    const actual = await evaluate(inspectWindow);
    return actual === `https://foodhub.on2go.ca${path}` && await hitsFor(path) > before
      && await navigateWithin('document.title') === 'ON2GO Hub fixture';
  }, `a new successful load of ${path}`);
}

const pointerClick = (id) => evaluate('on2goSmoke.pointerClick(' + JSON.stringify(id) + ')');
async function readTicketWindow() {
  const smoke = globalThis.on2goSmoke;
  const ticket = smoke.ticket();
  if (!ticket || ticket.webContents.isLoadingMainFrame()) return null;
  const viewer = ticket.webContents;
  const view = await viewer.executeJavaScript(
    "({ text: document.querySelector('h1')?.textContent, copy: document.querySelector('main')?.dataset.copy, " +
    "preview: document.querySelector('main')?.dataset.autoprint, profile: localStorage.getItem('on2go-fixture-profile') })",
  );
  const prefs = viewer.getLastWebPreferences();
  return {
    id: ticket.id, url: viewer.getURL(), sameSession: viewer.session === smoke.contents.session,
    secure: prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration && !prefs.webviewTag,
    ...view,
  };
}
const ticketStatus = () => evaluate('(' + readTicketWindow + ')()');

async function openTicket(linkId, path, text, copy, preview) {
  const before = await hitsFor(path);
  await pointerClick(linkId);
  await awaitCondition(async () => await navigateWithin('document.documentElement.dataset.clicked') === linkId, 'the operator click on a ticket link');
  console.log('Observed the Orders click on ' + path);
  const ticket = await awaitCondition(async () => {
    const loaded = await ticketStatus();
    return loaded?.url === 'https://foodhub.on2go.ca' + path && loaded.text === text && await hitsFor(path) === before + 1 ? loaded : null;
  }, 'a single authenticated ticket window for ' + path);
  assert.equal(await evaluate('on2goSmoke.windowCount()'), 2);
  assert.equal(ticket.sameSession, true, 'The ticket uses the Orders session');
  assert.equal(ticket.secure, true, 'The ticket keeps sandboxed web preferences');
  assert.equal(ticket.profile, 'fake-order-view', 'Origin data remains in the same isolated profile');
  assert.equal(ticket.copy, copy);
  assert.equal(ticket.preview, preview);
  return ticket;
}

async function returnToOrders(inPageRoute, closeTicket) {
  await closeTicket();
  await awaitCondition(async () => await evaluate('on2goSmoke.windowCount()') === 1, 'the ticket window to close');
  assert.equal(await evaluate(inspectWindow), 'https://foodhub.on2go.ca' + inPageRoute);
  assert.equal(await navigateWithin("localStorage.getItem('on2go-fixture-profile')"), 'fake-order-view');
}

try {
  const endpoint = await awaitCondition(() => {
    if (startupError || child.exitCode !== null) throw startupError ?? new Error(`${basename(executable)} exited with ${child.exitCode}`);
    return diagnostics.match(/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]+)/i)?.[1];
  }, 'the loopback Electron inspector');
  await attach(endpoint);
  await awaitCondition(async () => isOffline(await evaluate(inspectWindow)), 'the offline page with external networking unavailable');
  assert.equal(await evaluate(`(${installFixture})()`), true, 'The app opened a visible native window');
  await visit('/orders', retry);
  await visit('/kitchen', () => click(['Cuisine', 'Kitchen']));
  await visit('/settings', () => click(['Réglages', 'Settings']));
  await visit('/orders', () => click(['Commandes', 'Orders']));

  const inPageRoute = '/orders/fixture?source=desktop';
  await navigateWithin(`history.pushState({}, '', ${JSON.stringify(inPageRoute)})`);
  await awaitCondition(async () => await evaluate(inspectWindow) === `https://foodhub.on2go.ca${inPageRoute}`, 'the same-document order route');
  await visit(inPageRoute, retry);
  const hitsBeforeLoss = await evaluate('on2goSmoke.state.hits.length');
  await evaluate('on2goSmoke.state.online = false');
  await retry();
  await awaitCondition(async () => isOffline(await evaluate(inspectWindow)), 'the offline page after a simulated network loss');
  await evaluate('on2goSmoke.state.online = true');
  await visit(inPageRoute, retry);
  assert.equal(await evaluate('on2goSmoke.state.hits.length'), hitsBeforeLoss + 1);
  await navigateWithin("localStorage.setItem('on2go-fixture-profile', 'fake-order-view')");
  const storedPath = await evaluate('on2goSmoke.stored');
  const storedTicket = await openTicket('stored', storedPath, 'Billet de commande', '', '');
  const storedHits = await hitsFor(storedPath);
  // A second request while the first ticket remains open must retain the existing window and load.
  await navigateWithin("document.getElementById('stored').click()");
  assert.equal((await ticketStatus()).id, storedTicket.id);
  assert.equal(await evaluate('on2goSmoke.windowCount()'), 2);
  assert.equal(await hitsFor(storedPath), storedHits);
  await returnToOrders(inPageRoute, () => evaluate('on2goSmoke.ticket().close()'));

  const directPath = await evaluate("on2goSmoke.direct + '?copy=RPR&autoprint=0'");
  await openTicket('direct', directPath, 'Copie du billet direct', 'RPR', '0');
  await returnToOrders(inPageRoute, async () => {
    await evaluate('on2goSmoke.clickTicketClose()');
    await awaitCondition(async () => await navigateWithin("localStorage.getItem('on2go-fixture-closed')") === 'clicked', 'the click on the ticket’s Close control');
    console.log('Observed the ticket Close control click.');
  });

  for (const blocked of ['external', 'other']) {
    await pointerClick(blocked);
    await awaitCondition(async () => await navigateWithin('document.documentElement.dataset.clicked') === blocked, 'the blocked link click');
    assert.equal(await evaluate('on2goSmoke.windowCount()'), 1);
    assert.equal(await evaluate(inspectWindow), 'https://foodhub.on2go.ca' + inPageRoute);
  }
  assert.deepEqual(await evaluate('on2goSmoke.state.external'), []);
  assert.deepEqual(await evaluate('on2goSmoke.state.unexpected'), []);
  assert.equal(await evaluate('on2goSmoke.state.printRequests'), 0);
  console.log('Packaged ON2GO Hub opened a native window, used Orders, Kitchen and Settings, and restored the exact route after network loss.');
  console.log('Stored and direct ticket links kept their authenticated session and query and returned to Orders. External popups and printing stayed blocked in the fixture.');
} catch (error) {
  if (socket?.readyState === WebSocket.OPEN) {
    const closeWarnings = await evaluate('globalThis.on2goSmoke?.state.closeWarnings').catch(() => null);
    if (closeWarnings?.length) console.error('Ticket renderer:', closeWarnings.join(' '));
  }
  throw error;
} finally {
  socket?.close();
  if (child.exitCode === null && child.pid) {
    const exited = new Promise((done) => child.once('exit', done));
    child.kill();
    await Promise.race([exited, delay(2000)]);
  }
  proxy.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 4 });
}
