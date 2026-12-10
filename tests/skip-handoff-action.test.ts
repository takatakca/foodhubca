import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { useOrderActions } from '../components/live/order-drawer';
import { I18nProvider } from '../lib/i18n/client';

const mocks = vi.hoisted(() => ({ api: vi.fn(), toast: { success: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../lib/ui/api', async (original) => ({ ...await original<typeof import('../lib/ui/api')>(), api: mocks.api }));
vi.mock('../components/ui/toast', () => ({ useToast: () => mocks.toast }));

function actions(lang: 'fr' | 'en') {
  let run: ReturnType<typeof useOrderActions>['run'];
  function Consumer() { run = useOrderActions().run; return null; }
  renderToStaticMarkup(createElement(I18nProvider, { lang } as ComponentProps<typeof I18nProvider>, createElement(Consumer)));
  return run!;
}

beforeEach(() => { vi.clearAllMocks(); });

it.each([
  ['fr', true, 'Demande de relève reçue par Skip'], ['en', true, 'Skip acknowledged the fallback request'],
  ['fr', false, 'Demande de relève non confirmée'], ['en', false, 'Fallback request unconfirmed'],
] as const)('shows the result of the direct Skip action in %s when acknowledged is %s', async (lang, ok, title) => {
  mocks.api.mockResolvedValue({ order: { channel: 'skip', posOrderId: 'fake-clover' }, actions: [], result: { ok, message: 'test status' } });
  const response = await actions(lang)('order', 'deny');
  expect(response?.result.ok).toBe(ok);
  expect(ok ? mocks.toast.success : mocks.toast.warn).toHaveBeenCalledWith(title, ok ? expect.stringContaining('Clover') : 'test status');
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it('retains the ordinary rejection for a relayed Skip order', async () => {
  mocks.api.mockResolvedValue({ order: { channel: 'skip', viaHub: 'relay' }, actions: [], result: { ok: true, message: 'OK' } });
  await actions('en')('order', 'deny');
  expect(mocks.toast.success).toHaveBeenCalledWith('Rejected', undefined);
});
