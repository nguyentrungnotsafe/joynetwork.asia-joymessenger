import { formatDurationSeconds } from '../shared/validation';
import type { CallMode, CallOutcome } from '../types/chat';

export type CallStatus =
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'ended'
  | 'declined'
  | 'missed'
  | 'busy'
  | 'cancelled'
  | 'failed';

export type CallAnswerMode = 'video' | 'audio';

export const CALL_RING_TIMEOUT_MS = 30_000;
export const CALL_RECONNECT_GRACE_MS = 12_000;

export const TERMINAL_CALL_STATUSES: ReadonlySet<CallStatus> = new Set([
  'ended',
  'declined',
  'missed',
  'busy',
  'cancelled',
  'failed',
]);

export interface CallSessionSummary {
  id: string;
  conversationId: string;
  callerUid: string;
  calleeUid: string;
  callerDeviceId: string;
  calleeDeviceId: string | null;
  mode: CallMode;
  answerMode: CallAnswerMode | null;
  status: CallStatus;
  calleeRinging: boolean;
  callerVideoEnabled: boolean;
  calleeVideoEnabled: boolean;
  createdAtMs: number;
  connectedAtMs: number | null;
  endedAtMs: number | null;
}

const VALID_TRANSITIONS: Record<CallStatus, ReadonlySet<CallStatus>> = {
  ringing: new Set(['connecting', 'declined', 'missed', 'busy', 'cancelled', 'failed']),
  connecting: new Set(['connected', 'ended', 'failed']),
  connected: new Set(['ended', 'failed']),
  ended: new Set(),
  declined: new Set(),
  missed: new Set(),
  busy: new Set(),
  cancelled: new Set(),
  failed: new Set(),
};

export function isTerminalCallStatus(status: CallStatus): boolean {
  return TERMINAL_CALL_STATUSES.has(status);
}

export function canTransitionCallStatus(from: CallStatus, to: CallStatus): boolean {
  if (from === to) return true;
  return VALID_TRANSITIONS[from]?.has(to) ?? false;
}

/**
 * Deterministic collision resolution when both users initiate a call on the same
 * direct conversation at almost the same moment.
 * Returns the ID of the winning call (smaller createdAtMs, tie-break smaller callerUid, then smaller id).
 */
export function resolveCallCollision(
  callA: Pick<CallSessionSummary, 'id' | 'callerUid' | 'createdAtMs'>,
  callB: Pick<CallSessionSummary, 'id' | 'callerUid' | 'createdAtMs'>
): string {
  if (callA.createdAtMs !== callB.createdAtMs) {
    return callA.createdAtMs < callB.createdAtMs ? callA.id : callB.id;
  }
  if (callA.callerUid !== callB.callerUid) {
    return callA.callerUid < callB.callerUid ? callA.id : callB.id;
  }
  return callA.id <= callB.id ? callA.id : callB.id;
}

/**
 * Multi-device guard: if the callee signed in on two devices (e.g. phone & laptop)
 * and answered on one device, all other devices for that callee immediately stop ringing.
 */
export function shouldDismissRingingOnDevice(
  call: Pick<CallSessionSummary, 'status' | 'calleeUid' | 'calleeDeviceId'>,
  myUid: string,
  myDeviceId: string
): boolean {
  if (call.calleeUid !== myUid) return false;
  if (call.calleeDeviceId && call.calleeDeviceId === myDeviceId) return false;
  if (call.calleeDeviceId && call.calleeDeviceId !== myDeviceId) return true;
  if (call.status === 'connecting' || call.status === 'connected') return true;
  return false;
}

export function shouldAutoRejectBusy(
  activeCallId: string | null,
  activeCallStatus: CallStatus | null,
  incomingCallId: string
): boolean {
  if (!activeCallId || activeCallId === incomingCallId) return false;
  if (!activeCallStatus) return false;
  return !isTerminalCallStatus(activeCallStatus);
}

export function callStatusToOutcome(status: CallStatus): CallOutcome {
  switch (status) {
    case 'ended':
    case 'connected':
      return 'connected';
    case 'declined':
      return 'declined';
    case 'missed':
      return 'missed';
    case 'busy':
      return 'busy';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'failed';
  }
}

export function formatCallStatusLabel(params: {
  status: CallStatus;
  calleeRinging: boolean;
  isCaller: boolean;
  isReconnecting?: boolean;
  durationSec?: number;
}): string {
  if (params.isReconnecting && (params.status === 'connected' || params.status === 'connecting')) {
    return 'Đang kết nối lại…';
  }
  switch (params.status) {
    case 'ringing':
      if (!params.isCaller) return 'Cuộc gọi đến';
      return params.calleeRinging ? 'Đang đổ chuông…' : 'Đang gọi…';
    case 'connecting':
      return 'Đang kết nối…';
    case 'connected':
      return formatDurationSeconds(params.durationSec ?? 0);
    case 'declined':
      return params.isCaller ? 'Người nhận đã từ chối' : 'Đã từ chối cuộc gọi';
    case 'busy':
      return 'Người nhận đang bận';
    case 'missed':
      return 'Không trả lời';
    case 'cancelled':
      return 'Đã hủy cuộc gọi';
    case 'failed':
      return 'Không thể kết nối cuộc gọi';
    case 'ended':
      return 'Đã kết thúc';
  }
}

export function formatCallHistoryText(params: {
  mode: CallMode;
  outcome: CallOutcome;
  durationSec: number;
  isCaller: boolean;
}): { title: string; subtitle: string; showCallback: boolean } {
  const modeLabel = params.mode === 'video' ? 'Cuộc gọi video' : 'Cuộc gọi thoại';

  if (params.outcome === 'connected') {
    return {
      title: modeLabel,
      subtitle:
        params.durationSec > 0
          ? `${params.isCaller ? 'Đi' : 'Đến'} · ${formatDurationSeconds(params.durationSec)}`
          : `${params.isCaller ? 'Đi' : 'Đến'} · Đã kết nối`,
      showCallback: false,
    };
  }

  if (params.outcome === 'missed') {
    return {
      title: params.isCaller
        ? modeLabel
        : params.mode === 'video'
          ? 'Cuộc gọi video nhỡ'
          : 'Cuộc gọi thoại nhỡ',
      subtitle: params.isCaller ? 'Không trả lời' : 'Bấm để gọi lại',
      showCallback: !params.isCaller,
    };
  }

  if (params.outcome === 'declined') {
    return {
      title: modeLabel,
      subtitle: params.isCaller ? 'Đã từ chối' : 'Bạn đã từ chối',
      showCallback: false,
    };
  }

  if (params.outcome === 'busy') {
    return {
      title: modeLabel,
      subtitle: params.isCaller ? 'Người nhận đang bận' : 'Cuộc gọi khi đang bận',
      showCallback: !params.isCaller,
    };
  }

  if (params.outcome === 'cancelled') {
    return {
      title: modeLabel,
      subtitle: params.isCaller ? 'Đã hủy' : 'Người gọi đã hủy',
      showCallback: !params.isCaller,
    };
  }

  return {
    title: modeLabel,
    subtitle: 'Kết nối gián đoạn',
    showCallback: true,
  };
}

export function formatCallInboxPreview(params: {
  mode: CallMode;
  outcome: CallOutcome;
  isCaller: boolean;
}): string {
  const { title, subtitle } = formatCallHistoryText({
    mode: params.mode,
    outcome: params.outcome,
    durationSec: 0,
    isCaller: params.isCaller,
  });
  return params.outcome === 'missed' && !params.isCaller ? title : `${title} · ${subtitle}`;
}
