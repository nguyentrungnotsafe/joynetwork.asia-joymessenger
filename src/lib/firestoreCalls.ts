import {
  collection,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type { CallMode } from '../types/chat';
import {
  canTransitionCallStatus,
  isTerminalCallStatus,
  type CallAnswerMode,
  type CallStatus,
} from './callState';
import { db, handleFirestoreError, OperationType } from './firebase';

export interface CallSessionDoc {
  callId: string;
  conversationId: string;
  callerUid: string;
  calleeUid: string;
  participantUids: string[];
  callerDeviceId: string;
  calleeDeviceId: string | null;
  mode: CallMode;
  answerMode: CallAnswerMode | null;
  status: CallStatus;
  calleeRinging: boolean;
  callerVideoEnabled: boolean;
  calleeVideoEnabled: boolean;
  offerSdp: string | null;
  answerSdp: string | null;
  callerHeartbeatAtMs: number;
  calleeHeartbeatAtMs: number | null;
  connectedAtMs: number | null;
  endedAtMs: number | null;
  historyMessageId: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CallCandidateDoc {
  id: string;
  callId: string;
  senderUid: string;
  senderDeviceId: string;
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  createdAtMs: number;
}

const DEVICE_SESSION_STORAGE_KEY = 'joy_rtc_device_session_id';
let memoryDeviceId = '';

export function getOrCreateDeviceSessionId(): string {
  if (memoryDeviceId) return memoryDeviceId;
  const fallback = () => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `dev_${crypto.randomUUID().replace(/-/g, '')}`;
    }
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return `dev_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  };

  try {
    const existing = window.sessionStorage.getItem(DEVICE_SESSION_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      memoryDeviceId = existing;
      return existing;
    }
    const created = fallback();
    window.sessionStorage.setItem(DEVICE_SESSION_STORAGE_KEY, created);
    memoryDeviceId = created;
    return created;
  } catch {
    memoryDeviceId = fallback();
    return memoryDeviceId;
  }
}

function toMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof (val as any).toMillis === 'function') {
    return (val as any).toMillis();
  }
  return Date.now();
}

function toNullableMs(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  return toMs(val);
}

function mapCallSessionDoc(id: string, data: any): CallSessionDoc {
  return {
    callId: String(data.callId || id),
    conversationId: String(data.conversationId || ''),
    callerUid: String(data.callerUid || ''),
    calleeUid: String(data.calleeUid || ''),
    participantUids: Array.isArray(data.participantUids) ? data.participantUids.map(String) : [],
    callerDeviceId: String(data.callerDeviceId || ''),
    calleeDeviceId: data.calleeDeviceId ? String(data.calleeDeviceId) : null,
    mode: data.mode === 'video' ? 'video' : 'voice',
    answerMode:
      data.answerMode === 'video' || data.answerMode === 'audio' ? data.answerMode : null,
    status: String(data.status || 'ringing') as CallStatus,
    calleeRinging: Boolean(data.calleeRinging),
    callerVideoEnabled: Boolean(data.callerVideoEnabled),
    calleeVideoEnabled: Boolean(data.calleeVideoEnabled),
    offerSdp: typeof data.offerSdp === 'string' ? data.offerSdp : null,
    answerSdp: typeof data.answerSdp === 'string' ? data.answerSdp : null,
    callerHeartbeatAtMs: toMs(data.callerHeartbeatAt),
    calleeHeartbeatAtMs: toNullableMs(data.calleeHeartbeatAt),
    connectedAtMs: toNullableMs(data.connectedAt),
    endedAtMs: toNullableMs(data.endedAt),
    historyMessageId: data.historyMessageId ? String(data.historyMessageId) : null,
    createdAtMs: toMs(data.createdAt),
    updatedAtMs: toMs(data.updatedAt),
  };
}

export function subscribeMyCallSessions(
  myUid: string,
  onChange: (calls: CallSessionDoc[]) => void
): Unsubscribe {
  const q = query(collection(db, 'calls'), where('participantUids', 'array-contains', myUid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapCallSessionDoc(d.id, d.data()))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onChange(list);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'calls');
    }
  );
}

export function subscribeCallCandidates(
  callId: string,
  myUid: string,
  onCandidate: (candidate: CallCandidateDoc) => void
): Unsubscribe {
  const q = query(
    collection(db, 'calls', callId, 'candidates'),
    where('participantUids', 'array-contains', myUid)
  );
  const seenIds = new Set<string>();
  return onSnapshot(
    q,
    (snap) => {
      for (const change of snap.docChanges()) {
        if (change.type !== 'added' && change.type !== 'modified') continue;
        if (seenIds.has(change.doc.id)) continue;
        seenIds.add(change.doc.id);
        const d = change.doc.data();
        onCandidate({
          id: change.doc.id,
          callId: String(d.callId || callId),
          senderUid: String(d.senderUid || ''),
          senderDeviceId: String(d.senderDeviceId || ''),
          candidate: String(d.candidate || ''),
          sdpMid: d.sdpMid ? String(d.sdpMid) : null,
          sdpMLineIndex: typeof d.sdpMLineIndex === 'number' ? d.sdpMLineIndex : null,
          createdAtMs: toMs(d.createdAt),
        });
      }
    },
    (err) => {
      if ((err as any)?.code === 'permission-denied') return;
      handleFirestoreError(err, OperationType.LIST, `calls/${callId}/candidates`);
    }
  );
}

export async function createCallInvite(params: {
  callId: string;
  conversationId: string;
  callerUid: string;
  calleeUid: string;
  callerDeviceId: string;
  mode: CallMode;
  offerSdp: string;
}): Promise<void> {
  const nowTs = serverTimestamp();
  const path = `calls/${params.callId}`;
  try {
    await setDoc(doc(db, 'calls', params.callId), {
      callId: params.callId,
      conversationId: params.conversationId,
      callerUid: params.callerUid,
      calleeUid: params.calleeUid,
      participantUids: [params.callerUid, params.calleeUid],
      callerDeviceId: params.callerDeviceId,
      calleeDeviceId: null,
      mode: params.mode,
      answerMode: null,
      status: 'ringing',
      calleeRinging: false,
      callerVideoEnabled: params.mode === 'video',
      calleeVideoEnabled: false,
      offerSdp: params.offerSdp.slice(0, 32768),
      answerSdp: null,
      callerHeartbeatAt: nowTs,
      calleeHeartbeatAt: null,
      connectedAt: null,
      endedAt: null,
      historyMessageId: null,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function acknowledgeCallRinging(callId: string): Promise<void> {
  const callRef = doc(db, 'calls', callId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(callRef);
      if (!snap.exists()) return;
      const data = snap.data();
      if (data.status !== 'ringing' || data.calleeRinging === true) return;
      const nowTs = serverTimestamp();
      tx.update(callRef, {
        calleeRinging: true,
        calleeHeartbeatAt: nowTs,
        updatedAt: nowTs,
      });
    });
  } catch {
    // Non-fatal if call already changed state
  }
}

export async function acceptCallSession(params: {
  callId: string;
  calleeDeviceId: string;
  answerMode: CallAnswerMode;
  answerSdp: string;
}): Promise<boolean> {
  const callRef = doc(db, 'calls', params.callId);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(callRef);
      if (!snap.exists()) return false;
      const data = snap.data();
      if (data.status !== 'ringing' || data.calleeDeviceId) {
        return false;
      }
      const nowTs = serverTimestamp();
      tx.update(callRef, {
        status: 'connecting',
        calleeDeviceId: params.calleeDeviceId,
        answerMode: params.answerMode,
        answerSdp: params.answerSdp.slice(0, 32768),
        calleeVideoEnabled: params.answerMode === 'video',
        calleeHeartbeatAt: nowTs,
        updatedAt: nowTs,
      });
      return true;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `calls/${params.callId}`);
  }
}

export async function markCallConnected(callId: string): Promise<void> {
  const callRef = doc(db, 'calls', callId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(callRef);
      if (!snap.exists()) return;
      const data = snap.data();
      if (data.status !== 'connecting') return;
      const nowTs = serverTimestamp();
      tx.update(callRef, {
        status: 'connected',
        connectedAt: nowTs,
        updatedAt: nowTs,
      });
    });
  } catch {
    // Ignore if peer already moved call state
  }
}

export async function updateCallSdp(
  callId: string,
  patch: Partial<{ offerSdp: string; answerSdp: string }>
): Promise<void> {
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (patch.offerSdp !== undefined) payload.offerSdp = patch.offerSdp.slice(0, 32768);
  if (patch.answerSdp !== undefined) payload.answerSdp = patch.answerSdp.slice(0, 32768);
  try {
    await updateDoc(doc(db, 'calls', callId), payload);
  } catch {
    // Non-fatal during call teardown
  }
}

export async function updateCallVideoEnabled(
  callId: string,
  role: 'caller' | 'callee',
  enabled: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'calls', callId), {
      ...(role === 'caller' ? { callerVideoEnabled: enabled } : { calleeVideoEnabled: enabled }),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal
  }
}

export async function touchCallHeartbeat(
  callId: string,
  role: 'caller' | 'callee'
): Promise<void> {
  const nowTs = serverTimestamp();
  try {
    await updateDoc(doc(db, 'calls', callId), {
      ...(role === 'caller' ? { callerHeartbeatAt: nowTs } : { calleeHeartbeatAt: nowTs }),
      updatedAt: nowTs,
    });
  } catch {
    // Non-fatal heartbeat
  }
}

export async function settleCallStatus(
  callId: string,
  nextStatus: 'ended' | 'declined' | 'missed' | 'busy' | 'cancelled' | 'failed'
): Promise<CallSessionDoc | null> {
  const callRef = doc(db, 'calls', callId);
  try {
    let settled: CallSessionDoc | null = null;
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(callRef);
      if (!snap.exists()) return;
      const data = snap.data();
      const currentStatus = String(data.status) as CallStatus;
      if (isTerminalCallStatus(currentStatus)) {
        settled = mapCallSessionDoc(snap.id, data);
        return;
      }
      if (!canTransitionCallStatus(currentStatus, nextStatus)) {
        settled = mapCallSessionDoc(snap.id, data);
        return;
      }
      const nowTs = serverTimestamp();
      tx.update(callRef, {
        status: nextStatus,
        endedAt: nowTs,
        updatedAt: nowTs,
      });
      settled = {
        ...mapCallSessionDoc(snap.id, data),
        status: nextStatus,
        endedAtMs: Date.now(),
      };
    });
    return settled;
  } catch {
    return null;
  }
}

export async function sendIceCandidate(params: {
  callId: string;
  senderUid: string;
  senderDeviceId: string;
  participantUids: string[];
  candidate: RTCIceCandidateInit;
}): Promise<void> {
  if (!params.candidate.candidate) return;
  const candId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `cand_${crypto.randomUUID().replace(/-/g, '')}`
      : `cand_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;

  try {
    await setDoc(doc(db, 'calls', params.callId, 'candidates', candId), {
      callId: params.callId,
      senderUid: params.senderUid,
      senderDeviceId: params.senderDeviceId,
      participantUids: params.participantUids,
      candidate: params.candidate.candidate.slice(0, 2048),
      sdpMid: params.candidate.sdpMid ? params.candidate.sdpMid.slice(0, 64) : null,
      sdpMLineIndex:
        typeof params.candidate.sdpMLineIndex === 'number' &&
        params.candidate.sdpMLineIndex >= 0 &&
        params.candidate.sdpMLineIndex <= 32
          ? params.candidate.sdpMLineIndex
          : null,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if call just ended while ICE gathering flushed
  }
}
