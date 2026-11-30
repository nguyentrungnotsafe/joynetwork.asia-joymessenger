import test from 'node:test';
import assert from 'node:assert/strict';
import {
  downsampleWaveformPeaks,
  extensionForAudioMime,
  isVoiceHoldCancelGesture,
  isVoiceHoldLockGesture,
  mapMediaDeviceError,
  selectBestAudioMimeType,
  stripMimeParams,
} from './voiceRecorder';

test('selectBestAudioMimeType picks cross-platform MP4 first when supported, else WebM Opus', () => {
  assert.equal(
    selectBestAudioMimeType((m) => m.startsWith('audio/mp4')),
    'audio/mp4;codecs=mp4a.40.2'
  );
  assert.equal(
    selectBestAudioMimeType((m) => m.startsWith('audio/webm')),
    'audio/webm;codecs=opus'
  );
  assert.equal(selectBestAudioMimeType(() => false), '');
});

test('extensionForAudioMime and stripMimeParams normalize audio containers cleanly', () => {
  assert.equal(stripMimeParams('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(stripMimeParams('audio/x-m4a'), 'audio/mp4');
  assert.equal(extensionForAudioMime('audio/mp4;codecs=mp4a.40.2'), '.m4a');
  assert.equal(extensionForAudioMime('audio/webm;codecs=opus'), '.webm');
  assert.equal(extensionForAudioMime('audio/ogg;codecs=opus'), '.ogg');
});

test('downsampleWaveformPeaks computes real bounded bar heights', () => {
  const peaks = downsampleWaveformPeaks([0.1, 0.9, 0.2, 0.5, 0.05, 0.7], 8);
  assert.equal(peaks.length, 8);
  assert.ok(peaks.every((p) => p >= 12 && p <= 100));
  assert.ok(peaks.some((p) => p >= 80));

  const emptyPeaks = downsampleWaveformPeaks([], 16);
  assert.equal(emptyPeaks.length, 16);
  assert.ok(emptyPeaks.every((p) => p === 18));
});

test('mapMediaDeviceError returns actionable Vietnamese messages and fallback flags', () => {
  const camDenied = mapMediaDeviceError({ name: 'NotAllowedError' }, 'camera');
  assert.equal(camDenied.cameraUnavailable, true);
  assert.equal(camDenied.permissionDenied, true);
  assert.match(camDenied.message, /tiếp tục bằng âm thanh/i);

  const micMissing = mapMediaDeviceError({ name: 'NotFoundError' }, 'mic');
  assert.equal(micMissing.cameraUnavailable, false);
  assert.match(micMissing.message, /micro/i);
});

test('hold-to-record cancel and lock gesture thresholds', () => {
  assert.equal(isVoiceHoldCancelGesture(-95), true);
  assert.equal(isVoiceHoldCancelGesture(-30), false);
  assert.equal(isVoiceHoldLockGesture(-80), true);
  assert.equal(isVoiceHoldLockGesture(-20), false);
});
