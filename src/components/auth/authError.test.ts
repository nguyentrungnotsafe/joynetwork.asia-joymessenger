import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFirebaseAuthConsoleUrl, mapFirebaseAuthError } from './authError';

test('mapFirebaseAuthError returns unauthorized-domain metadata with hostname', () => {
  const result = mapFirebaseAuthError(
    { code: 'auth/unauthorized-domain' },
    'google',
    'nguyentrungnotsafe.github.io'
  );
  assert.equal(result.kind, 'unauthorized-domain');
  assert.equal(result.hostname, 'nguyentrungnotsafe.github.io');
  assert.match(result.message, /nguyentrungnotsafe\.github\.io/);
  assert.match(result.message, /Authorized domains/);
});

test('mapFirebaseAuthError classifies operation-not-allowed cleanly', () => {
  const result = mapFirebaseAuthError({ code: 'auth/operation-not-allowed' }, 'login');
  assert.equal(result.kind, 'operation-not-allowed');
  assert.match(result.message, /Sign-in method/);
});

test('buildFirebaseAuthConsoleUrl builds project-scoped authentication links', () => {
  assert.equal(
    buildFirebaseAuthConsoleUrl('gen-lang-client-0234656033', 'settings'),
    'https://console.firebase.google.com/project/gen-lang-client-0234656033/authentication/settings'
  );
  assert.equal(
    buildFirebaseAuthConsoleUrl('gen-lang-client-0234656033', 'providers'),
    'https://console.firebase.google.com/project/gen-lang-client-0234656033/authentication/providers'
  );
  assert.equal(buildFirebaseAuthConsoleUrl('', 'settings'), 'https://console.firebase.google.com/');
});
