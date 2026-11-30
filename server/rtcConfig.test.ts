import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIceServerConfig, generateEphemeralTurnCredentials } from './rtcConfig';

test('generateEphemeralTurnCredentials creates time-limited HMAC username and credential', () => {
  const creds = generateEphemeralTurnCredentials({
    uid: 'user-123',
    staticSecret: 'super-secret-turn-key',
    ttlSeconds: 600,
    nowEpochSeconds: 1_700_000_000,
  });
  assert.equal(creds.expiresAt, 1_700_000_600);
  assert.equal(creds.username, '1700000600:user-123');
  assert.ok(creds.credential.length > 10);
  assert.ok(!creds.credential.includes('super-secret'));
});

test('buildIceServerConfig never exposes TURN_STATIC_SECRET and supports relayOnly mode', () => {
  const normal = buildIceServerConfig(
    {
      STUN_URLS: 'stun:stun.example.com:3478',
      TURN_URLS: 'turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp',
      TURN_STATIC_SECRET: 'permanent-secret',
      TURN_TTL_SECONDS: '900',
    },
    'uid-abc',
    { nowEpochSeconds: 1_700_000_000 }
  );

  assert.equal(normal.hasTurn, true);
  assert.equal(normal.iceServers.length, 2);
  assert.equal(JSON.stringify(normal).includes('permanent-secret'), false);

  const relayOnly = buildIceServerConfig(
    {
      STUN_URLS: 'stun:stun.example.com:3478',
      TURN_URLS: 'turn:turn.example.com:3478',
      TURN_STATIC_SECRET: 'permanent-secret',
    },
    'uid-abc',
    { relayOnly: true, nowEpochSeconds: 1_700_000_000 }
  );

  assert.equal(relayOnly.hasTurn, true);
  assert.equal(relayOnly.relayOnlyRecommended, true);
  assert.equal(relayOnly.iceServers.length, 1);
});
