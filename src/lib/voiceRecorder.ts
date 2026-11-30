export const VOICE_MAX_DURATION_MS = 5 * 60 * 1000; // 5 minutes
export const VOICE_WAVEFORM_BARS = 32;

const PREFERRED_AUDIO_MIME_TYPES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
];

export function selectBestAudioMimeType(
  isTypeSupported?: (mimeType: string) => boolean
): string {
  if (!isTypeSupported) return '';
  for (const candidate of PREFERRED_AUDIO_MIME_TYPES) {
    try {
      if (isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore probe errors on restrictive browsers
    }
  }
  return '';
}

export function stripMimeParams(mimeType: string): string {
  const base = (mimeType || '').trim().toLowerCase().split(';')[0];
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  return base || 'audio/webm';
}

export function extensionForAudioMime(mimeType: string): string {
  const base = stripMimeParams(mimeType);
  if (base === 'audio/mp4' || base === 'audio/aac') return '.m4a';
  if (base === 'audio/ogg') return '.ogg';
  if (base === 'audio/mpeg') return '.mp3';
  if (base === 'audio/wav' || base === 'audio/wave') return '.wav';
  return '.webm';
}

export function downsampleWaveformPeaks(
  samples: number[],
  barCount = VOICE_WAVEFORM_BARS
): number[] {
  const count = Math.max(8, Math.min(64, Math.floor(barCount)));
  if (!Array.isArray(samples) || samples.length === 0) {
    return Array.from({ length: count }, () => 18);
  }

  const out: number[] = [];
  const step = samples.length / count;
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((i + 1) * step)));
    let maxVal = 0;
    for (let j = start; j < end; j++) {
      const v = Number.isFinite(samples[j]) ? Math.abs(samples[j]) : 0;
      if (v > maxVal) maxVal = v;
    }
    const normalized = maxVal <= 1 ? maxVal * 100 : maxVal;
    out.push(Math.max(12, Math.min(100, Math.round(normalized))));
  }
  return out;
}

export function mapMediaDeviceError(
  error: unknown,
  kind: 'mic' | 'camera' | 'both'
): { message: string; cameraUnavailable: boolean; permissionDenied: boolean } {
  const name =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'name' in error
        ? String((error as { name?: unknown }).name || '')
        : '';

  const lower = name.toLowerCase();
  if (
    lower.includes('notallowed') ||
    lower.includes('permission') ||
    lower.includes('securityerror')
  ) {
    if (kind === 'camera') {
      return {
        message: 'Bạn chưa cấp quyền camera. Hãy bật quyền truy cập hoặc tiếp tục bằng âm thanh.',
        cameraUnavailable: true,
        permissionDenied: true,
      };
    }
    if (kind === 'both') {
      return {
        message: 'Bạn chưa cấp quyền micro hoặc camera. Vui lòng cho phép trong cài đặt trình duyệt.',
        cameraUnavailable: true,
        permissionDenied: true,
      };
    }
    return {
      message: 'Bạn chưa cấp quyền micro. Vui lòng cho phép truy cập micro trong trình duyệt.',
      cameraUnavailable: false,
      permissionDenied: true,
    };
  }

  if (lower.includes('notfound') || lower.includes('devicesnotfound')) {
    if (kind === 'camera' || kind === 'both') {
      return {
        message: 'Không tìm thấy camera khả dụng trên thiết bị này.',
        cameraUnavailable: true,
        permissionDenied: false,
      };
    }
    return {
      message: 'Không tìm thấy micro trên thiết bị này.',
      cameraUnavailable: false,
      permissionDenied: false,
    };
  }

  if (lower.includes('notreadable') || lower.includes('trackstart') || lower.includes('abort')) {
    if (kind === 'camera' || kind === 'both') {
      return {
        message: 'Camera hoặc micro đang được ứng dụng khác sử dụng.',
        cameraUnavailable: true,
        permissionDenied: false,
      };
    }
    return {
      message: 'Micro đang được ứng dụng khác sử dụng hoặc tạm thời không khả dụng.',
      cameraUnavailable: false,
      permissionDenied: false,
    };
  }

  if (kind === 'camera') {
    return {
      message: 'Không thể bật camera lúc này. Bạn có thể tiếp tục bằng âm thanh.',
      cameraUnavailable: true,
      permissionDenied: false,
    };
  }

  return {
    message: 'Không thể khởi động thiết bị âm thanh lúc này.',
    cameraUnavailable: false,
    permissionDenied: false,
  };
}

export function isVoiceHoldCancelGesture(deltaX: number, thresholdPx = 88): boolean {
  return deltaX <= -Math.abs(thresholdPx);
}

export function isVoiceHoldLockGesture(deltaY: number, thresholdPx = 72): boolean {
  return deltaY <= -Math.abs(thresholdPx);
}
