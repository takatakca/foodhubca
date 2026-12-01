import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { verifyPairs } from '../deploy/screens/verify-pairs.mjs';

const now = Date.parse('2026-11-30T14:30:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const running = { browserRunning: true, agentRunning: true, portOpen: true };

function fixture(ms = now) {
  return {
    pc: { capturedAt: iso(ms - 500), screens: [
      { id: 'uber-1', installedPlatform: 'uber', observedPlatform: 'ubereats', observedAt: iso(ms - 800), ...running },
      { id: 'extra-pc', installedPlatform: 'skip', observedPlatform: 'skip', observedAt: iso(ms - 700), ...running },
    ] },
    screens: { ok: true, screens: [
      { id: 's01', platform: 'ubereats', locationCode: 'SAME_KITCHEN', status: 'online', state: 'ok', lastSeenAt: iso(ms - 2_000), name: 'PRIVATE-FIXTURE-NAME' },
      { id: 's02', platform: 'doordash', locationCode: 'SAME_KITCHEN', status: 'online', state: 'ok', mode: 'web', lastSeenAt: iso(ms - 2_000), name: 'PRIVATE-OTHER-NAME' },
    ] },
    devices: { ok: true, devices: [
      { id: 'tablet-1', locationCode: 'SAME_KITCHEN', status: 'online', revoked: false, enrolledAt: iso(ms - 180_000), lastSeenAt: iso(ms - 2_000), soundOn: null, visible: null, signedIn: 'PRIVATE-FIXTURE-ACCOUNT' },
      { id: 'tablet-2', locationCode: 'SAME_KITCHEN', status: 'online', revoked: false, enrolledAt: iso(ms - 180_000), lastSeenAt: iso(ms - 2_000), soundOn: null, visible: null, signedIn: 'PRIVATE-OTHER-ACCOUNT' },
    ] },
    pairs: { pairs: [{ pcScreenId: 'uber-1', screenId: 's01', deviceId: 'tablet-1' }] },
    expected: 1,
  };
}

describe('offline relay pairing evidence', () => {
  it('corroborates explicitly paired legacy IDs and reports unrelated inventory without leaking account fields', () => {
    const result = verifyPairs(fixture(), now);
    expect(result).toMatchObject({
      ok: true,
      expected: 1,
      counts: { pcScreens: 2, hubScreens: 2, hubDevices: 2, witnessed: 1, verified: 1 },
      unmatchedPcScreens: ['extra-pc'],
      unmatchedHubScreens: ['s02'],
      unmatchedHubDeviceCount: 1,
      pairs: [{ row: 1, pcScreenId: 'uber-1', screenId: 's01', deviceId: 'tablet-1', status: 'verified', issues: [] }],
    });
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE-|SAME_KITCHEN/);
  });

  it('requires an explicit witness triple even if IDs and kitchens could align', () => {
    const input = fixture();
    input.pc.screens[0].id = 's01';
    const guessed = { screenId: 's01', deviceId: 'tablet-1' };
    const result = verifyPairs({ ...input, pairs: { pairs: [guessed] } }, now);
    expect(result).toMatchObject({
      ok: false,
      unmatchedPcScreens: ['extra-pc', 's01'],
      pairs: [{ pcScreenId: null, status: 'unverified', issues: ['invalid_witness_ids', 'missing_pc_screen'] }],
    });
    expect(verifyPairs({ ...input, pairs: { pairs: [] } }, now)).toMatchObject({ ok: false, issues: ['unexpected_witness_count'] });
  });

  it('accepts a 16-pair witness in a 54-screen inventory', () => {
    const input = fixture();
    const indices = Array.from({ length: 54 }, (_, index) => index + 1);
    input.pc.screens = indices.map((n) => ({ ...input.pc.screens[0], id: `pc-${n}` }));
    input.screens.screens = indices.map((n) => ({ ...input.screens.screens[0], id: `hub-${n}` }));
    input.devices.devices = indices.map((n) => ({ ...input.devices.devices[0], id: `tablet-${n}` }));
    input.pairs.pairs = indices.slice(0, 16).map((n) => ({ pcScreenId: `pc-${n}`, screenId: `hub-${n}`, deviceId: `tablet-${n}` }));
    const result = verifyPairs({ ...input, expected: undefined }, now);
    expect(result).toMatchObject({ ok: true, expected: 16, counts: { verified: 16 }, unmatchedHubDeviceCount: 38 });
    expect(result.unmatchedPcScreens).toHaveLength(38);
    expect(result.unmatchedHubScreens).toHaveLength(38);
  });

  it('uses the portal observed on the running slot after its platform changes', () => {
    const input = fixture();
    input.pc.screens[0].installedPlatform = 'doordash';
    expect(verifyPairs(input, now)).toMatchObject({ ok: true, counts: { verified: 1 } });

    input.pc.screens[0].observedPlatform = 'doordash';
    expect(verifyPairs(input, now).pairs[0].issues).toEqual(['provider_mismatch']);
  });

  it('retains unknown Hub assignments and ambiguous foreground reports as unverified', () => {
    const input = fixture();
    Object.assign(input.screens.screens[0], { platform: 'other', foregroundUncertain: true });
    expect(verifyPairs(input, now).pairs[0].issues).toEqual(['hub_screen_foreground_unverified', 'hub_provider_unverified']);
  });

  it.each(['uber', 'doordash'])('cannot use the installation platform %s from a legacy or unreadable PC snapshot', (platform) => {
    const input = fixture();
    const oldRow = { id: 'uber-1', platform, ...running };
    for (const row of [oldRow, { ...oldRow, observedPlatform: null, observedAt: null }, { ...oldRow, observedPlatform: 'other' }]) {
      expect(verifyPairs({ ...input, pc: { ...input.pc, screens: [row] } }, now)).toMatchObject({
        ok: false, pairs: [{ issues: ['pc_provider_unobserved'] }],
      });
    }
  });

  it.each([null, 'not-a-date', iso(now + 1), iso(now - 400), iso(now - 120_001)])(
    'rejects an unavailable or stale PC observation time %s', (observedAt) => {
      const input = fixture();
      Object.assign(input.pc.screens[0], { observedAt });
      expect(verifyPairs(input, now).pairs[0].issues).toEqual(['pc_provider_observation_unverified']);
    },
  );

  it('keeps unchanged legacy witness triples and honors an explicitly recorded witness time', () => {
    const input = fixture();
    expect(verifyPairs(input, now).ok).toBe(true);
    Object.assign(input.pairs.pairs[0], { witnessedAt: iso(now - 86_400_000) });
    expect(verifyPairs(input, now).ok).toBe(true);
    Object.assign(input.pairs.pairs[0], { witnessedAt: iso(now + 1_000) });
    expect(verifyPairs(input, now).pairs[0].issues).toEqual(['binding_witness_unverified']);
  });

  it('requires a new physical witness and observations of the confirmed store or kitchen binding', () => {
    const input = fixture();
    const bindingConfirmedAt = iso(now - 10_000);
    const screen = input.screens.screens[0];
    Object.assign(screen, { bindingRevision: 'revision-b', bindingConfirmedAt, bindingConfirmationId: null });
    expect(verifyPairs(input, now).pairs[0].issues).toEqual(['binding_witness_unverified']);
    for (const witnessedAt of [iso(now - 20_000), bindingConfirmedAt, iso(now), 'bad-time']) {
      Object.assign(input.pairs.pairs[0], { witnessedAt });
      expect(verifyPairs(input, now).pairs[0].issues).toEqual(['binding_witness_unverified']);
    }
    Object.assign(input.pairs.pairs[0], { witnessedAt: iso(now - 8_000) });
    expect(verifyPairs(input, now).ok).toBe(true);

    screen.lastSeenAt = bindingConfirmedAt;
    expect(verifyPairs(input, now).pairs[0].issues).toEqual(['binding_observation_unverified']);
    screen.lastSeenAt = iso(now - 2_000);
    input.pc.screens[0].observedAt = iso(now - 12_000);
    expect(verifyPairs(input, now).pairs[0].issues).toEqual(['binding_observation_unverified']);
    input.pc.screens[0].observedAt = iso(now - 800);
    input.devices.devices[0].lastSeenAt = iso(now - 11_000);
    expect(verifyPairs(input, now).pairs[0].issues).toEqual(['binding_observation_unverified']);
    Object.assign(screen, { bindingConfirmedAt: null, bindingConfirmationId: 'pending' });
    expect(verifyPairs(input, now).pairs[0].issues).toEqual(['binding_confirmation_pending']);
    Object.assign(screen, { bindingConfirmationId: null });
    expect(verifyPairs(input, now).pairs[0].issues).toEqual(['binding_confirmation_unverified']);
  });

  it('rejects duplicate assignments in each witness namespace and duplicate inventory IDs', () => {
    const duplicateClaims = fixture();
    duplicateClaims.pairs.pairs.push({ ...duplicateClaims.pairs.pairs[0] });
    duplicateClaims.expected = 2;
    const result = verifyPairs(duplicateClaims, now);
    expect(result.ok).toBe(false);
    for (const pair of result.pairs) {
      expect(pair).toMatchObject({
        status: 'unverified',
        issues: ['pc_screen_claimed_more_than_once', 'screen_claimed_more_than_once', 'device_claimed_more_than_once'],
      });
    }
    const duplicateInventory = fixture();
    duplicateInventory.pc.screens.push({ ...duplicateInventory.pc.screens[0] });
    duplicateInventory.screens.screens.push({ ...duplicateInventory.screens.screens[0] });
    duplicateInventory.devices.devices.push({ ...duplicateInventory.devices.devices[0] });
    const duplicated = verifyPairs(duplicateInventory, now);
    expect(duplicated).toMatchObject({
      ok: false,
      issues: ['duplicate_pc_screen_id', 'duplicate_hub_screen_id', 'duplicate_hub_device_id'],
      pairs: [{ status: 'unverified', issues: ['pc_screen_id_not_unique', 'hub_screen_id_not_unique', 'device_id_not_unique'] }],
    });
  });

  it('rejects missing, nonrunning, mismatched, login-required and revoked records', () => {
    const missing = fixture();
    missing.pairs.pairs[0] = { pcScreenId: 'unknown-pc', screenId: 'unknown-hub', deviceId: 'unknown-device' };
    expect(verifyPairs(missing, now).pairs[0]).toMatchObject({
      pcScreenId: null, screenId: null, deviceId: null, status: 'unverified',
      issues: ['missing_pc_screen', 'missing_hub_screen', 'missing_hub_device'],
    });
    const unhealthy = fixture();
    Object.assign(unhealthy.pc.screens[0], { agentRunning: false, observedPlatform: 'skip' });
    Object.assign(unhealthy.screens.screens[0], { state: 'login' });
    Object.assign(unhealthy.devices.devices[0], { locationCode: 'OTHER_KITCHEN', revoked: true });
    expect(verifyPairs(unhealthy, now).pairs[0]).toMatchObject({
      status: 'unverified',
      issues: ['pc_screen_not_running', 'hub_screen_not_online', 'hub_device_not_online', 'provider_mismatch', 'kitchen_mismatch'],
    });
  });

  it('rejects invalid identifier fields without repeating their supplied contents', () => {
    const input = fixture();
    input.pc.screens.push({ ...input.pc.screens[0], id: 'UNUSABLE-PC-ID\n' });
    input.pairs.pairs[0].deviceId = 'not a stock id or content to include';
    const result = verifyPairs(input, now);
    expect(result).toMatchObject({ ok: false, issues: ['invalid_pc_screen_id'], pairs: [{ issues: ['invalid_witness_ids', 'missing_hub_device'] }] });
    expect(JSON.stringify(result)).not.toMatch(/UNUSABLE-PC-ID|content to include/);
  });

  it('requires both heartbeats to be valid and fresh at capture time and actual review time', () => {
    const boundary = fixture();
    boundary.screens.screens[0].lastSeenAt = iso(now - 120_000);
    boundary.devices.devices[0].lastSeenAt = iso(now - 90_000);
    expect(verifyPairs(boundary, now).ok).toBe(true);
    expect(verifyPairs(boundary, now + 1).pairs[0].issues).toEqual([
      'hub_screen_heartbeat_unverified', 'hub_device_heartbeat_unverified',
    ]);
    const badTimes = fixture();
    badTimes.screens.screens[0].lastSeenAt = iso(now - 100); // after the PC capture
    badTimes.devices.devices[0].lastSeenAt = '2026-11-31T14:29:58Z';
    expect(verifyPairs(badTimes, now).pairs[0].issues).toEqual([
      'hub_screen_heartbeat_unverified', 'hub_device_heartbeat_unverified',
    ]);
    expect(verifyPairs(fixture(now - 120_000), now).ok).toBe(false);
    expect(verifyPairs(fixture(now + 1000), now).issues).toContain('invalid_pc_capture_time');
  });

  it.each([undefined, 'unrecognized'])('rejects screen state %s despite an online summary', (state) => {
    const input = fixture();
    const screens = [...input.screens.screens];
    expect(verifyPairs({
      ...input, screens: { ok: true, screens: [{ ...screens[0], state }, screens[1]] },
    }, now).pairs[0].issues).toEqual(['hub_screen_not_online']);
  });

  it('requires a web screen and affirmative post-enrollment tablet heartbeat evidence', () => {
    const input = fixture();
    const android = { ...input.screens.screens[0], mode: 'android' };
    expect(verifyPairs({ ...input, screens: { ok: true, screens: [android] } }, now).pairs[0].issues).toEqual(['hub_screen_not_web_relay']);

    const { soundOn, visible, ...enrollment } = input.devices.devices[0];
    const devices = [{ ...enrollment, enrolledAt: iso(now - 2_001) }];
    // Enrollment itself can stamp lastSeenAt just after enrolledAt, without ever receiving a tablet heartbeat.
    expect(verifyPairs({ ...input, devices: { ok: true, devices } }, now).pairs[0].issues).toEqual(['hub_device_no_post_enrollment_heartbeat']);
    expect(verifyPairs({
      ...input, devices: { ok: true, devices: [{ ...devices[0], soundOn, visible, enrolledAt: devices[0].lastSeenAt }] },
    }, now).pairs[0].issues).toEqual(['hub_device_no_post_enrollment_heartbeat']);
  });

  it('rejects failed protected reads and wrong input roots', () => {
    const input = fixture();
    expect(() => verifyPairs({ ...input, screens: { ok: false, screens: [] } }, now)).toThrow('Invalid Food Hub screens snapshot');
    expect(() => verifyPairs({ ...input, devices: input.devices.devices }, now)).toThrow('Invalid Food Hub devices snapshot');
    expect(() => verifyPairs({ ...input, pairs: undefined }, now)).toThrow('Invalid witness snapshot');
  });

  it('runs from local files and returns failure when evidence or CLI inputs are invalid', () => {
    const dir = mkdtempSync(join(tmpdir(), 'foodhub-relay-pairs-'));
    const entry = fileURLToPath(new URL('../deploy/screens/verify-pairs.mjs', import.meta.url));
    const run = (args: string[]) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', timeout: 5_000 });
    try {
      const input = fixture(Date.now());
      const paths = Object.fromEntries((['pc', 'screens', 'devices', 'pairs'] as const).map((key) => [key, join(dir, `${key}.json`)]));
      for (const key of ['pc', 'screens', 'devices', 'pairs'] as const) writeFileSync(paths[key], `\uFEFF${JSON.stringify(input[key])}`);
      const args = Object.entries(paths).flatMap(([key, file]) => [`--${key}`, file]);
      const success = run([...args, '--expected', '1']);
      expect(success.status, success.stderr).toBe(0);
      expect(JSON.parse(success.stdout)).toMatchObject({ ok: true, counts: { verified: 1 } });

      const defaultCount = run(args);
      expect(defaultCount.status).toBe(1);
      expect(JSON.parse(defaultCount.stdout)).toMatchObject({ ok: false, expected: 16, issues: ['unexpected_witness_count'] });
      expect(run([...args, '--now', iso(now)]).status).toBe(2);
      expect(run(args.slice(0, -2)).status).toBe(2);
      writeFileSync(paths.pairs, '{"notPairs":["PRIVATE-MALFORMED-PAYLOAD"]}');
      const badRoot = run(args);
      expect(badRoot.status).toBe(2);
      expect(badRoot.stderr).toMatch('Invalid witness snapshot');
      expect(badRoot.stderr).not.toMatch('PRIVATE-MALFORMED-PAYLOAD');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
