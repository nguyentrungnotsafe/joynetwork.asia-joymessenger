import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canTransitionCallStatus,
  formatCallHistoryText,
  formatCallStatusLabel,
  isTerminalCallStatus,
  resolveCallCollision,
  shouldAutoRejectBusy,
  shouldDismissRingingOnDevice,
} from './callState';

test('call state transitions enforce valid lifecycle and terminal locking', () => {
  assert.equal(canTransitionCallStatus('ringing', 'connecting'), true);
  assert.equal(canTransitionCallStatus('ringing', 'cancelled'), true);
  assert.equal(canTransitionCallStatus('connecting', 'connected'), true);
  assert.equal(canTransitionCallStatus('connected', 'ended'), true);

  assert.equal(isTerminalCallStatus('ended'), true);
  assert.equal(isTerminalCallStatus('missed'), true);
  assert.equal(canTransitionCallStatus('declined', 'connected'), false);
  assert.equal(canTransitionCallStatus('missed', 'connecting'), false);
  assert.equal(canTransitionCallStatus('ended', 'ringing'), false);
});

test('resolveCallCollision picks deterministic winner for simultaneous invites', () => {
  const earlier = { id: 'c-2', callerUid: 'u-b', createdAtMs: 1000 };
  const later = { id: 'c-1', callerUid: 'u-a', createdAtMs: 1050 };
  assert.equal(resolveCallCollision(earlier, later), 'c-2');

  const tieA = { id: 'c-2', callerUid: 'alice', createdAtMs: 1000 };
  const tieB = { id: 'c-1', callerUid: 'bob', createdAtMs: 1000 };
  assert.equal(resolveCallCollision(tieA, tieB), 'c-2');
});

test('shouldDismissRingingOnDevice stops ringing on second device once answered elsewhere', () => {
  assert.equal(
    shouldDismissRingingOnDevice(
      { status: 'ringing', calleeUid: 'trung', calleeDeviceId: null },
      'trung',
      'laptop-1'
    ),
    false
  );
  // Answering device itself must NOT be dismissed when status moves to connecting/connected
  assert.equal(
    shouldDismissRingingOnDevice(
      { status: 'connecting', calleeUid: 'trung', calleeDeviceId: 'phone-1' },
      'trung',
      'phone-1'
    ),
    false
  );
  assert.equal(
    shouldDismissRingingOnDevice(
      { status: 'connected', calleeUid: 'trung', calleeDeviceId: 'phone-1' },
      'trung',
      'phone-1'
    ),
    false
  );
  // Secondary device must stop ringing when another device claimed the call
  assert.equal(
    shouldDismissRingingOnDevice(
      { status: 'connecting', calleeUid: 'trung', calleeDeviceId: 'phone-1' },
      'trung',
      'laptop-1'
    ),
    true
  );
  assert.equal(
    shouldDismissRingingOnDevice(
      { status: 'ringing', calleeUid: 'trung', calleeDeviceId: 'phone-1' },
      'trung',
      'laptop-1'
    ),
    true
  );
  // Caller cancelling while calleeDeviceId is null flows through terminal handler, not multi-device dismissal
  assert.equal(
    shouldDismissRingingOnDevice(
      { status: 'cancelled', calleeUid: 'trung', calleeDeviceId: null },
      'trung',
      'phone-1'
    ),
    false
  );
});

test('shouldAutoRejectBusy keeps existing call and rejects new invite', () => {
  assert.equal(shouldAutoRejectBusy('call-1', 'connected', 'call-2'), true);
  assert.equal(shouldAutoRejectBusy('call-1', 'connected', 'call-1'), false);
  assert.equal(shouldAutoRejectBusy('call-1', 'ended', 'call-2'), false);
  assert.equal(shouldAutoRejectBusy(null, null, 'call-2'), false);
});

test('formatCallStatusLabel displays Vietnamese call progression accurately', () => {
  assert.equal(
    formatCallStatusLabel({ status: 'ringing', calleeRinging: false, isCaller: true }),
    'Đang gọi…'
  );
  assert.equal(
    formatCallStatusLabel({ status: 'ringing', calleeRinging: true, isCaller: true }),
    'Đang đổ chuông…'
  );
  assert.equal(
    formatCallStatusLabel({ status: 'connecting', calleeRinging: true, isCaller: true }),
    'Đang kết nối…'
  );
  assert.equal(
    formatCallStatusLabel({
      status: 'connected',
      calleeRinging: true,
      isCaller: true,
      durationSec: 75,
    }),
    '1:15'
  );
  assert.equal(
    formatCallStatusLabel({
      status: 'connected',
      calleeRinging: true,
      isCaller: true,
      isReconnecting: true,
    }),
    'Đang kết nối lại…'
  );
});

test('formatCallHistoryText shows missed call callback for callee and duration for connected call', () => {
  const missedCallee = formatCallHistoryText({
    mode: 'voice',
    outcome: 'missed',
    durationSec: 0,
    isCaller: false,
  });
  assert.equal(missedCallee.title, 'Cuộc gọi thoại nhỡ');
  assert.equal(missedCallee.showCallback, true);

  const connectedCaller = formatCallHistoryText({
    mode: 'video',
    outcome: 'connected',
    durationSec: 124,
    isCaller: true,
  });
  assert.equal(connectedCaller.title, 'Cuộc gọi video');
  assert.equal(connectedCaller.subtitle, 'Đi · 2:04');
  assert.equal(connectedCaller.showCallback, false);
});
