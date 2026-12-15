import assert from 'node:assert/strict';

// Run only against the local ordering page seeded by a11y-check. Intercept checkout:
// this exercises the actual browser UI without creating an order or a payment.
export async function verifyStorefrontQuote(browser, app, slug) {
  assert.equal(new URL(app).hostname, '127.0.0.1');
  for (const lang of ['fr', 'en']) {
    const fr = lang === 'fr';
    const context = await browser.newContext({ viewport: { width: fr ? 375 : 1280, height: 812 }, serviceWorkers: 'block' });
    try {
      const submitted = [];
      await context.route('**/*', (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== app) return route.abort();
        if (url.pathname !== '/api/storefront/checkout') return route.continue();
        submitted.push(req.postDataJSON());
        return route.fulfill({ status: 409, json: { ok: false, reason: 'price_changed', error: 'Changed' } });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.addInitScript((slug) => localStorage.setItem('sf_cart:' + slug, JSON.stringify([
        null, { key: 'old', ref: 'a11y-juice', qty: 1, picks: { gone: { extra: 1 } } },
        { key: 'keep', ref: 'a11y-plate', qty: 1, picks: {} },
      ])), slug);
      await page.goto(app + '/commander/' + slug + '?lang=' + lang);
      await page.getByRole('alert').filter({ hasText: fr ? 'Vérifiez votre panier' : 'review your cart' }).waitFor();
      await page.getByRole('button', { name: fr ? /Voir le panier/ : /View cart/ }).click();
      const dialog = page.getByRole('dialog');
      // $10.06 + $0.50 GST + $1.00 QST. Rounding the combined rate gives a cent too much.
      assert.equal(await dialog.locator('dd').last().innerText(), fr ? '11,56 $' : '$11.56');
      await dialog.locator('input[autocomplete="name"]').fill('Test');
      await dialog.locator('input[type="tel"]').fill('5145550100');
      const submit = dialog.getByRole('button', { name: fr ? 'Passer la commande' : 'Place order' });
      await submit.click();
      await dialog.getByRole('button', { name: fr ? 'Actualiser le menu' : 'Refresh menu' }).waitFor();
      assert.equal(await submit.isDisabled(), true);
      assert.equal(submitted.length, 1);
      assert.equal(submitted[0].expectedTotalCents, 1156);
      assert.deepEqual(submitted[0].lines, [{ ref: 'a11y-plate', qty: 1, options: [] }]);
      console.log('  PASS  Ordering page ' + lang + ' (saved cart, component tax, total confirmation and stale quote)');
    } finally {
      await context.close();
    }
  }
}
