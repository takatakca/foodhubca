import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { CLOVER_TOKEN, cloverPayments, localDay, mock } from '../scripts/e2e/platform-mock.mjs';

const beforeMidnight = Date.parse('2026-11-30T04:59:08.935Z');
const afterMidnight = Date.parse('2026-11-30T05:00:03.085Z');
const newDayStart = Date.parse('2026-11-30T05:00:00.000Z');

it('drops a dated previous-day payment from the Clover mock after Montréal midnight', async () => {
  const oldPayment = { id: 'DATED-OLD', createdTime: beforeMidnight, amount: 3907 };
  const newPayment = { id: 'DATED-NEW', createdTime: newDayStart, amount: 100 };
  cloverPayments.push(oldPayment, newPayment);
  try {
    mock.listen(0, '127.0.0.1');
    await once(mock, 'listening');
    const base = `http://127.0.0.1:${mock.address().port}`;
    const readDated = async (since) => {
      const url = new URL('/clover/v3/merchants/MAINMERCHANT/payments', base);
      url.searchParams.set('filter', `createdTime>=${since}`);
      const response = await fetch(url, { headers: { Authorization: `Bearer ${CLOVER_TOKEN}` } });
      expect(response.status).toBe(200);
      return (await response.json()).elements.filter(({ id }) => id.startsWith('DATED-')).map(({ id }) => id);
    };
    expect(await readDated(Date.parse('2026-11-29T05:00:00.000Z'))).toEqual(['DATED-OLD', 'DATED-NEW']);
    expect(await readDated(newDayStart)).toEqual(['DATED-NEW']);
  } finally {
    cloverPayments.splice(cloverPayments.indexOf(oldPayment), 2);
    if (mock.listening) await new Promise((resolve) => mock.close(resolve));
  }
});

it('keeps both bag dates tied to the accepted order after Montréal midnight', () => {
  const order = { createdAt: new Date(beforeMidnight).toISOString() };
  const clock = vi.spyOn(Date, 'now').mockReturnValue(afterMidnight);
  try {
    const orderCreatedAt = Date.parse(order.createdAt);
    expect(localDay()).toBe('2026-11-30');
    expect(localDay(0, orderCreatedAt)).toBe('2026-11-29');
    expect(localDay(-1, orderCreatedAt)).toBe('2026-11-28');
    // Subtract a calendar day even when spring daylight saving makes it 23 hours long.
    expect(localDay(-1, Date.parse('2026-03-09T04:15:00Z'))).toBe('2026-03-08');
  } finally {
    clock.mockRestore();
  }
});
