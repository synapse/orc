import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isIpv4Host, parseBaseUrl, parsePairingQr, pairingBaseUrl, pairingPayloadFromDeepLink } from '../src/lib/qr.ts';

const code = 'a'.repeat(32);

test('parsePairingQr accepts a valid v1 payload', () => {
  const result = parsePairingQr(JSON.stringify({ v: 1, host: '192.168.1.20', port: 8798, code }));
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.payload, { v: 1, host: '192.168.1.20', port: 8798, code });
});

test('parsePairingQr rejects malformed JSON and schema mismatches', () => {
  for (const raw of [
    'not json',
    JSON.stringify({ v: 2, host: '192.168.1.20', port: 8798, code }),
    JSON.stringify({ v: 1, host: '192.168.1.20', port: 0, code }),
    JSON.stringify({ v: 1, host: '192.168.1.20', port: 8798, code: 'short' }),
    JSON.stringify({ v: 1, host: '192.168.1.20', port: 8798, code, extra: true }),
  ]) {
    const result = parsePairingQr(raw);
    assert.equal(result.ok, false, raw);
    if (!result.ok) assert.match(result.error, /not an Orc companion pairing QR code/);
  }
});

test('parsePairingQr rejects non-IPv4 hosts and URL-shaped hosts', () => {
  for (const host of ['http://192.168.1.20', '192.168.1.20/path', 'example.local', '::1', '999.1.1.1', '192.168.01.2']) {
    const result = parsePairingQr(JSON.stringify({ v: 1, host, port: 8798, code }));
    assert.equal(result.ok, false, host);
  }
});

test('isIpv4Host validates dotted-quad octets without leading zeros', () => {
  assert.equal(isIpv4Host('10.0.0.1'), true);
  assert.equal(isIpv4Host('255.255.255.255'), true);
  assert.equal(isIpv4Host('256.0.0.1'), false);
  assert.equal(isIpv4Host('01.2.3.4'), false);
  assert.equal(isIpv4Host('1.2.3'), false);
});

test('pairingBaseUrl builds cleartext LAN URLs and validates host/port', () => {
  assert.equal(pairingBaseUrl({ host: '10.0.0.5', port: 8798 }), 'http://10.0.0.5:8798');
  assert.throws(() => pairingBaseUrl({ host: '10.0.0.5/path', port: 8798 }), /Invalid Orc companion address/);
  assert.throws(() => pairingBaseUrl({ host: '10.0.0.5', port: 70000 }), /Invalid Orc companion address/);
  assert.throws(() => pairingBaseUrl({ host: '10.0.0.5', port: 1.5 }), /Invalid Orc companion address/);
});

test('parseBaseUrl extracts host and port or returns null', () => {
  assert.deepEqual(parseBaseUrl('http://192.168.1.20:8798'), { host: '192.168.1.20', port: 8798 });
  assert.equal(parseBaseUrl('https://192.168.1.20:8798'), null);
  assert.equal(parseBaseUrl('http://192.168.1.20'), null);
  assert.equal(parseBaseUrl('http://192.168.1.20:8798/'), null);
  assert.equal(parseBaseUrl('http://192.168.1.20:99999'), null);
});

test('pairingPayloadFromDeepLink extracts only an encoded payload from the test-only pair link', () => {
  const payload = JSON.stringify({ v: 1, host: '192.168.1.20', port: 8798, code });
  const link = `orc://pair?payload=${encodeURIComponent(payload)}`;
  assert.equal(pairingPayloadFromDeepLink(link), payload);
  assert.equal(pairingPayloadFromDeepLink(`orc://pair?other=1&payload=${encodeURIComponent(payload)}`), payload);
  assert.equal(pairingPayloadFromDeepLink('orc://pair?payload=%E0%A4%A'), null);
  assert.equal(pairingPayloadFromDeepLink('orc://pair?payload='), null);
  assert.equal(pairingPayloadFromDeepLink('orc://pair'), null);
  assert.equal(pairingPayloadFromDeepLink(`orc-companion://pair?payload=${encodeURIComponent(payload)}`), null);
  assert.equal(pairingPayloadFromDeepLink('https://example.com/pair?payload=x'), null);
});
