// Compare private PC and Food Hub snapshots with the owner's explicitly witnessed device pairings.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const DEFAULT_EXPECTED = 16;
// Same freshness limits as lib/foodhub/screens.ts and lib/foodhub/identity/devices.ts.
const SCREEN_MAX_AGE_MS = 120_000;
const DEVICE_MAX_AGE_MS = 90_000;
const INPUTS = ['pc', 'screens', 'devices', 'pairs'];
const USAGE = 'Usage: node deploy/screens/verify-pairs.mjs --pc pc.json --screens screens.json --devices devices.json --pairs pairs.json [--expected 16]';
const STOCK_ID = /^[A-Za-z0-9_-]{2,64}$/;

function stockId(value) {
  return typeof value === 'string' && value === value.trim() && STOCK_ID.test(value) ? value : null;
}

function provider(value) {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (name === 'uber') return 'ubereats';
  return ['ubereats', 'doordash', 'skip'].includes(name) ? name : null;
}

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  const date = value.slice(0, 10);
  const midnight = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(midnight.getTime()) && midnight.toISOString().startsWith(date) ? Date.parse(value) : NaN;
}

function fresh(lastSeen, capturedAt, now, maxAge) {
  const seen = timestamp(lastSeen);
  return seen <= capturedAt && seen <= now && capturedAt - seen <= maxAge && now - seen <= maxAge;
}

function recordedTabletHeartbeat(device) {
  // Enrollment sets its own lastSeenAt, potentially a millisecond later than enrolledAt.
  // The heartbeat writes both keys even when the tablet supplied no telemetry values.
  return timestamp(device.lastSeenAt) > timestamp(device.enrolledAt)
    && Object.hasOwn(device, 'soundOn') && Object.hasOwn(device, 'visible');
}

function collection(snapshot, key, label, fromHub = false) {
  if (!snapshot || !Array.isArray(snapshot[key]) || (fromHub && snapshot.ok !== true)) {
    throw new Error(`Invalid ${label} snapshot. Expected a ${key} array${fromHub ? ' and ok: true' : ''}.`);
  }
  return snapshot[key];
}

function indexIds(rows, field) {
  const byId = new Map();
  const duplicates = new Set();
  let invalid = 0;
  for (const row of rows) {
    const id = stockId(row?.[field]);
    if (!id) invalid++;
    else if (byId.has(id)) duplicates.add(id);
    else byId.set(id, row);
  }
  return { byId, duplicates, invalid };
}

function checkBinding(screen, claim, fromPc, device, capturedAt) {
  if (screen.bindingConfirmationId || screen.status === 'binding_unverified') return 'binding_confirmation_pending';
  const witnessedAt = timestamp(claim?.witnessedAt);
  if (screen.bindingRevision == null && screen.bindingConfirmedAt == null) {
    // Older witness lists have only IDs. If a time was recorded, it must describe an observation before this capture.
    return claim?.witnessedAt === undefined || witnessedAt <= capturedAt ? null : 'binding_witness_unverified';
  }
  const confirmedAt = timestamp(screen.bindingConfirmedAt);
  if (!Number.isFinite(confirmedAt) || confirmedAt > capturedAt) return 'binding_confirmation_unverified';
  if (!(witnessedAt > confirmedAt && witnessedAt <= capturedAt)) return 'binding_witness_unverified';
  // A reassignment keeps the IDs. Signals from before the manager confirmed the new restaurant belong to the old binding.
  if (![fromPc?.observedAt, screen.lastSeenAt, device?.lastSeenAt].every(time => timestamp(time) > confirmedAt)) {
    return 'binding_observation_unverified';
  }
  return null;
}

