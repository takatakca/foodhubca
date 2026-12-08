// The tools around automatic capture (deploy/screens/agent/order-capture.mjs, deploy/screens/generate-lib.mjs):
//  - calibration: the SHAPE of a platform page's JSON, never a value, so a rule can be written without customer data;
//  - the agent reads nothing until Food Hub allows the platform, and hands an order over once even when two answers
//    of the page carry it at the same moment;
//  - the relay kit: every web agent receives the rules file and the two switches, and its image holds every module.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error no bundled types
import yaml from 'js-yaml';
// @ts-expect-error plain ESM module without types
import { calibrationAddress, calibrationLog, captureChannel, captureMode, loadRules, payloadShape, rulePlatform, seenStore } from '../deploy/screens/agent/order-capture.mjs';
// @ts-expect-error plain ESM module without types
import { envTemplate, generate, validateScreens } from '../deploy/screens/generate-lib.mjs';
import { captureExplanation, captureLabel, captureLastText, captureTone } from '../lib/ui/screens-capture';

const KIT = path.join(__dirname, '../deploy/screens');

describe('calibration: shapes, never values', () => {
  const PAYLOAD = { data: { orders: [
    { displayId: 'A1B2', status: 'NEW', total: 1234, tip: null, placed: '2026-12-08T10:00:00Z', consumer: { firstName: 'Marie', phone: '5145550137', email: 'marie@example.test' },
      address: { line1: '4242 rue Fictive', lat: 45.5 }, items: [{ name: 'Bénédictine', qty: 2, price: '12.50', note: '' }] },
    { displayId: 'Z9', status: 'NEW', total: 99.5, consumer: { firstName: 'Jo' }, address: null, items: [] },
  ], byId: { '8f14e45f-ceea-467f-a1b2-000000000001': { ready: true }, '8f14e45f-ceea-467f-a1b2-000000000002': { ready: false } } }, next: null };

  it('names keys, types and list lengths; marks keys missing from some elements; folds maps keyed by data', () => {
    expect(payloadShape(PAYLOAD)).toEqual({
      data: {
        orders: [2, {
          displayId: 'string', status: 'string', total: 'integer|number', 'tip?': 'null', 'placed?': 'string:date',
          consumer: { firstName: 'string', 'phone?': 'string:number', 'email?': 'string' },
          address: 'null|object',
          items: ['0-1', { name: 'string', qty: 'integer', price: 'string:number', note: 'string:empty' }],
        }],
        byId: { '*': { ready: 'boolean' } },
      },
      next: 'null',
    });
  });

  it('never lets a value through: names, phones, emails, addresses, amounts, order numbers, ids', () => {
    const text = JSON.stringify(payloadShape(PAYLOAD));
    for (const value of ['Marie', 'Jo"', '5145550137', 'example.test', '4242', 'Fictive', 'A1B2', 'Z9', 'NEW', '1234', '99.5', '12.50', '45.5', '8f14e45f', 'Bénédictine', '2026']) {
      expect(text, value).not.toContain(value);
    }
  });

  it('a key that is itself data (an email, a number, a sentence) is never printed', () => {
    const shape = payloadShape({ 'marie@example.test': 1, '5145550137': 2, 'Jean Tremblay': 3, total: 4 });
    expect(shape).toEqual({ '*': 'integer' });
    // One odd key among real field names: only that one is hidden.
    expect(payloadShape({ id: 'x', name: 'y', qty: 1, 'order 4521': true })).toEqual({ id: 'string', name: 'string', qty: 'integer', '*': 'boolean' });
    // A big object is treated as a map: its names would be data (customers by first name…).
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`name${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`, { n: i }]));
    expect(payloadShape(many)).toEqual({ '*': { n: 'integer' } });
  });

  it('handles scalars, empty and mixed payloads, and stops at its depth', () => {
    expect(payloadShape('just text')).toBe('string');
    expect(payloadShape(null)).toBe('null');
    expect(payloadShape({})).toEqual({});
    expect(payloadShape([])).toEqual([0, null]);
    expect(payloadShape([1, 'a', { a: 1 }, [2]])).toEqual([4, 'integer|list|object|string']);
    expect(payloadShape({ a: { b: { c: { d: 'secret' } } } }, { depth: 2 })).toEqual({ a: { b: {} } });
    expect(JSON.stringify(payloadShape({ a: { b: { c: { d: 'secret' } } } }, { depth: 2 }))).not.toContain('secret');
  });

  it('an address keeps its origin and path, hides ids in the path, and gives the query NAMES only', () => {
    expect(calibrationAddress('https://merchant-portal.doordash.com/api/v2/stores/27870472/orders/8f14e45f-ceea-467f-a1b2-000000000001?status=NEW&limit=5&q=marie%40example.test'))
      .toEqual({ url: 'https://merchant-portal.doordash.com/api/v2/stores/:id/orders/:id', query: ['limit', 'q', 'status'] });
    expect(calibrationAddress('https://x.test/graphql')).toEqual({ url: 'https://x.test/graphql', query: [] });
    expect(calibrationAddress('https://x.test/c/Marie%20Tremblay/orders?marie%40example.test=1')).toEqual({ url: 'https://x.test/c/:id/orders', query: ['*'] });
    expect(calibrationAddress('data:application/json,{}')).toBeNull();
    expect(calibrationAddress('not an address')).toBeNull();
  });

  it('prints one line per distinct answer, nothing for a repeat, and nothing that is not JSON data', () => {
    const log = calibrationLog();
    const first = log.line('https://x.test/api/orders?status=new', PAYLOAD);
    expect(JSON.parse(first)).toEqual({ url: 'https://x.test/api/orders', query: ['status'], shape: payloadShape(PAYLOAD) });
    expect(log.line('https://x.test/api/orders?status=old', PAYLOAD)).toBeNull(); // same address, same shape
    expect(log.line('https://x.test/api/orders?status=new', { other: 1 })).toBe('{"url":"https://x.test/api/orders","query":["status"],"shape":{"other":"integer"}}');
    expect(log.line('https://x.test/api/orders', 'text')).toBeNull();
    expect(log.line('about:blank', { a: 1 })).toBeNull();
    const small = calibrationLog({ max: 1, maxChars: 40 });
    expect(small.line('https://x.test/a', PAYLOAD)).toMatch(/… \(cut at 40 characters\)$/);
    expect(small.line('https://x.test/b', { a: 1 })).toBeNull(); // the cap on distinct lines holds
  });
});

