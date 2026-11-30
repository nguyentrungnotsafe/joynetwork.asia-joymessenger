import { useCallback, useEffect, useRef, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { fetchIceServers } from '../lib/api';
import { pauseAllVoicePlayback } from '../lib/audioPlaybackBus';
import {
  CALL_RECONNECT_GRACE_MS,
  CALL_RING_TIMEOUT_MS,
  callStatusToOutcome,
  isTerminalCallStatus,
  resolveCallCollision,
  shouldAutoRejectBusy,
  shouldDismissRingingOnDevice,
  type CallAnswerMode,
  type CallStatus,
} from '../lib/callState';
import { db } from '../lib/firebase';
import {
  acceptCallSession,
  acknowledgeCallRinging,
  createCallInvite,
  getOrCreateDeviceSessionId,
  markCallConnected,
  sendIceCandidate,
  settleCallStatus,
  subscribeCallCandidates,
  subscribeMyCallSessions,
  touchCallHeartbeat,
  updateCallSdp,
  updateCallVideoEnabled,
  type CallSessionDoc,
} from '../lib/firestoreCalls';
import { profileDataToUserSummary, recordCallHistoryEventInFirestore } from '../lib/firestoreChat';
import { mapMediaDeviceError } from '../lib/voiceRecorder';
import type { AuthUser, CallMode, ConversationPreview, UserSummary } from '../types/chat';

export interface CallPeerInfo {
  uid: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
}

export interface CallMediaErrorState {
  message: string;
  canContinueAudioOnly: boolean;
}

export interface WebRTCCallController {
  activeCall: CallSessionDoc | null;
  peerInfo: CallPeerInfo | null;
  isCaller: boolean;
  isMinimized: boolean;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  isMicMuted: boolean;
  isCameraOn: boolean;
  facingMode: 'user' | 'environment';
  canSwitchCamera: boolean;
  isReconnecting: boolean;
  durationSec: number;
  mediaError: CallMediaErrorState | null;
  autoplayBlocked: boolean;
  supportsSinkId: boolean;
  audioOutputs: MediaDeviceInfo[];
  selectedSinkId: string;
  isMicCapturedByCall: boolean;
  startCall: (conversation: ConversationPreview, mode: CallMode) => Promise<void>;
  acceptCall: (answerMode: CallAnswerMode) => Promise<void>;
  declineCall: () => Promise<void>;
  cancelOrEndCall: () => Promise<void>;
  toggleMuteMic: () => void;
  toggleCamera: () => Promise<void>;
  switchCamera: () => Promise<void>;
  selectAudioOutput: (deviceId: string) => void;
  setMinimized: (minimized: boolean) => void;
  clearAutoplayBlocked: () => void;
  retryAudioOnlyAfterMediaError: () => Promise<void>;
  dismissMediaError: () => void;
  cleanupForLogout: () => Promise<void>;
}

function generateCallId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `call_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `call_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function getRelayOnlyFlag(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('relayOnly') === '1';
  } catch {
    return false;
  }
}