/** Only the trusted owner's witness assertion establishes a physical pairing. Matching kitchens corroborate it. */
export function verifyPairs({ pc, screens, devices, pairs, expected = DEFAULT_EXPECTED }, now = Date.now()) {
  if (!Number.isSafeInteger(expected) || expected < 1) throw new Error('Expected pair count must be a positive integer.');
  const pcRows = collection(pc, 'screens', 'PC');
  const screenRows = collection(screens, 'screens', 'Food Hub screens', true);
  const deviceRows = collection(devices, 'devices', 'Food Hub devices', true);
  const claims = collection(pairs, 'pairs', 'witness');
  const capturedAt = timestamp(pc.capturedAt);
  const validCapture = Number.isFinite(capturedAt) && capturedAt <= now;
  const pcScreens = indexIds(pcRows, 'id');
  const hubScreens = indexIds(screenRows, 'id');
  const hubDevices = indexIds(deviceRows, 'id');
  const claimedPcScreens = indexIds(claims, 'pcScreenId');
  const claimedScreens = indexIds(claims, 'screenId');
  const claimedDevices = indexIds(claims, 'deviceId');

  const issues = [];
  if (!validCapture) issues.push('invalid_pc_capture_time');
  if (claims.length !== expected) issues.push('unexpected_witness_count');
  for (const [label, index] of [['pc_screen', pcScreens], ['hub_screen', hubScreens], ['hub_device', hubDevices]]) {
    if (index.invalid) issues.push(`invalid_${label}_id`);
    if (index.duplicates.size) issues.push(`duplicate_${label}_id`);
  }

  const results = claims.map((claim, index) => {
    const pcScreenId = stockId(claim?.pcScreenId);
    const screenId = stockId(claim?.screenId);
    const deviceId = stockId(claim?.deviceId);
    const fromPc = pcScreens.byId.get(pcScreenId);
    const screen = hubScreens.byId.get(screenId);
    const device = hubDevices.byId.get(deviceId);
    const failures = [];
    if (!pcScreenId || !screenId || !deviceId) failures.push('invalid_witness_ids');
    if (claimedPcScreens.duplicates.has(pcScreenId)) failures.push('pc_screen_claimed_more_than_once');
    if (claimedScreens.duplicates.has(screenId)) failures.push('screen_claimed_more_than_once');
    if (claimedDevices.duplicates.has(deviceId)) failures.push('device_claimed_more_than_once');
    if (pcScreens.duplicates.has(pcScreenId)) failures.push('pc_screen_id_not_unique');
    if (hubScreens.duplicates.has(screenId)) failures.push('hub_screen_id_not_unique');
    if (hubDevices.duplicates.has(deviceId)) failures.push('device_id_not_unique');
    if (!fromPc) failures.push('missing_pc_screen');
    else if (fromPc.browserRunning !== true || fromPc.agentRunning !== true || fromPc.portOpen !== true) failures.push('pc_screen_not_running');
    if (!screen) failures.push('missing_hub_screen');
    else {
      if (screen.status !== 'online' || screen.state !== 'ok') failures.push('hub_screen_not_online');
      if (screen.foregroundUncertain === true) failures.push('hub_screen_foreground_unverified');
      // The legacy v1 relay was web-only. Current heartbeats record an explicit mode.
      if (screen.mode != null && screen.mode !== 'web') failures.push('hub_screen_not_web_relay');
      if (!validCapture || !fresh(screen.lastSeenAt, capturedAt, now, SCREEN_MAX_AGE_MS)) failures.push('hub_screen_heartbeat_unverified');
    }
    if (!device) failures.push('missing_hub_device');
    else {
      if (device.status !== 'online' || device.revoked) failures.push('hub_device_not_online');
      if (!validCapture || !fresh(device.lastSeenAt, capturedAt, now, DEVICE_MAX_AGE_MS)) failures.push('hub_device_heartbeat_unverified');
      else if (!recordedTabletHeartbeat(device)) failures.push('hub_device_no_post_enrollment_heartbeat');
    }
    if (fromPc && screen) {
      // Older exports have only the platform from screen.json. It stays fixed when Food Hub reassigns the slot.
      const observed = provider(fromPc.observedPlatform);
      const assigned = provider(screen.platform);
      if (!observed) failures.push('pc_provider_unobserved');
      else if (!validCapture || !fresh(fromPc.observedAt, capturedAt, now, SCREEN_MAX_AGE_MS)) failures.push('pc_provider_observation_unverified');
      else if (!assigned) failures.push('hub_provider_unverified');
      else if (observed !== assigned) failures.push('provider_mismatch');
      const bindingIssue = checkBinding(screen, claim, fromPc, device, capturedAt);
      if (bindingIssue) failures.push(bindingIssue);
    }
    if (screen && device && (typeof screen.locationCode !== 'string' || !screen.locationCode.trim() || screen.locationCode !== device.locationCode)) failures.push('kitchen_mismatch');
    return {
      row: index + 1,
      // Unknown witness IDs may be typos or the wrong field. Only echo stock IDs present in an inventory.
      pcScreenId: fromPc ? pcScreenId : null,
      screenId: screen ? screenId : null,
      deviceId: device ? deviceId : null,
      status: failures.length ? 'unverified' : 'verified',
      issues: failures,
    };
  });

  const verified = results.filter((pair) => pair.status === 'verified').length;
  return {
    ok: !issues.length && verified === expected,
    expected,
    counts: { pcScreens: pcRows.length, hubScreens: screenRows.length, hubDevices: deviceRows.length, witnessed: claims.length, verified },
    issues,
    unmatchedPcScreens: [...pcScreens.byId.keys()].filter((id) => !claimedPcScreens.byId.has(id)).sort(),
    unmatchedHubScreens: [...hubScreens.byId.keys()].filter((id) => !claimedScreens.byId.has(id)).sort(),
    unmatchedHubDeviceCount: [...hubDevices.byId.keys()].filter((id) => !claimedDevices.byId.has(id)).length,
    pairs: results,
  };
}

function readSnapshot(file, flag) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`Cannot read --${flag} as a local JSON file.`);
  }
}

function main() {
  const options = Object.fromEntries([...INPUTS, 'expected'].map((name) => [name, { type: 'string' }]));
  let flags;
  try {
    flags = parseArgs({ options, tokens: true });
  } catch {
    throw new Error(USAGE);
  }
  const { values, tokens } = flags;
  if (tokens.length !== new Set(tokens.map((token) => token.name)).size || INPUTS.some((flag) => !values[flag])) {
    throw new Error(USAGE);
  }
  if (values.expected !== undefined && !/^[1-9]\d*$/.test(values.expected)) throw new Error('Expected pair count must be a positive integer.');
  const inputs = Object.fromEntries(INPUTS.map((flag) => [flag, readSnapshot(values[flag], flag)]));
  const result = verifyPairs({ ...inputs, expected: values.expected === undefined ? DEFAULT_EXPECTED : Number(values.expected) });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
