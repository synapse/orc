import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSION_STORAGE_KEY,
  connectionInfo,
  createStoredSession,
  parseStoredSession,
  sanitizeDeviceLabel,
  serializeStoredSession,
} from '../src/lib/session.ts';

test('createStoredSession uses the scanned LAN base URL and sanitizes the optional label', () => {
  const session = createStoredSession(
    { deviceId: 'dev-1', sessionToken: 'f'.repeat(64) },
    { host: '192.168.1.20', port: 8798 },
    '  Pixel\u0000  9\n ',
  );
  assert.deepEqual(session, {
    baseUrl: 'http://192.168.1.20:8798',
    sessionToken: 'f'.repeat(64),
    deviceId: 'dev-1',
    deviceLabel: 'Pixel 9',
  });
  assert.equal(SESSION_STORAGE_KEY, 'orc.companion.session.v1');
});

test('sanitizeDeviceLabel caps at 60 chars and falls back for blank labels', () => {
  assert.equal(sanitizeDeviceLabel('   '), 'Paired device');
  assert.equal(sanitizeDeviceLabel('x'.repeat(80)).length, 60);
  assert.equal(sanitizeDeviceLabel('a\tb\nc'), 'a b c');
});

test('serialize/parseStoredSession round-trips and rejects malformed or unsafe values', () => {
  const session = {
    baseUrl: 'http://10.0.0.8:9100',
    sessionToken: 'a'.repeat(64),
    deviceId: 'dev-2',
    deviceLabel: 'Phone',
  };
  assert.deepEqual(parseStoredSession(serializeStoredSession(session)), session);
  assert.equal(parseStoredSession(null), null);
  assert.equal(parseStoredSession('{'), null);
  assert.equal(parseStoredSession(JSON.stringify({ ...session, baseUrl: 'https://10.0.0.8:9100' })), null);
  assert.equal(parseStoredSession(JSON.stringify({ ...session, baseUrl: 'http://10.0.0.8:9100/path' })), null);
  assert.equal(parseStoredSession(JSON.stringify({ ...session, sessionToken: '' })), null);
  assert.equal(parseStoredSession(JSON.stringify({ ...session, extra: true })), null);
});

test('parseStoredSession tolerates an older value without deviceLabel', () => {
  const parsed = parseStoredSession(JSON.stringify({
    baseUrl: 'http://10.0.0.8:9100',
    sessionToken: 'token',
    deviceId: 'dev-2',
  }));
  assert.ok(parsed);
  assert.equal(parsed?.deviceLabel, 'Paired device');
});

test('connectionInfo exposes host, port, and label for Settings', () => {
  assert.deepEqual(connectionInfo({
    baseUrl: 'http://192.168.1.44:8798',
    sessionToken: 't',
    deviceId: 'dev-1',
    deviceLabel: 'Pixel 9',
  }), { host: '192.168.1.44', port: 8798, label: 'Pixel 9' });
});