export function useWebRTCCall(params: {
  currentUser: AuthUser | null;
  conversations: ConversationPreview[];
  onIncomingCallArrived?: () => void;
}): WebRTCCallController {
  const { currentUser, conversations, onIncomingCallArrived } = params;
  const deviceId = getOrCreateDeviceSessionId();

  const [activeCall, setActiveCall] = useState<CallSessionDoc | null>(null);
  const [peerInfo, setPeerInfo] = useState<CallPeerInfo | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [canSwitchCamera, setCanSwitchCamera] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [mediaError, setMediaError] = useState<CallMediaErrorState | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedSinkId, setSelectedSinkId] = useState('');

  const supportsSinkId =
    typeof HTMLMediaElement !== 'undefined' &&
    typeof (HTMLMediaElement.prototype as any).setSinkId === 'function';

  const currentUserRef = useRef<AuthUser | null>(currentUser);
  currentUserRef.current = currentUser;

  const conversationsRef = useRef<ConversationPreview[]>(conversations);
  conversationsRef.current = conversations;

  const activeCallRef = useRef<CallSessionDoc | null>(null);
  activeCallRef.current = activeCall;

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const candUnsubRef = useRef<(() => void) | null>(null);
  const pendingIceCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingOutgoingIceRef = useRef<Array<{ callId: string; participantUids: string[]; candidate: RTCIceCandidateInit }>>([]);
  const signalingReadyCallIdRef = useRef<string | null>(null);
  const remoteDescSetRef = useRef(false);
  const appliedAnswerSdpRef = useRef<string | null>(null);
  const appliedOfferSdpRef = useRef<string | null>(null);
  const dismissedCallIdsRef = useRef<Set<string>>(new Set());
  const handledTerminalIdsRef = useRef<Set<string>>(new Set());
  const loggedHistoryIdsRef = useRef<Set<string>>(new Set());
  const markedConnectedCallIdsRef = useRef<Set<string>>(new Set());
  const ringToneTimerRef = useRef<number | null>(null);
  const ringToneCtxRef = useRef<AudioContext | null>(null);
  const ringTimeoutTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const connectedFallbackTimerRef = useRef<number | null>(null);
  const outcomeDismissTimerRef = useRef<number | null>(null);
  const localConnectedAtRef = useRef<number | null>(null);
  const peerCacheRef = useRef<Map<string, UserSummary>>(new Map());
  const facingModeRef = useRef<'user' | 'environment'>('user');
  facingModeRef.current = facingMode;
  const startingNewCallRef = useRef(false);

  const stopRingtone = useCallback(() => {
    if (ringToneTimerRef.current !== null) {
      window.clearInterval(ringToneTimerRef.current);
      ringToneTimerRef.current = null;
    }
    if (ringToneCtxRef.current) {
      ringToneCtxRef.current.close().catch(() => {});
      ringToneCtxRef.current = null;
    }
  }, []);

  const startIncomingRingtone = useCallback(() => {
    stopRingtone();
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      ringToneCtxRef.current = ctx;
      const pulse = () => {
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        try {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(520, ctx.currentTime);
          osc.frequency.setValueAtTime(660, ctx.currentTime + 0.16);
          gain.gain.setValueAtTime(0.001, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.04);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.45);
        } catch {
          // Ignore autoplay restriction before user gesture
        }
      };
      pulse();
      ringToneTimerRef.current = window.setInterval(pulse, 2200);
    } catch {
      // Ignore ringtone synthesis failure
    }
  }, [stopRingtone]);

  const releaseAllMediaAndPeer = useCallback(() => {
    stopRingtone();
    if (ringTimeoutTimerRef.current !== null) {
      window.clearTimeout(ringTimeoutTimerRef.current);
      ringTimeoutTimerRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (connectedFallbackTimerRef.current !== null) {
      window.clearTimeout(connectedFallbackTimerRef.current);
      connectedFallbackTimerRef.current = null;
    }
    if (candUnsubRef.current) {
      candUnsubRef.current();
      candUnsubRef.current = null;
    }
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      localStreamRef.current = null;
    }
    if (remoteStreamRef.current) {
      for (const track of remoteStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      remoteStreamRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.ontrack = null;
        pcRef.current.onicecandidate = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // ignore
      }
      pcRef.current = null;
    }
    pendingIceCandidatesRef.current = [];
    pendingOutgoingIceRef.current = [];
    signalingReadyCallIdRef.current = null;
    remoteDescSetRef.current = false;
    appliedAnswerSdpRef.current = null;
    appliedOfferSdpRef.current = null;
    localConnectedAtRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setIsMicMuted(false);
    setIsCameraOn(false);
    setIsReconnecting(false);
  }, [stopRingtone]);

  const refreshMediaDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      const isCoarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
      setCanSwitchCamera(videoInputs.length > 1 || isCoarse);
      if (supportsSinkId) {
        setAudioOutputs(devices.filter((d) => d.kind === 'audiooutput'));
      }
    } catch {
      // Ignore device enumeration errors
    }
  }, [supportsSinkId]);

  const resolvePeerInfo = useCallback(
    async (call: CallSessionDoc): Promise<CallPeerInfo> => {
      const myUid = currentUserRef.current?.id || '';
      const peerUid = call.callerUid === myUid ? call.calleeUid : call.callerUid;
      const conv = conversationsRef.current.find((c) => c.id === call.conversationId);
      if (conv && conv.type === 'direct') {
        return {
          uid: peerUid,
          displayName: conv.title,
          username: conv.username || 'user',
          avatarUrl: conv.avatarUrl,
        };
      }
      const cached = peerCacheRef.current.get(peerUid);
      if (cached) {
        return {
          uid: peerUid,
          displayName: cached.displayName,
          username: cached.username,
          avatarUrl: cached.avatarUrl,
        };
      }
      try {
        const snap = await getDoc(doc(db, 'profiles', peerUid));
        if (snap.exists()) {
          const sum = profileDataToUserSummary(snap.data());
          peerCacheRef.current.set(peerUid, sum);
          return {
            uid: peerUid,
            displayName: sum.displayName,
            username: sum.username,
            avatarUrl: sum.avatarUrl,
          };
        }
      } catch {
        // Fallback name
      }
      return {
        uid: peerUid,
        displayName: 'Người dùng Joy',
        username: 'user',
        avatarUrl: null,
      };
    },
    []
  );

  const persistCallHistoryOnce = useCallback(
    async (call: CallSessionDoc, knownDurationSec?: number) => {
      const me = currentUserRef.current;
      if (!me) return;
      if (loggedHistoryIdsRef.current.has(call.callId) || call.historyMessageId) return;

      const isCaller = call.callerUid === me.id;
      const outcome = callStatusToOutcome(call.status);
      // Avoid racing caller & callee at exact same millisecond where natural owner is known:
      // caller logs missed/cancelled; callee logs declined/busy; for ended/failed caller writes first and callee is backup after 350ms
      const shouldWaitBriefly =
        (call.status === 'ended' || call.status === 'failed') && !isCaller;
      if ((call.status === 'missed' || call.status === 'cancelled') && !isCaller) {
        return;
      }
      if ((call.status === 'declined' || call.status === 'busy') && isCaller) {
        return;
      }

      if (shouldWaitBriefly) {
        await new Promise((r) => setTimeout(r, 350));
      }

      if (loggedHistoryIdsRef.current.has(call.callId)) return;
      loggedHistoryIdsRef.current.add(call.callId);

      let sec = knownDurationSec ?? 0;
      if (sec <= 0 && call.connectedAtMs) {
        const endAt = call.endedAtMs || Date.now();
        sec = Math.max(0, Math.round((endAt - call.connectedAtMs) / 1000));
      }

      await recordCallHistoryEventInFirestore({
        conversationId: call.conversationId,
        myProfile: me,
        callId: call.callId,
        mode: call.mode,
        outcome,
        durationSec: sec,
        callerUid: call.callerUid,
        calleeUid: call.calleeUid,
      });
    },
    []
  );

  const setupPeerConnection = useCallback(
    async (callId: string, participantUids: string[]) => {
      const me = currentUserRef.current;
      if (!me) throw new Error('Chưa đăng nhập');

      const iceConfig = await fetchIceServers({ relayOnly: getRelayOnlyFlag() });
      const pc = new RTCPeerConnection({
        iceServers: iceConfig.iceServers,
        iceTransportPolicy: iceConfig.iceTransportPolicy,
      });
      pcRef.current = pc;

      const incomingStream = new MediaStream();
      remoteStreamRef.current = incomingStream;
      setRemoteStream(incomingStream);

      pc.ontrack = (ev) => {
        if (ev.streams && ev.streams[0]) {
          for (const tr of ev.streams[0].getTracks()) {
            if (!incomingStream.getTracks().some((t) => t.id === tr.id)) {
              incomingStream.addTrack(tr);
            }
          }
        } else if (ev.track) {
          if (!incomingStream.getTracks().some((t) => t.id === ev.track.id)) {
            incomingStream.addTrack(ev.track);
          }
        }
        // Trigger React re-render with updated MediaStream reference
        setRemoteStream(new MediaStream(incomingStream.getTracks()));
      };

      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        const candJson = ev.candidate.toJSON();
        if (signalingReadyCallIdRef.current !== callId) {
          pendingOutgoingIceRef.current.push({ callId, participantUids, candidate: candJson });
          return;
        }
        if (activeCallRef.current?.callId === callId) {
          void sendIceCandidate({
            callId,
            senderUid: me.id,
            senderDeviceId: deviceId,
            participantUids,
            candidate: candJson,
          });
        }
      };

      const handleConnChange = () => {
        if (activeCallRef.current?.callId !== callId) return;
        const iceState = pc.iceConnectionState;
        const connState = pc.connectionState;

        if (iceState === 'connected' || iceState === 'completed' || connState === 'connected') {
          setIsReconnecting(false);
          if (reconnectTimerRef.current !== null) {
            window.clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = null;
          }
          if (!localConnectedAtRef.current) {
            localConnectedAtRef.current = Date.now();
          }
          if (
            activeCallRef.current?.status === 'connecting' &&
            !markedConnectedCallIdsRef.current.has(callId)
          ) {
            if (activeCallRef.current.callerUid === me.id) {
              markedConnectedCallIdsRef.current.add(callId);
              void markCallConnected(callId);
            } else if (connectedFallbackTimerRef.current === null) {
              connectedFallbackTimerRef.current = window.setTimeout(() => {
                connectedFallbackTimerRef.current = null;
                if (
                  activeCallRef.current?.callId === callId &&
                  activeCallRef.current?.status === 'connecting' &&
                  !markedConnectedCallIdsRef.current.has(callId)
                ) {
                  markedConnectedCallIdsRef.current.add(callId);
                  void markCallConnected(callId);
                }
              }, 1200);
            }
          }
        } else if (iceState === 'disconnected' || connState === 'disconnected') {
          setIsReconnecting(true);
          if (activeCallRef.current?.callerUid === me.id && typeof pc.restartIce === 'function') {
            try {
              pc.restartIce();
            } catch {
              // ignore
            }
          }
          if (reconnectTimerRef.current === null) {
            reconnectTimerRef.current = window.setTimeout(async () => {
              reconnectTimerRef.current = null;
              const cur = activeCallRef.current;
              if (cur && cur.callId === callId && !isTerminalCallStatus(cur.status)) {
                const target = cur.status === 'connected' ? 'ended' : 'failed';
                const settled = await settleCallStatus(callId, target);
                if (settled) await persistCallHistoryOnce(settled, durationSec);
              }
            }, CALL_RECONNECT_GRACE_MS);
          }
        } else if (iceState === 'failed' || connState === 'failed') {
          setIsReconnecting(true);
          if (reconnectTimerRef.current === null) {
            reconnectTimerRef.current = window.setTimeout(async () => {
              reconnectTimerRef.current = null;
              const cur = activeCallRef.current;
              if (cur && cur.callId === callId && !isTerminalCallStatus(cur.status)) {
                const settled = await settleCallStatus(
                  callId,
                  cur.status === 'connected' ? 'ended' : 'failed'
                );
                if (settled) await persistCallHistoryOnce(settled, durationSec);
              }
            }, 3500);
          }
        }
      };

      pc.oniceconnectionstatechange = handleConnChange;
      pc.onconnectionstatechange = handleConnChange;

      if (candUnsubRef.current) candUnsubRef.current();
      candUnsubRef.current = subscribeCallCandidates(callId, me.id, (candDoc) => {
        if (candDoc.senderDeviceId === deviceId) return;
        const curCall = activeCallRef.current;
        if (!curCall || curCall.callId !== callId) return;
        // If I am caller and peer already locked calleeDeviceId, ignore stale devices
        if (
          curCall.callerUid === me.id &&
          curCall.calleeDeviceId &&
          candDoc.senderDeviceId !== curCall.calleeDeviceId
        ) {
          return;
        }
        const init: RTCIceCandidateInit = {
          candidate: candDoc.candidate,
          sdpMid: candDoc.sdpMid ?? undefined,
          sdpMLineIndex: candDoc.sdpMLineIndex ?? undefined,
        };
        if (!remoteDescSetRef.current || !pc.remoteDescription) {
          pendingIceCandidatesRef.current.push(init);
        } else {
          pc.addIceCandidate(new RTCIceCandidate(init)).catch(() => {});
        }
      });

      return pc;
    },
    [deviceId, durationSec, persistCallHistoryOnce]
  );

  const flushPendingOutgoingIceCandidates = useCallback(
    async (callId: string) => {
      const me = currentUserRef.current;
      if (!me) return;
      signalingReadyCallIdRef.current = callId;
      const queued = pendingOutgoingIceRef.current.filter((item) => item.callId === callId);
      pendingOutgoingIceRef.current = pendingOutgoingIceRef.current.filter(
        (item) => item.callId !== callId
      );
      for (const item of queued) {
        void sendIceCandidate({
          callId,
          senderUid: me.id,
          senderDeviceId: deviceId,
          participantUids: item.participantUids,
          candidate: item.candidate,
        });
      }
    },
    [deviceId]
  );

  const flushPendingIceCandidates = useCallback(async (pc: RTCPeerConnection) => {
    const queued = [...pendingIceCandidatesRef.current];
    pendingIceCandidatesRef.current = [];
    for (const c of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // ignore stale ICE
      }
    }
  }, []);

  const acquireUserMediaForCall = useCallback(
    async (wantVideo: boolean): Promise<{ stream: MediaStream; videoEnabled: boolean }> => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('Trình duyệt chưa hỗ trợ gọi thoại/video hoặc cần mở qua HTTPS.');
      }
      if (!wantVideo) {
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        return { stream: audioStream, videoEnabled: false };
      }

      try {
        const avStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: {
            facingMode: { ideal: facingModeRef.current },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        return { stream: avStream, videoEnabled: avStream.getVideoTracks().length > 0 };
      } catch (err) {
        const mapped = mapMediaDeviceError(err, 'both');
        const customErr = new Error(mapped.message) as Error & { cameraUnavailable?: boolean };
        customErr.cameraUnavailable = mapped.cameraUnavailable;
        throw customErr;
      }
    },
    []
  );

  // Subscribe globally to calls for the authenticated user
  useEffect(() => {
    if (!currentUser) {
      releaseAllMediaAndPeer();
      setActiveCall(null);
      setPeerInfo(null);
      return;
    }

    const unsub = subscribeMyCallSessions(currentUser.id, async (calls) => {
      const me = currentUserRef.current;
      if (!me) return;

      const currentActive = activeCallRef.current;

      // 1. Update active call if it changed in Firestore
      if (currentActive) {
        const updated = calls.find((c) => c.callId === currentActive.callId);
        if (updated) {
          // Multi-device guard for callee: if another device of callee picked up, stop ringing cleanly
          if (
            updated.calleeUid === me.id &&
            shouldDismissRingingOnDevice(
              {
                status: updated.status,
                calleeUid: updated.calleeUid,
                calleeDeviceId: updated.calleeDeviceId,
              },
              me.id,
              deviceId
            )
          ) {
            dismissedCallIdsRef.current.add(updated.callId);
            releaseAllMediaAndPeer();
            setActiveCall(null);
            setPeerInfo(null);
            setIsMinimized(false);
            return;
          }

          setActiveCall(updated);

          // Caller applies SDP answer once received
          if (
            updated.callerUid === me.id &&
            updated.status === 'connecting' &&
            updated.answerSdp &&
            appliedAnswerSdpRef.current !== updated.answerSdp &&
            pcRef.current
          ) {
            appliedAnswerSdpRef.current = updated.answerSdp;
            if (ringTimeoutTimerRef.current !== null) {
              window.clearTimeout(ringTimeoutTimerRef.current);
              ringTimeoutTimerRef.current = null;
            }
            try {
              const desc = JSON.parse(updated.answerSdp) as RTCSessionDescriptionInit;
              await pcRef.current.setRemoteDescription(new RTCSessionDescription(desc));
              remoteDescSetRef.current = true;
              await flushPendingIceCandidates(pcRef.current);
            } catch {
              // ignore duplicate SDP application
            }
          }

          // Handle terminal status
          if (isTerminalCallStatus(updated.status) && !handledTerminalIdsRef.current.has(updated.callId)) {
            handledTerminalIdsRef.current.add(updated.callId);
            const finalDuration =
              updated.connectedAtMs && updated.endedAtMs
                ? Math.max(0, Math.round((updated.endedAtMs - updated.connectedAtMs) / 1000))
                : localConnectedAtRef.current
                  ? Math.max(0, Math.round((Date.now() - localConnectedAtRef.current) / 1000))
                  : 0;
            releaseAllMediaAndPeer();
            await persistCallHistoryOnce(updated, finalDuration);

            // Brief outcome feedback for callee decline / busy / missed / failed; close immediately on manual end/cancel
            const shouldShowBriefOutcome =
              updated.status === 'declined' ||
              updated.status === 'busy' ||
              updated.status === 'missed' ||
              updated.status === 'failed';

            if (outcomeDismissTimerRef.current !== null) {
              window.clearTimeout(outcomeDismissTimerRef.current);
            }
            outcomeDismissTimerRef.current = window.setTimeout(
              () => {
                setActiveCall((cur) => (cur?.callId === updated.callId ? null : cur));
                setIsMinimized(false);
                setMediaError(null);
              },
              shouldShowBriefOutcome ? 1900 : 600
            );
          }
        }
      }

      // 2. Inspect incoming ringing calls
      const ringingIncoming = calls.filter(
        (c) =>
          c.calleeUid === me.id &&
          c.status === 'ringing' &&
          !c.calleeDeviceId &&
          !dismissedCallIdsRef.current.has(c.callId)
      );

      for (const incoming of ringingIncoming) {
        const cur = activeCallRef.current;

        // Simultaneous call collision in the same conversation?
        if (
          cur &&
          !isTerminalCallStatus(cur.status) &&
          cur.conversationId === incoming.conversationId &&
          cur.callId !== incoming.callId &&
          cur.status === 'ringing' &&
          cur.callerUid === me.id
        ) {
          const winnerId = resolveCallCollision(
            { id: cur.callId, callerUid: cur.callerUid, createdAtMs: cur.createdAtMs },
            { id: incoming.callId, callerUid: incoming.callerUid, createdAtMs: incoming.createdAtMs }
          );
          if (winnerId === incoming.callId) {
            // Yield gracefully to peer's call
            dismissedCallIdsRef.current.add(cur.callId);
            handledTerminalIdsRef.current.add(cur.callId);
            releaseAllMediaAndPeer();
            await settleCallStatus(cur.callId, 'cancelled');
            setActiveCall(incoming);
            setIsMinimized(false);
            onIncomingCallArrived?.();
            pauseAllVoicePlayback();
            startIncomingRingtone();
            void acknowledgeCallRinging(incoming.callId);
            resolvePeerInfo(incoming).then(setPeerInfo);
          }
          continue;
        }

        // Busy rejection if user already has another active call
        if (
          cur &&
          shouldAutoRejectBusy(cur.callId, cur.status as CallStatus, incoming.callId)
        ) {
          dismissedCallIdsRef.current.add(incoming.callId);
          await settleCallStatus(incoming.callId, 'busy');
          continue;
        }

        // Present new incoming call if idle (and not mid-start)
        if ((!cur || isTerminalCallStatus(cur.status)) && !startingNewCallRef.current) {
          if (outcomeDismissTimerRef.current !== null) {
            window.clearTimeout(outcomeDismissTimerRef.current);
            outcomeDismissTimerRef.current = null;
          }
          setMediaError(null);
          setIsMinimized(false);
          setActiveCall(incoming);
          onIncomingCallArrived?.();
          pauseAllVoicePlayback();
          startIncomingRingtone();
          void acknowledgeCallRinging(incoming.callId);
          const pInfo = await resolvePeerInfo(incoming);
          setPeerInfo(pInfo);

          if (
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted' &&
            document.visibilityState === 'hidden'
          ) {
            try {
              new Notification(
                incoming.mode === 'video' ? 'Cuộc gọi video đến' : 'Cuộc gọi thoại đến',
                {
                  body: me.hideNotificationPreviews ? 'Bạn có cuộc gọi mới' : pInfo.displayName,
                }
              );
            } catch {
              // ignore notification restriction
            }
          }
        }
      }
    });

    return () => unsub();
  }, [
    currentUser?.id,
    deviceId,
    flushPendingIceCandidates,
    onIncomingCallArrived,
    persistCallHistoryOnce,
    releaseAllMediaAndPeer,
    resolvePeerInfo,
    startIncomingRingtone,
  ]);

  // Connected duration timer
  useEffect(() => {
    if (!activeCall || activeCall.status !== 'connected') {
      if (!activeCall || activeCall.status === 'ringing' || activeCall.status === 'connecting') {
        setDurationSec(0);
      }
      return;
    }
    const startAt = activeCall.connectedAtMs || localConnectedAtRef.current || Date.now();
    const tick = () => {
      setDurationSec(Math.max(0, Math.floor((Date.now() - startAt) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [activeCall?.callId, activeCall?.status, activeCall?.connectedAtMs]);

  // Heartbeat & peer-loss detection during active calls
  useEffect(() => {
    const me = currentUserRef.current;
    if (!me || !activeCall || isTerminalCallStatus(activeCall.status)) return;
    if (activeCall.status !== 'connecting' && activeCall.status !== 'connected') return;

    const myRole: 'caller' | 'callee' = activeCall.callerUid === me.id ? 'caller' : 'callee';
    const interval = window.setInterval(() => {
      void touchCallHeartbeat(activeCall.callId, myRole);

      const cur = activeCallRef.current;
      if (!cur || cur.callId !== activeCall.callId) return;
      const peerHeartbeat = myRole === 'caller' ? cur.calleeHeartbeatAtMs : cur.callerHeartbeatAtMs;
      if (
        peerHeartbeat &&
        Date.now() - peerHeartbeat > CALL_RECONNECT_GRACE_MS + 10_000 &&
        pcRef.current &&
        (pcRef.current.iceConnectionState === 'disconnected' ||
          pcRef.current.iceConnectionState === 'failed')
      ) {
        void settleCallStatus(cur.callId, cur.status === 'connected' ? 'ended' : 'failed').then(
          (s) => s && persistCallHistoryOnce(s, durationSec)
        );
      }
    }, 5000);

    return () => window.clearInterval(interval);
  }, [activeCall?.callId, activeCall?.status, durationSec, persistCallHistoryOnce]);

  // Warn before closing/refreshing tab while in a call
  useEffect(() => {
    if (!activeCall || isTerminalCallStatus(activeCall.status)) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'Bạn đang trong cuộc gọi';
      return 'Bạn đang trong cuộc gọi';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [activeCall?.callId, activeCall?.status]);

  const startCall = useCallback(
    async (conversation: ConversationPreview, mode: CallMode) => {
      const me = currentUserRef.current;
      if (!me) return;
      if (conversation.type !== 'direct' || !conversation.otherUserId) return;
      if (conversation.blockedByMe || conversation.blockedMe) return;
      if (activeCallRef.current && !isTerminalCallStatus(activeCallRef.current.status)) {
        return;
      }

      startingNewCallRef.current = true;
      if (outcomeDismissTimerRef.current !== null) {
        window.clearTimeout(outcomeDismissTimerRef.current);
        outcomeDismissTimerRef.current = null;
      }
      setMediaError(null);
      setAutoplayBlocked(false);
      setIsMinimized(false);
      onIncomingCallArrived?.();
      pauseAllVoicePlayback();

      const peer: CallPeerInfo = {
        uid: conversation.otherUserId,
        displayName: conversation.title,
        username: conversation.username || 'user',
        avatarUrl: conversation.avatarUrl,
      };
      setPeerInfo(peer);

      const callId = generateCallId();
      let stream: MediaStream;
      let videoEnabled = false;
      try {
        const res = await acquireUserMediaForCall(mode === 'video');
        stream = res.stream;
        videoEnabled = res.videoEnabled;
      } catch (err: any) {
        startingNewCallRef.current = false;
        setMediaError({
          message: err?.message || 'Không thể truy cập micro hoặc camera.',
          canContinueAudioOnly: Boolean(err?.cameraUnavailable && mode === 'video'),
        });
        setActiveCall({
          callId,
          conversationId: conversation.id,
          callerUid: me.id,
          calleeUid: conversation.otherUserId,
          participantUids: [me.id, conversation.otherUserId],
          callerDeviceId: deviceId,
          calleeDeviceId: null,
          mode,
          answerMode: null,
          status: 'failed',
          calleeRinging: false,
          callerVideoEnabled: false,
          calleeVideoEnabled: false,
          offerSdp: null,
          answerSdp: null,
          callerHeartbeatAtMs: Date.now(),
          calleeHeartbeatAtMs: null,
          connectedAtMs: null,
          endedAtMs: Date.now(),
          historyMessageId: null,
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
        });
        return;
      }

      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsMicMuted(false);
      setIsCameraOn(videoEnabled);
      void refreshMediaDevices();

      try {
        const pc = await setupPeerConnection(callId, [me.id, conversation.otherUserId]);
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }

        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: mode === 'video',
        });
        await pc.setLocalDescription(offer);
        const offerSdpStr = JSON.stringify(offer);
        appliedOfferSdpRef.current = offerSdpStr;

        const now = Date.now();
        const optimisticCall: CallSessionDoc = {
          callId,
          conversationId: conversation.id,
          callerUid: me.id,
          calleeUid: conversation.otherUserId,
          participantUids: [me.id, conversation.otherUserId],
          callerDeviceId: deviceId,
          calleeDeviceId: null,
          mode,
          answerMode: null,
          status: 'ringing',
          calleeRinging: false,
          callerVideoEnabled: videoEnabled,
          calleeVideoEnabled: false,
          offerSdp: offerSdpStr,
          answerSdp: null,
          callerHeartbeatAtMs: now,
          calleeHeartbeatAtMs: null,
          connectedAtMs: null,
          endedAtMs: null,
          historyMessageId: null,
          createdAtMs: now,
          updatedAtMs: now,
        };
        setActiveCall(optimisticCall);

        await createCallInvite({
          callId,
          conversationId: conversation.id,
          callerUid: me.id,
          calleeUid: conversation.otherUserId,
          callerDeviceId: deviceId,
          mode,
          offerSdp: offerSdpStr,
        });
        await flushPendingOutgoingIceCandidates(callId);

        // 30-second unanswered call timeout
        ringTimeoutTimerRef.current = window.setTimeout(async () => {
          ringTimeoutTimerRef.current = null;
          const cur = activeCallRef.current;
          if (cur && cur.callId === callId && cur.status === 'ringing') {
            const settled = await settleCallStatus(callId, 'missed');
            if (settled) await persistCallHistoryOnce(settled, 0);
          }
        }, CALL_RING_TIMEOUT_MS);
      } catch (err) {
        releaseAllMediaAndPeer();
        setMediaError({
          message:
            err instanceof Error && err.message
              ? err.message
              : 'Không thể bắt đầu cuộc gọi. Vui lòng thử lại.',
          canContinueAudioOnly: false,
        });
        setActiveCall(null);
      } finally {
        startingNewCallRef.current = false;
      }
    },
    [
      acquireUserMediaForCall,
      deviceId,
      flushPendingOutgoingIceCandidates,
      onIncomingCallArrived,
      persistCallHistoryOnce,
      refreshMediaDevices,
      releaseAllMediaAndPeer,
      setupPeerConnection,
    ]
  );

  const acceptCall = useCallback(
    async (answerMode: CallAnswerMode) => {
      const me = currentUserRef.current;
      const call = activeCallRef.current;
      if (!me || !call || call.status !== 'ringing') return;

      stopRingtone();
      setMediaError(null);
      onIncomingCallArrived?.();
      pauseAllVoicePlayback();

      let stream: MediaStream;
      let videoEnabled = false;
      try {
        const res = await acquireUserMediaForCall(answerMode === 'video');
        stream = res.stream;
        videoEnabled = res.videoEnabled;
      } catch (err: any) {
        setMediaError({
          message: err?.message || 'Không thể truy cập micro hoặc camera.',
          canContinueAudioOnly: Boolean(err?.cameraUnavailable && answerMode === 'video'),
        });
        return;
      }

      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsMicMuted(false);
      setIsCameraOn(videoEnabled);
      void refreshMediaDevices();

      try {
        const pc = await setupPeerConnection(call.callId, call.participantUids);
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }

        if (call.offerSdp) {
          const offerDesc = JSON.parse(call.offerSdp) as RTCSessionDescriptionInit;
          await pc.setRemoteDescription(new RTCSessionDescription(offerDesc));
          remoteDescSetRef.current = true;
          await flushPendingIceCandidates(pc);
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const answerSdpStr = JSON.stringify(answer);
        appliedAnswerSdpRef.current = answerSdpStr;

        const claimed = await acceptCallSession({
          callId: call.callId,
          calleeDeviceId: deviceId,
          answerMode,
          answerSdp: answerSdpStr,
        });

        if (!claimed) {
          // Another device accepted or caller cancelled right as we tapped
          releaseAllMediaAndPeer();
          setActiveCall(null);
        } else {
          await flushPendingOutgoingIceCandidates(call.callId);
        }
      } catch (err) {
        releaseAllMediaAndPeer();
        setMediaError({
          message:
            err instanceof Error && err.message ? err.message : 'Không thể nhận cuộc gọi.',
          canContinueAudioOnly: false,
        });
      }
    },
    [
      acquireUserMediaForCall,
      deviceId,
      flushPendingIceCandidates,
      flushPendingOutgoingIceCandidates,
      onIncomingCallArrived,
      refreshMediaDevices,
      releaseAllMediaAndPeer,
      setupPeerConnection,
      stopRingtone,
    ]
  );

  const retryAudioOnlyAfterMediaError = useCallback(async () => {
    const call = activeCallRef.current;
    if (!call) return;
    setMediaError(null);

    if (call.calleeUid === currentUserRef.current?.id && call.status === 'ringing') {
      await acceptCall('audio');
      return;
    }

    const conv = conversationsRef.current.find((c) => c.id === call.conversationId);
    if (conv) {
      setActiveCall(null);
      await startCall(conv, 'voice');
    }
  }, [acceptCall, startCall]);

  const declineCall = useCallback(async () => {
    const call = activeCallRef.current;
    if (!call) return;
    stopRingtone();
    dismissedCallIdsRef.current.add(call.callId);
    const settled = await settleCallStatus(call.callId, 'declined');
    releaseAllMediaAndPeer();
    if (settled) await persistCallHistoryOnce(settled, 0);
    setActiveCall(null);
    setIsMinimized(false);
    setMediaError(null);
  }, [persistCallHistoryOnce, releaseAllMediaAndPeer, stopRingtone]);

  const cancelOrEndCall = useCallback(async () => {
    const me = currentUserRef.current;
    const call = activeCallRef.current;
    if (!call || !me) {
      releaseAllMediaAndPeer();
      setActiveCall(null);
      setMediaError(null);
      return;
    }

    const finalDuration =
      call.connectedAtMs || localConnectedAtRef.current
        ? Math.max(
            0,
            Math.round(
              (Date.now() - (call.connectedAtMs || localConnectedAtRef.current || Date.now())) / 1000
            )
          )
        : durationSec;

    dismissedCallIdsRef.current.add(call.callId);
    handledTerminalIdsRef.current.add(call.callId);
    releaseAllMediaAndPeer();
    setActiveCall(null);
    setIsMinimized(false);
    setMediaError(null);

    if (!isTerminalCallStatus(call.status)) {
      const targetStatus: 'cancelled' | 'ended' =
        call.status === 'ringing' && call.callerUid === me.id ? 'cancelled' : 'ended';
      const settled = await settleCallStatus(call.callId, targetStatus);
      if (settled) {
        await persistCallHistoryOnce(settled, finalDuration);
      }
    }
  }, [durationSec, persistCallHistoryOnce, releaseAllMediaAndPeer]);

  const toggleMuteMic = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    setIsMicMuted((prev) => {
      const next = !prev;
      for (const track of stream.getAudioTracks()) {
        track.enabled = !next;
      }
      return next;
    });
  }, []);

  const toggleCamera = useCallback(async () => {
    const call = activeCallRef.current;
    const me = currentUserRef.current;
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!call || !me || !stream) return;

    const myRole: 'caller' | 'callee' = call.callerUid === me.id ? 'caller' : 'callee';

    if (isCameraOn) {
      // Stop capture & release hardware camera completely while audio continues
      for (const track of stream.getVideoTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
        stream.removeTrack(track);
      }
      if (pc) {
        for (const sender of pc.getSenders()) {
          if (sender.track === null || sender.track?.kind === 'video') {
            await sender.replaceTrack(null).catch(() => {});
          }
        }
      }
      setLocalStream(new MediaStream(stream.getTracks()));
      setIsCameraOn(false);
      await updateCallVideoEnabled(call.callId, myRole, false);
      return;
    }

    // Re-acquire camera track cleanly
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingModeRef.current },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      const newTrack = camStream.getVideoTracks()[0];
      if (!newTrack) return;

      stream.addTrack(newTrack);
      if (pc) {
        const videoSender = pc.getSenders().find((s) => !s.track || s.track.kind === 'video');
        if (videoSender) {
          await videoSender.replaceTrack(newTrack);
        } else {
          pc.addTrack(newTrack, stream);
          if (myRole === 'caller') {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await updateCallSdp(call.callId, { offerSdp: JSON.stringify(offer) });
          }
        }
      }
      setLocalStream(new MediaStream(stream.getTracks()));
      setIsCameraOn(true);
      setMediaError(null);
      await updateCallVideoEnabled(call.callId, myRole, true);
    } catch (err) {
      const mapped = mapMediaDeviceError(err, 'camera');
      setMediaError({
        message: mapped.message,
        canContinueAudioOnly: false,
      });
    }
  }, [isCameraOn]);

  const switchCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!stream || !isCameraOn) return;

    const nextFacing = facingModeRef.current === 'user' ? 'environment' : 'user';
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: nextFacing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      const newTrack = camStream.getVideoTracks()[0];
      if (!newTrack) return;

      for (const oldTrack of stream.getVideoTracks()) {
        try {
          oldTrack.stop();
        } catch {
          // ignore
        }
        stream.removeTrack(oldTrack);
      }
      stream.addTrack(newTrack);

      if (pc) {
        const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video' || !s.track);
        if (videoSender) {
          await videoSender.replaceTrack(newTrack);
        }
      }

      setFacingMode(nextFacing);
      setLocalStream(new MediaStream(stream.getTracks()));
    } catch (err) {
      const mapped = mapMediaDeviceError(err, 'camera');
      setMediaError({
        message: mapped.message,
        canContinueAudioOnly: false,
      });
    }
  }, [isCameraOn]);

  const cleanupForLogout = useCallback(async () => {
    await cancelOrEndCall();
    peerCacheRef.current.clear();
  }, [cancelOrEndCall]);

  const isCaller = Boolean(
    activeCall && currentUser && activeCall.callerUid === currentUser.id
  );
  const isMicCapturedByCall = Boolean(
    activeCall &&
      (activeCall.status === 'connecting' ||
        activeCall.status === 'connected' ||
        (activeCall.status === 'ringing' && isCaller))
  );

  return {
    activeCall,
    peerInfo,
    isCaller,
    isMinimized,
    localStream,
    remoteStream,
    isMicMuted,
    isCameraOn,
    facingMode,
    canSwitchCamera,
    isReconnecting,
    durationSec,
    mediaError,
    autoplayBlocked,
    supportsSinkId,
    audioOutputs,
    selectedSinkId,
    isMicCapturedByCall,
    startCall,
    acceptCall,
    declineCall,
    cancelOrEndCall,
    toggleMuteMic,
    toggleCamera,
    switchCamera,
    selectAudioOutput: setSelectedSinkId,
    setMinimized: setIsMinimized,
    clearAutoplayBlocked: () => setAutoplayBlocked(false),
    retryAudioOnlyAfterMediaError,
    dismissMediaError: () => setMediaError(null),
    cleanupForLogout,
  };
}
