import assert from 'node:assert/strict';

/** Exercise the real tablet list with a controllable clock and only synthetic device responses. */
export async function checkTabletStatus(page, { url, locationCode, lang, canManage }) {
  const english = lang === 'en';
  const tablet = {
    id: 'fixture-kitchen-tablet', name: 'Fixture kitchen tablet', locationCode,
    enrolledAt: new Date(Date.now() - 86_400_000).toISOString(), enrolledBy: 'Fixture',
    lastSeenAt: new Date().toISOString(), status: 'online',
    soundOn: true, visible: true, battery: 0.83, signedIn: 'Fixture cook',
  };
  const online = english ? 'Online' : 'En ligne';
  const sound = english ? 'Sound on' : 'Son actif';
  const unverified = english ? 'Status unverified' : 'État non vérifié';
  const listUnavailable = english ? 'The tablet list is unavailable.' : 'La liste des tablettes est indisponible.';
  const statusUnavailable = english ? 'Current tablet status is unavailable.' : 'L’état actuel des tablettes est indisponible.';
  const enrol = page.getByRole('button', { name: english ? 'Enrol this screen' : 'Enregistrer cet écran', exact: true });
  const section = page.locator('section').filter({ hasText: tablet.name });
  const pairLabel = english ? 'Pair the Android app' : 'Jumeler l’application Android';
  const pair = section.getByRole('button', { name: pairLabel });
  const badge = (text) => section.getByText(text, { exact: true });
  const success = (device) => ({ json: { ok: true, thisDevice: null, devices: [device] } });
  const failure = { status: 503, json: { ok: false, error: 'Fixture tablet service unavailable' } };
  const devicesRead = (request) => new URL(request.url()).pathname === '/api/foodhub/devices' && request.method() === 'GET';
  let reply = failure;
  let holdNext = false;
  let releaseLate;
  const late = new Promise((resolve) => { releaseLate = resolve; });
  await page.clock.install();
  await page.route('**/api/foodhub/devices', async (route) => {
    assert.ok(devicesRead(route.request()), 'The tablet status check only reads the inventory');
    if (holdNext) {
      holdNext = false;
      await late;
      await route.fulfill(success({ ...tablet, name: 'Obsolete tablet response' }));
    } else {
      await route.fulfill(reply);
    }
  });
  // The list polls once every 15 s. Wait for the request so the next fixture is never selected too early.
  async function poll() {
    await Promise.all([page.waitForRequest(devicesRead), page.clock.fastForward(15_000)]);
  }

  try {
    await page.goto(url);
    await page.getByText(listUnavailable, { exact: false }).waitFor();
    assert.equal(await enrol.count(), 0, 'A failed initial read cannot establish that this screen can enrol');
    assert.equal(await page.getByRole('button', { name: pairLabel }).count(), 0);

    reply = success(tablet);
    await poll();
    await badge(online).waitFor();
    await badge(sound).waitFor();
    await badge(tablet.signedIn).waitFor();
    assert.equal(await enrol.count(), canManage ? 1 : 0, 'Respect the viewer’s tablet-management permission');
    assert.equal(await pair.count(), canManage ? 1 : 0);
    if (canManage) {
      let requests = 0;
      const fixture = 'DEMO2345';
      await page.route('**/api/foodhub/devices/pair-code', async (route) => {
        requests++;
        assert.equal(route.request().method(), 'POST');
        assert.deepEqual(route.request().postDataJSON(), { name: 'Kitchen Android', locationCode });
        const expiresAt = await page.evaluate(() => new Date(Date.now() + 35000).toISOString());
        await route.fulfill({ json: { ok: true, code: fixture, expiresAt, locationCode } });
      });
      const dialog = page.getByRole('dialog', { name: pairLabel });
      const create = dialog.getByRole('button', { name: english ? 'Create code' : 'Créer le code' });
      await pair.click();
      await dialog.getByText(locationCode, { exact: false }).first().waitFor();
      await dialog.getByText(english ? /8-character code/ : /code de 8 caractères/).waitFor();
      assert.equal(await create.isDisabled(), true);
      assert.equal(requests, 0);
      await dialog.getByRole('textbox').fill(' Kitchen Android ');
      await create.click();
      await dialog.getByText(fixture).waitFor();
      assert.equal(requests, 1);
      reply = failure;
      await poll();
      await page.getByText(statusUnavailable, { exact: false }).waitFor();
      assert.equal(await dialog.getByText(fixture).isVisible(), true, 'An interrupted inventory poll must not lose an issued code');
      reply = success(tablet);
      await poll();
      await badge(online).waitFor();
      await page.clock.fastForward(5500);
      await dialog.waitFor({ state: 'hidden' });
      await pair.click();
      assert.equal(await dialog.getByRole('textbox').inputValue(), '');
      assert.equal(await page.getByText(fixture).count(), 0);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(requests, 1);
    }

    holdNext = true;
    await poll();
    reply = failure;
    await poll();
    await page.getByText(statusUnavailable, { exact: false }).waitFor();
    await badge(unverified).waitFor();
    await section.getByText(english ? /Last heartbeat/ : /Dernier signal/).waitFor();
    for (const signal of [online, sound, 'Visible', '83 %', tablet.signedIn]) {
      assert.equal(await badge(signal).count(), 0, 'A failed refresh left current telemetry on the tablet card: ' + signal);
    }
    assert.equal(await enrol.count(), 0, 'An unavailable current identity cannot enable enrolment');
    assert.equal(await pair.count(), 0);

    const completed = page.waitForResponse((response) => devicesRead(response.request()) && response.status() === 200);
    releaseLate();
    await (await completed).finished();
    // Allow fetch, React and the browser to apply a late response before inspecting the DOM.
    await page.clock.runFor(50);
    await badge(unverified).waitFor();
    assert.equal(await page.getByText('Obsolete tablet response', { exact: true }).count(), 0);

    reply = success({ ...tablet, status: 'offline' });
    await poll();
    await section.getByText(english ? /^Offline ·/ : /^Hors ligne ·/).waitFor();
    assert.equal(await badge(unverified).count(), 0);
    assert.equal(await page.getByText(statusUnavailable, { exact: false }).count(), 0);
    assert.equal(await badge(sound).count(), 0, 'The offline tablet can only show sound as historical telemetry');

    if (canManage) {
      await pair.click();
      const dialog = page.getByRole('dialog', { name: pairLabel });
      await dialog.getByRole('textbox').fill('Kitchen Android');
      await dialog.getByRole('button', { name: english ? 'Create code' : 'Créer le code' }).click();
      await dialog.getByText('DEMO2345').waitFor();
    }
    reply = { status: 403, json: { ok: false, error: 'Fixture permission revoked' } };
    await poll();
    await page.getByText(listUnavailable, { exact: false }).waitFor();
    assert.equal(await section.count(), 0, 'A forbidden read clears the previous inventory');
    assert.equal(await page.getByText('DEMO2345').count(), 0, 'Revoked access closes the pairing dialog');
    assert.equal(await enrol.count(), 0);
  } finally {
    releaseLate();
  }
}
