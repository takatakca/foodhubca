import assert from 'node:assert/strict';

const SCREENS = '/api/foodhub/screens';
const KITCHENS = [
  { code: 'A11Y_WALL_A', name: 'Fixture Kitchen A' },
  { code: 'A11Y_WALL_B', name: 'Fixture Kitchen B' },
];
const COPY = {
  fr: { grid: '16 écrans', tabs: 'Un grand écran, les autres en onglets', online: 'Relais en ligne', login: 'Connexion requise', error: 'Erreur signalée', never: 'En attente du relais', kitchen: 'Cuisine configurée' },
  en: { grid: '16 screens', tabs: 'One big screen, the others as tabs', online: 'Relay online', login: 'Sign-in needed', error: 'Reported error', never: 'Waiting for relay', kitchen: 'Configured kitchen' },
};
const slots = Array.from({ length: 16 }, (_, i) => `s${String(i + 1).padStart(2, '0')}`);
const tileAt = (slot) => `section[data-screen-id="${slot}"]:has(iframe)`;
const tabAt = (i) => `[role="tablist"] > [role="tab"]:nth-child(${i + 1})`;

// ariaSnapshot() omits accessible descriptions. Chromium's computed accessibility tree includes them.
async function accessibleDescription(session, selector) {
  const { root } = await session.send('DOM.getDocument');
  const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  assert.notEqual(nodeId, 0, selector);
  const { nodes } = await session.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
  const [node] = nodes;
  assert.ok(node?.name?.value, `Missing accessible name for ${selector}`);
  return node.description?.value;
}