describe('what the agent may do: the owner’s switch first', () => {
  const { rules } = loadRules([{ platform: 'doordash', url: '/orders', fields: { code: 'id' }, lines: 'items', line: { name: 'name' } },
    { platform: 'uber', url: '/orders', fields: { code: 'id' }, lines: 'items', line: { name: 'name' } }]);

  it('reads nothing until Food Hub has answered and allows the platform', () => {
    expect(captureMode({ platform: 'doordash', rules, allowed: null, calibrate: true })).toEqual({ platform: null, capture: false, calibrate: false });
    expect(captureMode({ platform: 'doordash', rules, allowed: [], calibrate: true })).toEqual({ platform: null, capture: false, calibrate: false });
    expect(captureMode({ platform: 'doordash', rules, allowed: ['skip'], calibrate: true })).toEqual({ platform: null, capture: false, calibrate: false });
    expect(captureMode({ platform: 'doordash', rules, allowed: ['doordash'] })).toEqual({ platform: 'doordash', capture: true, calibrate: false });
  });

  it('captures only with a rule for the platform; calibration needs no rule', () => {
    expect(captureMode({ platform: 'skip', rules, allowed: ['skip'] })).toEqual({ platform: 'skip', capture: false, calibrate: false });
    expect(captureMode({ platform: 'skip', rules: [], allowed: ['skip'], calibrate: true })).toEqual({ platform: 'skip', capture: false, calibrate: true });
    expect(captureMode({ platform: 'other', rules, allowed: ['doordash', 'uber_eats', 'skip'], calibrate: true })).toEqual({ platform: null, capture: false, calibrate: false });
  });

  it('follows the platform Food Hub assigned, whatever it is called ("ubereats" there, "uber" in the kit and the rules)', () => {
    expect(captureMode({ platform: 'ubereats', rules, allowed: ['uber_eats'] })).toEqual({ platform: 'uber', capture: true, calibrate: false });
    expect(captureMode({ platform: 'uber', rules, allowed: ['uber_eats'] })).toEqual({ platform: 'uber', capture: true, calibrate: false });
    expect(captureMode({ platform: 'ubereats', rules, allowed: ['doordash'] }).capture).toBe(false);
    expect([captureChannel('Uber'), captureChannel('skip'), captureChannel('other'), captureChannel(undefined)]).toEqual(['uber_eats', 'skip', null, null]);
    expect([rulePlatform('ubereats'), rulePlatform('doordash'), rulePlatform('x')]).toEqual(['uber', 'doordash', null]);
  });

  it('two answers carrying the same order at the same moment hand it over once; a failed hand-over is offered again', () => {
    const seen = seenStore();
    const order = { code: 'A1', storeId: '1' };
    expect(seen.claim([order, { code: 'A2', storeId: '1' }])).toHaveLength(2);
    expect(seen.claim([order])).toEqual([]); // still being sent by the first answer
    seen.release([order]);
    expect(seen.claim([order])).toEqual([order]); // Food Hub did not take it: sent again
    seen.mark([order]);
    expect(seen.claim([order])).toEqual([]);
    expect(seen.fresh([order, { code: 'A3', storeId: '1' }])).toEqual([{ code: 'A3', storeId: '1' }]);
  });
});

