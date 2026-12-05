const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ORIGIN, isHubUrl, orderTicket } = require('./navigation.cjs');

test('accepts HTTPS routes on the production Food Hub origin', () => {
  assert(isHubUrl('https://foodhub.on2go.ca/orders'));
  assert(isHubUrl('https://foodhub.on2go.ca/login?next=%2Fkitchen'));
});

const marketplace = `${ORIGIN}/ticket/12345678-1234-4abc-8def-123456789abc`;
const direct = `${ORIGIN}/ticket/direct/dir_mj0kb3aab12cd34e`;
const clover = `${ORIGIN}/ticket/direct/dir_clv_SYNTH123456`;

test('opens stored, direct and Clover mirror tickets without changing print or copy options', () => {
  for (const url of [marketplace, `${direct}?copy=RPR&autoprint=0`, `${clover}?copy=DUP`, `${clover}${'A'.repeat(75)}`]) {
    assert.equal(orderTicket(url)?.url, url);
  }
  assert.equal(orderTicket(marketplace)?.key, orderTicket(`${marketplace}?autoprint=1`)?.key);
  assert.equal(orderTicket(`${direct}?copy=RPR&autoprint=0`)?.key, orderTicket(`${direct}?autoprint=0&copy=RPR`)?.key);
  assert.notEqual(orderTicket(`${direct}?copy=DUP`)?.key, orderTicket(`${direct}?copy=RPR`)?.key);
});

test('does not allow other popups, navigation tricks, or ambiguous print options', () => {
  for (const url of [
    `${ORIGIN}/orders`,
    `${ORIGIN}/r/synthetic`,
    `${ORIGIN}/ticket/direct/undefined`,
    `${ORIGIN}/ticket/direct/12345678-1234-4abc-8def-123456789abc`,
    `${ORIGIN}/TICKET/12345678-1234-4abc-8def-123456789abc`,
    `${ORIGIN}/orders/../ticket/12345678-1234-4abc-8def-123456789abc`,
    marketplace.replace('/ticket/', '/ticket%2F'),
    marketplace.replace('foodhub.on2go.ca', 'example.test'),
    marketplace.replace('foodhub.on2go.ca', 'user@foodhub.on2go.ca'),
    `${marketplace}/`,
    `${marketplace}#print`,
    `${marketplace}?next=/orders`,
    `${marketplace}?copy=FAC`,
    `${marketplace}?copy=RPR&copy=DUP`,
    `${marketplace}?autoprint=0&autoprint=1`,
  ]) assert.equal(orderTicket(url), null, url);
});

test('rejects other origins, schemes, credentials and malformed URLs', () => {
  for (const value of [
    'https://foodhub.on2go.ca.example.com/',
    'http://foodhub.on2go.ca/',
    'https://foodhub.on2go.ca:9443/',
    'https://user@foodhub.on2go.ca/',
    'blob:https://foodhub.on2go.ca/id',
    'file:///etc/passwd',
    '/login',
  ]) assert.equal(isHubUrl(value), false, value);
});