export async function verifyScreensWallStatus({ call, newContext, appUrl, relayUrl, token }) {
  for (const [i, location] of KITCHENS.entries()) {
    const saved = await call('POST', '/api/foodhub/catalog', { body: { location } });
    assert.equal(saved.status, 200);
    const setup = await call('POST', `${SCREENS}/setup`, { body: { baseUrl: relayUrl, locationCode: location.code, start: i * 8 + 1, counts: { doordash: 3, ubereats: 3, skip: 2 } } });
    assert.equal(setup.status, 200, setup.json?.error);
    assert.equal(setup.json?.created, 8);
  }

  async function report(screens) {
    // A healthy web relay reports its platform's orders view; without one the console says the order count is unverified.
    const reported = screens.map((screen) => (screen.state === 'ok' ? { title: 'Orders', ...screen } : screen));
    const pulse = await call('POST', `${SCREENS}/heartbeat`, { auth: false, headers: { authorization: `Bearer ${token}` }, body: { screens: reported } });
    assert.equal(pulse.status, 200);
    assert.deepEqual(pulse.json?.unknown, []);
  }

  for (const [lang, copy] of Object.entries(COPY)) {
    await report(slots.filter((id) => id !== 's15').map((id) => ({ id, state: id === 's16' ? 'login' : id === 's04' ? 'crashed' : 'ok' })));
    const context = await newContext('owner', { viewport: { width: 1500, height: 950 } });
    try {
      await context.addCookies([{ name: 'fh_lang', value: lang, url: appUrl }]);
      const page = await context.newPage();
      await page.goto(`${appUrl}/stores/screens`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('status').filter({ hasText: /16 écran\(s\) affiché\(s\) sur 16|16 of 16 screens shown/ }).waitFor();
      await page.getByTitle(copy.grid, { exact: true }).press('Enter');
      await page.locator(tileAt('s16')).waitFor();
      assert.equal(await page.locator(`iframe[src^="${relayUrl}/s"]`).count(), 16);
      const paths = await page.locator('section[data-screen-id] iframe').evaluateAll((frames) =>
        frames.map((frame) => [frame.closest('section').dataset.screenId, new URL(frame.src).pathname]));
      assert.deepEqual(paths.sort(), slots.map((id) => [id, `/${id}/`]));
      const session = await context.newCDPSession(page);
      const descriptions = slots.map((id, i) => {
        const status = id === 's16' ? copy.login : id === 's15' ? copy.never : id === 's04' ? copy.error : copy.online;
        return `${status}. ${copy.kitchen} (${KITCHENS[Math.floor(i / 8)].name})`;
      });
      for (const [i, id] of slots.entries()) {
        assert.equal(await accessibleDescription(session, tileAt(id)), descriptions[i]);
      }
      assert.equal(await page.locator(`${tileAt('s01')} header`).getByText(copy.online, { exact: true }).count(), 0);

      await page.getByTitle(copy.tabs, { exact: true }).press('Enter');
      await page.locator(tabAt(15)).waitFor();
      for (const [i] of slots.entries()) {
        assert.equal(await accessibleDescription(session, tabAt(i)), descriptions[i]);
      }
      const tab = page.locator(tabAt(15));
      await tab.press('Enter');
      assert.equal(await tab.getAttribute('aria-selected'), 'true');
      const focusedTile = page.locator(tileAt('s16'));
      await focusedTile.getByText(copy.login, { exact: true }).waitFor();
      assert.equal(await accessibleDescription(session, tileAt('s16')), descriptions[15]);

      const frame = await focusedTile.locator('iframe').elementHandle();
      const displayed = await frame.getAttribute('src');
      await report([{ id: 's16', state: 'ok' }]);
      await focusedTile.getByText(copy.online, { exact: true }).waitFor({ timeout: 20000 });
      const updated = `${copy.online}. ${copy.kitchen} (${KITCHENS[1].name})`;
      assert.equal(await accessibleDescription(session, tabAt(15)), updated);
      assert.equal(await accessibleDescription(session, tileAt('s16')), updated);
      assert.equal(await accessibleDescription(session, tabAt(14)), descriptions[14]);
      assert.equal(await tab.evaluate((node) => node === document.activeElement), true);
      assert.ok(await frame.evaluate((node) => node.isConnected) && await frame.getAttribute('src') === displayed,
        'A relay status poll must not navigate or replace the active frame');
      console.log(`  PASS screen wall ${lang} — 16 grid descriptions, 16 tab descriptions, keyboard selection and updated relay status`);
    } finally {
      await context.close();
    }
  }

  // /grille polls even in focus mode. A historical tile must never open as a working relay.
  const context = await newContext('owner', { viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    await page.clock.install();
    let polls = 0;
    await page.route('**/api/foodhub/screens', async (route) => {
      polls++;
      if (polls > 2) return route.fulfill({ status: 503, json: { ok: false } });
      const viewUrl = `${relayUrl}/s16/?fh_exp=4000000000&fh_sig=fixture-${polls}`;
      await route.fulfill({ json: { screens: [{ id: 's16', platform: 'skip', locationCode: 'A11Y_WALL_B',
        name: 'Demo', viewUrl, status: polls === 1 ? 'login_required' : 'online' }] } });
    });
    await page.goto(`${appUrl}/grille`, { waitUntil: 'domcontentloaded' });
    await page.getByTitle('Travailler dans cet écran').click();
    await page.locator('header').getByText(/Connexion requise/).waitFor();
    const frame = await page.locator('main > iframe').elementHandle();
    const displayed = await frame.getAttribute('src');
    await page.clock.fastForward(20000);
    await page.locator('header').getByText(/En ligne/).waitFor();
    assert.ok(await frame.evaluate((node) => node.isConnected) && await frame.getAttribute('src') === displayed);
    assert.ok((await page.getByRole('link', { name: /Ouvrir seul/ }).getAttribute('href')).endsWith('fixture-2'));
    await page.clock.fastForward(20000);
    await page.getByRole('alert').filter({ hasText: /Référence du 2026-12-12/ }).waitFor();
    assert.equal(await page.locator('main iframe').count(), 0);
    assert.equal(await page.locator('article button:enabled').count(), 0);
    assert.match(await page.locator('header').innerText(), /Inventaire courant non confirmé/);
    console.log('  PASS /grille — focus survives a status update; stale fallback stays historical and disabled');
  } finally {
    await context.close();
  }

  // A current authorization failure clears the focused iframe and cannot be mistaken for an empty inventory.
  const deniedContext = await newContext('owner', { viewport: { width: 1280, height: 800 } });
  try {
    const page = await deniedContext.newPage();
    await page.clock.install();
    let denied = false;
    await page.route('**/api/foodhub/screens', async (route) => {
      if (denied) return route.fulfill({ status: 403, json: { ok: false, error: 'Fixture permission revoked' } });
      return route.fulfill({ json: { screens: [{ id: 's16', platform: 'skip', locationCode: 'A11Y_WALL_B',
        name: 'Authorized screen', viewUrl: `${relayUrl}/s16/`, status: 'online' }] } });
    });
    await page.goto(`${appUrl}/grille`, { waitUntil: 'domcontentloaded' });
    await page.getByTitle('Travailler dans cet écran').click();
    await page.locator('main > iframe').waitFor();
    denied = true;
    await page.clock.fastForward(20_000);
    await page.getByRole('alert').filter({ hasText: /Accès refusé à l’inventaire/ }).waitFor();
    assert.equal(await page.locator('main iframe').count(), 0, 'A revoked inventory must unmount focused frames');
    assert.equal(await page.locator('article button:enabled').count(), 0, 'Historical fallback must not be interactive');
    assert.match(await page.locator('header').innerText(), /Inventaire courant non confirmé/);
  } finally {
    await deniedContext.close();
  }

  // A successful, authorized empty response is not an outage and must not show the dated fallback.
  const emptyContext = await newContext('owner', { viewport: { width: 1280, height: 800 } });
  try {
    const page = await emptyContext.newPage();
    await page.route('**/api/foodhub/screens', (route) => route.fulfill({ json: { screens: [] } }));
    await page.goto(`${appUrl}/grille`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Aucune tuile dans l’inventaire autorisé.', { exact: true }).waitFor();
    assert.match(await page.locator('header').innerText(), /^.*0 tuiles.*$/s);
    assert.equal(await page.locator('main > p[role="alert"]').count(), 0, 'An authorized empty inventory must not show the stale/outage warning');
    assert.equal(await page.locator('article').count(), 0);
  } finally {
    await emptyContext.close();
  }
}