describe('the relay kit carries capture to every web agent', () => {
  const list = JSON.parse(readFileSync(path.join(KIT, 'screens.18.example.json'), 'utf8'));

  it('the documented static compose also passes calibration-only origins to every web agent', () => {
    const doc = yaml.load(readFileSync(path.join(KIT, 'docker-compose.yml'), 'utf8'));
    const agents = Object.keys(doc.services).filter((name) => name.endsWith('-agent'));
    expect(agents.length).toBeGreaterThan(0);
    for (const name of agents) expect(doc.services[name].environment, name)
      .toMatchObject({ SCREEN_CALIBRATION_ORIGINS: '${SCREEN_CALIBRATION_ORIGINS:-}' });
  });

  it('18 screens: each web agent gets the rules path, the calibration switch and the rules folder read-only', () => {
    const r = generate(list, { source: 'screens.18.example.json' });
    if ('errors' in r) throw new Error(r.errors.join());
    const doc = yaml.load(r.yaml);
    const agents = Object.keys(doc.services).filter((s) => s.endsWith('-agent'));
    expect(agents).toHaveLength(18);
    for (const name of agents) {
      expect(doc.services[name].environment, name).toMatchObject({ SCREEN_ORDER_RULES: '${SCREEN_ORDER_RULES:-}', SCREEN_CALIBRATE: '${SCREEN_CALIBRATE:-}', SCREEN_CALIBRATION_ORIGINS: '${SCREEN_CALIBRATION_ORIGINS:-}' });
      expect(doc.services[name].volumes, name).toEqual(['./capture:/capture:ro']);
    }
    // Off by default: an empty or missing .env value reaches the agent empty, and an empty value means "no capture".
    expect(r.env).toContain('\nSCREEN_ORDER_RULES=\n');
    expect(r.env).toContain('\nSCREEN_CALIBRATION_ORIGINS=\n');
    expect(r.env).toContain('\nSCREEN_CALIBRATE=\n');
    expect(r.env).toContain('SCREEN_ORDER_RULES=/capture/rules.json');
    expect(r.env).toContain('FOODHUB_SCREEN_CAPTURE_CHANNELS');
  });

  it('an Android screen has no page to read: no rules for its agent', () => {
    const r = generate({ screens: [{ id: 's01', platform: 'doordash', name: 'D', mode: 'android' }] });
    if ('errors' in r) throw new Error(r.errors.join());
    const agent = yaml.load(r.yaml).services['s01-agent'];
    expect(agent.environment).not.toHaveProperty('SCREEN_ORDER_RULES');
    expect(agent.environment).not.toHaveProperty('SCREEN_CALIBRATION_ORIGINS');
    expect(agent.volumes).toEqual(['./adbkey:/home/node/.android/adbkey:ro']);
    expect(envTemplate(validateScreens({ screens: [{ id: 's01', platform: 'doordash', name: 'D', mode: 'android' }] }).screens)).not.toContain('SCREEN_ORDER_RULES');
  });

  it('each agent image copies every module its program imports (a missing one stops the agent at start)', () => {
    const localImports = (file: string, seen = new Set<string>()): Set<string> => {
      if (seen.has(file)) return seen;
      seen.add(file);
      const source = readFileSync(path.join(KIT, 'agent', file), 'utf8');
      for (const m of source.matchAll(/^import\s[^'"]*['"]\.\/([\w.-]+\.mjs)['"]/gm)) localImports(m[1], seen);
      return seen;
    };
    for (const [dockerfile, entry] of [['Dockerfile', 'agent.mjs'], ['Dockerfile.android', 'android.mjs']] as const) {
      const text = readFileSync(path.join(KIT, 'agent', dockerfile), 'utf8');
      const copied = new Set([...text.matchAll(/^COPY\s+(?:--\S+\s+)*(.+?)\s+\.\/$/gm)].flatMap((m) => m[1].split(/\s+/)));
      expect(text).toContain(`"${entry}"`);
      expect([...localImports(entry)].filter((f) => !copied.has(f)), dockerfile).toEqual([]);
    }
  });

  it('the capture folder never reaches git', () => {
    expect(readFileSync(path.join(KIT, '.gitignore'), 'utf8').split('\n')).toContain('capture/');
  });
});

describe('what the console says about a screen’s capture', () => {
  const fr = (a: string) => a;
  const en = (_a: string, b: string) => b;

  it('says on, allowed without a reader, or off, in both languages', () => {
    expect(captureLabel('on', fr)).toBe('Capture activée');
    expect(captureLabel('waiting_reader', en)).toBe('Capture allowed, reader stopped');
    expect(captureLabel('off', en)).toBe('Capture off');
    expect([captureTone('on'), captureTone('waiting_reader'), captureTone('off')]).toEqual(['go', 'wait', 'neutral']);
    expect(captureExplanation('waiting_reader', en)).toContain('Nothing is captured');
    expect(captureExplanation('off', fr)).toContain('à la main');
  });

  it('names the last captured order, or says plainly that there is none', () => {
    expect(captureLastText(null, en, '')).toBe('No order captured from this screen.');
    expect(captureLastText(null, fr, '')).toBe('Aucune commande captée sur cet écran.');
    const last = { at: '2026-12-08T10:00:00.000Z', code: 'A1B2C3', orderId: 'o1', inClover: true };
    expect(captureLastText(last, en, '3 min ago')).toBe('Last captured order : #A1B2C3 · 3 min ago');
    expect(captureLastText({ ...last, inClover: false }, fr, 'il y a 3 min')).toBe('Dernière commande captée : #A1B2C3 · il y a 3 min · PAS dans Clover');
  });
});
