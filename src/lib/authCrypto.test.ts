import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUsernameAuthEmail,
  decryptAuthEmailForUsername,
  encryptAuthEmailForUsername,
  isSyntheticAuthEmail,
} from './authCrypto';

test('buildUsernameAuthEmail and isSyntheticAuthEmail handle username-only accounts', () => {
  const email = buildUsernameAuthEmail('minhanh');
  assert.equal(email, 'u.minhanh@auth.joymessenger.app');
  assert.equal(isSyntheticAuthEmail(email), true);
  assert.equal(isSyntheticAuthEmail('minhanh@gmail.com'), false);
  assert.equal(isSyntheticAuthEmail(null), false);
});

test('encryptAuthEmailForUsername round-trips with correct password and rejects wrong password or username', async () => {
  const wrapped = await encryptAuthEmailForUsername('alice', 'SecretPass123!', 'Alice@Example.com');
  assert.ok(wrapped.encryptedEmail.length > 10);
  assert.ok(wrapped.iv.length >= 12);
  assert.equal(wrapped.encryptedEmail.includes('alice@example.com'), false);

  const decrypted = await decryptAuthEmailForUsername(
    'alice',
    'SecretPass123!',
    wrapped.encryptedEmail,
    wrapped.iv
  );
  assert.equal(decrypted, 'alice@example.com');

  const wrongPassword = await decryptAuthEmailForUsername(
    'alice',
    'WrongPass123!',
    wrapped.encryptedEmail,
    wrapped.iv
  );
  assert.equal(wrongPassword, null);

  const wrongUsername = await decryptAuthEmailForUsername(
    'bob',
    'SecretPass123!',
    wrapped.encryptedEmail,
    wrapped.iv
  );
  assert.equal(wrongUsername, null);
});
