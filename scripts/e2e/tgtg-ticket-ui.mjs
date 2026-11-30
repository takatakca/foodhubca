import assert from 'node:assert/strict';

/** A blocked initial popup still leaves the recorded sale's printable ticket reachable by keyboard. */
export async function checkTgtgTicketUi(context, origin) {
  const orderId = '12345678-1234-4abc-8def-123456789abc';
  await context.addInitScript(() => {
    const open = window.open.bind(window);
    window.open = (url, ...args) => url === 'about:blank' ? null : open(url, ...args);
  });
  const page = await context.newPage();
  const handovers = [];
  try {
    await page.route((url) => url.origin === origin && url.pathname === '/api/foodhub/tgtg', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        const codes = new URL(req.url()).searchParams.get('locations')?.split(',').filter(Boolean) ?? [];
        return route.fulfill({ json: { ok: true, days: [], pickups: [], mev: Object.fromEntries(codes.map((code) => [code, true])) } });
      }
      const { action, locationCode, pricePerBag } = req.postDataJSON();
      handovers.push({ action, locationCode, pricePerBag });
      return route.fulfill({ json: { ok: true, pickup: {
        id: orderId, locationCode, at: new Date().toISOString(), quantity: 1, total: pricePerBag,
        existing: 'email', mev: { status: 'accepted', format: 'PAP', saleKey: 'fixture', text80mm: ['Invoice fixture'] },
      } } });
    });
    await page.goto(`${origin}/money/tgtg`);
    // The daily totals form has another price field with the same label.
    const pickup = page.getByRole('heading', { name: 'Sac remis — facture au client', exact: true }).locator('xpath=../..');
    await pickup.getByLabel('Prix client / sac ($)', { exact: true }).fill('5.99');
    const submit = pickup.getByRole('button', { name: 'Sac remis : imprimer la facture', exact: true });
    await submit.press('Enter');
    const outcome = page.getByRole('status').filter({ hasText: 'La vente est enregistrée.' });
    const ticket = outcome.getByRole('link', { name: 'Ouvrir le billet de cette vente', exact: true });
    await ticket.waitFor({ timeout: 10000 });
    assert.equal(await ticket.getAttribute('href'), `/ticket/${orderId}`);
    assert.equal(await ticket.getAttribute('target'), '_blank');
    assert.match(await outcome.innerText(), /après l’impression/);
    await submit.focus();
    await page.keyboard.press('Tab');
    assert.equal(await ticket.evaluate((link) => document.activeElement === link), true);
    assert.equal(handovers.length, 1);
    assert.equal(handovers[0].action, 'pickup');
    assert.equal(handovers[0].pricePerBag, 5.99);
    assert.ok(handovers[0].locationCode);
  } finally {
    await page.close();
  }
}
