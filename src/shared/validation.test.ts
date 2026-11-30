import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDirectPairKey,
  canManageGroupMember,
  computeMessageStatus,
  computeVoiceInboxPreview,
  formatDurationSeconds,
  formatFileSize,
  formatMessageDateDivider,
  formatVoiceDurationMs,
  inferMimeType,
  isAudioMimeType,
  isImageMimeType,
  isSupportedUploadMimeType,
  isVideoMimeType,
  looksLikeEmail,
  mergePaginatedMessages,
  normalizeUsername,
  sortConversations,
  validateDisplayName,
  validateEmail,
  validatePassword,
  validateUsername,
} from './validation';

test('normalizeUsername trims, strips leading @, and lowercases', () => {
  assert.equal(normalizeUsername('  @MinhAnh  '), 'minhanh');
  assert.equal(normalizeUsername('Tuan_Anh_99'), 'tuan_anh_99');
});

test('validateUsername enforces 3-24 chars and a-z0-9_', () => {
  assert.equal(validateUsername('ab').valid, false);
  assert.equal(validateUsername('minh.anh').valid, false);
  assert.equal(validateUsername('minh anh').valid, false);
  assert.equal(validateUsername('MinhAnh').valid, true);
  assert.equal(validateUsername('MinhAnh').normalized, 'minhanh');
  assert.equal(validateUsername('a'.repeat(25)).valid, false);
});

test('validatePassword enforces minimum 8 characters', () => {
  assert.equal(validatePassword('1234567').valid, false);
  assert.equal(validatePassword('một mật khẩu dài và an toàn').valid, true);
});

test('validateDisplayName preserves Vietnamese accents and emoji', () => {
  const res = validateDisplayName('  Minh Anh 🌸  ');
  assert.equal(res.valid, true);
  assert.equal(res.cleaned, 'Minh Anh 🌸');
});

test('buildDirectPairKey produces identical key regardless of order', () => {
  assert.equal(buildDirectPairKey('u2', 'u1'), buildDirectPairKey('u1', 'u2'));
  assert.equal(buildDirectPairKey('alpha', 'beta'), 'alpha:beta');
});

test('sortConversations puts pinned chats first then latest activity', () => {
  const sorted = sortConversations([
    { id: 'c1', isPinned: false, pinnedAt: null, lastMessageAt: 500, createdAt: 100 },
    { id: 'c2', isPinned: true, pinnedAt: 200, lastMessageAt: 300, createdAt: 100 },
    { id: 'c3', isPinned: true, pinnedAt: 400, lastMessageAt: 250, createdAt: 100 },
    { id: 'c4', isPinned: false, pinnedAt: null, lastMessageAt: 900, createdAt: 100 },
  ]);
  assert.deepEqual(
    sorted.map((c) => c.id),
    ['c3', 'c2', 'c4', 'c1']
  );
});

test('mergePaginatedMessages deduplicates optimistic clientMessageId and sorts by seq', () => {
  const merged = mergePaginatedMessages(
    [
      { id: 'temp-1', clientMessageId: 'cm-1', seq: 0, createdAt: 1000 },
      { id: 'msg-1', clientMessageId: 'cm-0', seq: 1, createdAt: 900 },
    ],
    [
      { id: 'msg-2', clientMessageId: 'cm-1', seq: 2, createdAt: 1005 },
      { id: 'msg-1', clientMessageId: 'cm-0', seq: 1, createdAt: 900 },
    ]
  );
  assert.deepEqual(
    merged.map((m) => m.id),
    ['msg-1', 'msg-2']
  );
});

test('computeMessageStatus distinguishes sending, sent, read, and failed', () => {
  assert.equal(
    computeMessageStatus({ isOutgoing: true, conversationType: 'direct', seq: 0, pendingState: 'sending' }),
    'sending'
  );
  assert.equal(
    computeMessageStatus({ isOutgoing: true, conversationType: 'direct', seq: 0, pendingState: 'failed' }),
    'failed'
  );
  assert.equal(
    computeMessageStatus({ isOutgoing: true, conversationType: 'direct', seq: 5, otherLastReadSeq: 4 }),
    'sent'
  );
  assert.equal(
    computeMessageStatus({ isOutgoing: true, conversationType: 'direct', seq: 5, otherLastReadSeq: 5 }),
    'read'
  );
  assert.equal(
    computeMessageStatus({ isOutgoing: false, conversationType: 'direct', seq: 5, otherLastReadSeq: 5 }),
    null
  );
});

