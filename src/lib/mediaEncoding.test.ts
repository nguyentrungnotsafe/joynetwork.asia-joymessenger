import assert from 'node:assert/strict';
import test from 'node:test';
import {
  base64ToUint8,
  isFirestoreMediaUrl,
  parseFirestoreAttachmentUrl,
  uint8ToBase64,
} from './mediaEncoding.ts';

test('uint8ToBase64 and base64ToUint8 round-trip binary payloads across chunk boundaries', () => {
  const sample = new Uint8Array(70_000);
  for (let i = 0; i < sample.length; i++) {
    sample[i] = (i * 31 + 7) & 0xff;
  }
  const b64 = uint8ToBase64(sample);
  const decoded = base64ToUint8(b64);
  assert.equal(decoded.length, sample.length);
  assert.deepEqual(Array.from(decoded.slice(0, 64)), Array.from(sample.slice(0, 64)));
  assert.deepEqual(Array.from(decoded.slice(-64)), Array.from(sample.slice(-64)));
});

test('isFirestoreMediaUrl identifies fsatt and fsavatar URLs', () => {
  assert.equal(isFirestoreMediaUrl('fsatt://conv1/att1'), true);
  assert.equal(isFirestoreMediaUrl('fsavatar://av123'), true);
  assert.equal(isFirestoreMediaUrl('/api/attachments/123'), false);
  assert.equal(isFirestoreMediaUrl('https://example.com/photo.jpg'), false);
});

test('parseFirestoreAttachmentUrl extracts conversation and attachment IDs safely', () => {
  assert.deepEqual(parseFirestoreAttachmentUrl('fsatt://conv_abc/att_xyz'), {
    conversationId: 'conv_abc',
    attachmentId: 'att_xyz',
  });
  assert.equal(parseFirestoreAttachmentUrl('fsatt://missing-slash'), null);
  assert.equal(parseFirestoreAttachmentUrl('fsatt:///att_xyz'), null);
  assert.equal(parseFirestoreAttachmentUrl('fsatt://conv_abc/'), null);
  assert.equal(parseFirestoreAttachmentUrl('fsatt://conv_abc/a/b'), null);
  assert.equal(parseFirestoreAttachmentUrl('fsavatar://123'), null);
});
