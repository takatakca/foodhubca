import assert from 'node:assert/strict';

const SCREENS = '/api/foodhub/screens';
const KITCHENS = [
  { code: 'A11Y_WALL_A', name: 'Fixture Kitchen A' },
  { code: 'A11Y_WALL_B', name: 'Fixture Kitchen B' },
];
const COPY = {
  fr: { grid: '16 écrans', tabs: 'Un grand écran, les autres en onglets', online: 'Relais en ligne', unknownOrders: 'Compteur indisponible. Ouvrez la vue des commandes sur le portail.', login: 'Connexion requise', error: 'Erreur signalée', never: 'En attente du relais', kitchen: 'Cuisine configurée' },
  en: { grid: '16 screens', tabs: 'One big screen, the others as tabs', online: 'Relay online', unknownOrders: 'Order count unavailable. Open the orders view in the portal.', login: 'Sign-in needed', error: 'Reported error', never: 'Waiting for relay', kitchen: 'Configured kitchen' },
};
const slots = Array.from({ length: 16 }, (_, i) => `s${String(i + 1).padStart(2, '0')}`);
const tileAt = (slot) => `section:has(iframe[src$="/${slot}/"])`;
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
    const pulse = await call('POST', `${SCREENS}/heartbeat`, { auth: false, headers: { authorization: `Bearer ${token}` }, body: { screens } });
    assert.equal(pulse.status, 200);
    assert.deepEqual(pulse.json?.unknown, []);
  }

  // Feed each healthy tile an actual order-view observation. A generic portal badge stays unverified.
  function observation(id) {
    if (id === 's01') return { id, state: 'ok', url: 'https://merchant-portal.doordash.com/merchant/', title: '(9) Merchant portal' };
    const slot = (Number(id.slice(1)) - 1) % 8;
    if (slot < 3) return { id, state: 'ok', url: 'https://merchant-portal.doordash.com/merchant/orders/active', title: 'Active Orders' };
    if (slot < 6) return { id, state: 'ok', url: 'https://merchants.ubereats.com/orders', title: 'Orders' };
    return { id, state: 'ok', mode: 'android', app: 'ca.skipthedishes.dashboard', waiting: 0 };
  }

  for (const [lang, copy] of Object.entries(COPY)) {
    await report(slots.filter((id) => id !== 's15').map((id) => (
      id === 's16' ? { id, state: 'login' } : id === 's04' ? { id, state: 'crashed' } : observation(id)
    )));
    const context = await newContext('owner', { viewport: { width: 1500, height: 950 } });
    try {
      await context.addCookies([{ name: 'fh_lang', value: lang, url: appUrl }]);
      const page = await context.newPage();
      await page.goto(`${appUrl}/stores/screens`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('status').filter({ hasText: /16 écran\(s\) affiché\(s\) sur 16|16 of 16 screens shown/ }).waitFor();
      await page.getByTitle(copy.grid, { exact: true }).press('Enter');
      await page.locator(tileAt('s16')).waitFor();
      assert.equal(await page.locator(`iframe[src^="${relayUrl}/s"]`).count(), 16);
      const session = await context.newCDPSession(page);
      const descriptions = slots.map((id, i) => {
        const status = id === 's01' ? copy.unknownOrders : id === 's16' ? copy.login : id === 's15' ? copy.never : id === 's04' ? copy.error : copy.online;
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

      await report([observation('s16')]);
      await focusedTile.getByText(copy.online, { exact: true }).waitFor({ timeout: 20000 });
      const updated = `${copy.online}. ${copy.kitchen} (${KITCHENS[1].name})`;
      assert.equal(await accessibleDescription(session, tabAt(15)), updated);
      assert.equal(await accessibleDescription(session, tileAt('s16')), updated);
      assert.equal(await accessibleDescription(session, tabAt(14)), descriptions[14]);
      assert.equal(await tab.evaluate((node) => node === document.activeElement), true);
      console.log(`  PASS screen wall ${lang} — 16 grid descriptions, 16 tab descriptions, keyboard selection and updated relay status`);
    } finally {
      await context.close();
    }
  }
}
