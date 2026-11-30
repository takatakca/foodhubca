import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as assign } from '../app/api/foodhub/clover-labels/route';
import { cloverLabelReport } from '../lib/foodhub/pos/clover-labels';
import { getRepo } from '../lib/foodhub/repo';

const mid = 'TESTREGISTER';
const printedTag = { id: 'kitchen', name: 'Kitchen', printers: { elements: [{ id: 'printer' }] } };
const item = (id: string, covered = false) => ({ id, name: id, tags: { elements: covered ? [{ id: printedTag.id }] : [] } });
type Page = (resource: string, offset: number, limit: number, filter: string | null) => unknown;

function mockClover(page: Page, post = () => Response.json({})) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url);
    if (init?.method === 'POST') return post();
    const body = page(path.pathname.split('/').pop()!, Number(path.searchParams.get('offset')), Number(path.searchParams.get('limit')), path.searchParams.get('filter'));
    return body instanceof Response ? body : Response.json(body);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function assignAll() {
  const request = new Request('http://hub.local/api/foodhub/clover-labels', { method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from('owner:Test-print-only').toString('base64'), 'content-type': 'application/json' },
    body: JSON.stringify({ merchantId: mid, tagId: printedTag.id, all: true }),
  });
  return assign(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  vi.stubEnv('CLOVER_MERCHANT_ID', mid);
  vi.stubEnv('CLOVER_ACCESS_TOKEN', 'test-only');
  vi.stubEnv('CLOVER_MERCHANT_TOKENS', '{}');
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', 'Test-print-only');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('complete Clover kitchen print coverage', () => {
  it('finds a kitchen printer label on a later page and keeps already printable items out of the assignment list', async () => {
    const tags = [...Array.from({ length: 1200 }, (_, i) => ({ id: 't' + i })), printedTag];
    const items = [...Array.from({ length: 1010 }, (_, i) => item('i' + i, true)), item('uncovered')];
    mockClover((resource, offset, limit) => ({ elements: (resource === 'tags' ? tags : items).slice(offset, offset + limit) }));
    const report = await cloverLabelReport(mid);
    expect(report.ok).toBe(true);
    expect(report.kitchenLabels).toEqual([{ id: 'kitchen', name: 'Kitchen', printers: 1 }]);
    expect(report.items).toBe(1011);
    expect(report.unprinted).toEqual([{ id: 'uncovered', name: 'uncovered' }]);
  });

  it('reads items beyond the old ceiling', async () => {
    mockClover((resource, offset, limit) => ({ elements: resource === 'tags' ? [printedTag] :
      Array.from({ length: Math.min(limit, Math.max(0, 20001 - offset)) }, (_, i) => item('i' + (offset + i), offset + i < 20000)) }));
    expect(await cloverLabelReport(mid)).toMatchObject({ ok: true, items: 20001, unprinted: [{ id: 'i20000' }] });
  });

  it('checks the printer label against Clover when an item has reached the 100 embedded tag limit', async () => {
    const fullTags = { elements: Array.from({ length: 100 }, (_, i) => ({ id: 'reporting' + i })) };
    const inventory = ['covered', 'uncovered'].map((id) => ({ ...item(id), tags: fullTags }));
    const fetch = mockClover((resource, _offset, _limit, filter) => {
      if (resource === 'tags') return { elements: [printedTag] };
      return { elements: filter === 'tags.id=kitchen' ? [item('covered')] : inventory };
    });
    expect(await cloverLabelReport(mid)).toMatchObject({ ok: true, items: 2, unprinted: [{ id: 'uncovered' }] });
    expect(fetch.mock.calls.some(([url]) => new URL(url).searchParams.get('filter') === 'tags.id=kitchen')).toBe(true);
  });

  it.each(['failed', 'malformed', 'repeated'])('refuses an assignment when a later tag page is %s', async (failure) => {
    const fetch = mockClover((resource, offset, limit) => {
      if (resource !== 'tags') return { elements: [item('uncovered')] };
      const fullPage = { elements: [printedTag, ...Array.from({ length: limit - 1 }, (_, i) => ({ id: 't' + i }))] };
      if (offset === 0 || failure === 'repeated') return fullPage;
      if (failure === 'failed') return new Response(null, { status: 503 });
      return {};
    });
    const response = await assignAll();
    expect(response.status).toBe(502);
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('records Clover accepting the label request even if the item still lacks coverage', async () => {
    const fetch = mockClover((resource) => ({ elements: resource === 'tags' ? [printedTag] : [item('uncovered')] }));
    const response = await assignAll();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, added: 1, label: 'Kitchen' });
    expect(await getRepo().listActivity()).toContainEqual(expect.objectContaining({
      action: 'clover_labels', status: 'success', summary: `Clover accepted the kitchen printer label request for 1 item(s) (merchant ${mid}).`,
    }));
    expect(await cloverLabelReport(mid)).toMatchObject({ ok: true, unprinted: [{ id: 'uncovered' }] });
    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it('preserves the acknowledged count when Clover refuses a later batch', async () => {
    const inventory = Array.from({ length: 101 }, (_, i) => item(`item${i}`));
    const post = vi.fn().mockReturnValueOnce(Response.json({})).mockReturnValueOnce(new Response(null, { status: 503 }));
    mockClover((resource) => ({ elements: resource === 'tags' ? [printedTag] : inventory }), post);
    const response = await assignAll();
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ ok: false, added: 100, error: 'Clover refused a label batch (HTTP 503). Earlier requests were accepted for 100 item(s).' });
    expect(await getRepo().listActivity()).toContainEqual(expect.objectContaining({
      action: 'clover_labels', status: 'failed', summary: expect.stringContaining('Earlier requests were accepted for 100 item(s).'),
    }));
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('describes existing label coverage when there are no selected items to change', async () => {
    const fetch = mockClover((resource) => ({ elements: resource === 'tags' ? [printedTag] : [item('covered', true)] }));
    const response = await assignAll();
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'No selected items are missing a label linked to a kitchen printer.' });
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });
});