test('canManageGroupMember enforces owner/admin/member permissions', () => {
  assert.equal(canManageGroupMember('owner', 'admin', 'remove'), true);
  assert.equal(canManageGroupMember('owner', 'owner', 'remove'), false);
  assert.equal(canManageGroupMember('admin', 'member', 'remove'), true);
  assert.equal(canManageGroupMember('admin', 'admin', 'remove'), false);
  assert.equal(canManageGroupMember('member', 'member', 'add'), false);
  assert.equal(canManageGroupMember('owner', 'member', 'transfer_owner'), true);
});

test('formatMessageDateDivider labels today, yesterday, and older dates', () => {
  const now = new Date(2026, 10, 28, 15, 0, 0).getTime();
  const today = new Date(2026, 10, 28, 9, 30, 0).getTime();
  const yesterday = new Date(2026, 10, 27, 22, 0, 0).getTime();
  const older = new Date(2026, 10, 20, 12, 0, 0).getTime();

  assert.equal(formatMessageDateDivider(today, now), 'Hôm nay');
  assert.equal(formatMessageDateDivider(yesterday, now), 'Hôm qua');
  assert.match(formatMessageDateDivider(older, now), /20\/11/);
});

test('formatFileSize formats bytes, KB, and MB', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(5 * 1024 * 1024), '5.0 MB');
});

test('looksLikeEmail and validateEmail enforce valid format and reserved domain', () => {
  assert.equal(looksLikeEmail('minhanh'), false);
  assert.equal(looksLikeEmail('@minhanh'), false);
  assert.equal(looksLikeEmail('MinhAnh@gmail.com'), true);

  const ok = validateEmail('  MinhAnh@Gmail.Com ');
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, 'minhanh@gmail.com');

  assert.equal(validateEmail('not-an-email').valid, false);
  assert.equal(validateEmail('u.minhanh@auth.joymessenger.app').valid, false);
  assert.equal(validateEmail('someone@sub.auth.joymessenger.app').valid, false);
});

test('inferMimeType and upload mime helpers support photos, videos, audio voice messages, and documents', () => {
  assert.equal(inferMimeType({ name: 'clip.mp4', type: '' }), 'video/mp4');
  assert.equal(inferMimeType({ name: 'iphone.MOV', type: '' }), 'video/quicktime');
  assert.equal(inferMimeType({ name: 'photo.jpg', type: 'image/jpg' }), 'image/jpeg');
  assert.equal(inferMimeType({ name: 'voice.m4a', type: 'audio/x-m4a' }), 'audio/mp4');
  assert.equal(inferMimeType({ name: 'voice.webm', type: 'audio/webm;codecs=opus' }), 'audio/webm');

  assert.equal(isImageMimeType('image/webp'), true);
  assert.equal(isVideoMimeType('video/mp4'), true);
  assert.equal(isVideoMimeType('video/quicktime'), true);
  assert.equal(isAudioMimeType('audio/mp4'), true);
  assert.equal(isAudioMimeType('audio/webm;codecs=opus'), true);
  assert.equal(isSupportedUploadMimeType('video/mp4', 'message'), true);
  assert.equal(isSupportedUploadMimeType('audio/mp4', 'message'), true);
  assert.equal(isSupportedUploadMimeType('audio/mp4', 'avatar'), false);
  assert.equal(isSupportedUploadMimeType('video/mp4', 'avatar'), false);
  assert.equal(isSupportedUploadMimeType('image/png', 'group_avatar'), true);
});

test('duration and voice inbox preview formatting', () => {
  assert.equal(formatDurationSeconds(0), '0:00');
  assert.equal(formatDurationSeconds(18), '0:18');
  assert.equal(formatDurationSeconds(300), '5:00');
  assert.equal(formatDurationSeconds(3661), '1:01:01');
  assert.equal(formatVoiceDurationMs(18_400), '0:18');
  assert.equal(computeVoiceInboxPreview(18_000), 'Tin nhắn thoại · 0:18');
  assert.equal(computeVoiceInboxPreview(null), 'Tin nhắn thoại');
});
