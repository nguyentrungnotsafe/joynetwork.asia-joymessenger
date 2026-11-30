import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react';
import { vi } from '../../i18n/vi';
import { formatCallStatusLabel, isTerminalCallStatus } from '../../lib/callState';
import type { WebRTCCallController } from '../../hooks/useWebRTCCall';
import { Avatar } from '../Avatar';

interface CallOverlayProps {
  call: WebRTCCallController;
}

export const CallOverlay: React.FC<CallOverlayProps> = ({ call }) => {
  const {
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
    supportsSinkId,
    audioOutputs,
    selectedSinkId,
    acceptCall,
    declineCall,
    cancelOrEndCall,
    toggleMuteMic,
    toggleCamera,
    switchCamera,
    selectAudioOutput,
    setMinimized,
    retryAudioOnlyAfterMediaError,
    dismissMediaError,
  } = call;

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [showSinkPicker, setShowSinkPicker] = useState(false);
  const [localAspect, setLocalAspect] = useState<number>(3 / 4);

  const callId = activeCall?.callId ?? '';

  useEffect(() => {
    setAutoplayBlocked(false);
    setShowSinkPicker(false);
  }, [callId]);

  // Persistent remote audio binding (stays active even when minimized!)
  useEffect(() => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl) return;
    if (audioEl.srcObject !== remoteStream) {
      audioEl.srcObject = remoteStream;
    }
    if (remoteStream && remoteStream.getAudioTracks().length > 0) {
      audioEl.play().catch((err: any) => {
        if (err?.name === 'NotAllowedError') {
          setAutoplayBlocked(true);
        }
      });
    }
  }, [remoteStream]);

  // Apply selected speaker / output sink where supported
  useEffect(() => {
    const audioEl = remoteAudioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!audioEl || !supportsSinkId || !selectedSinkId || typeof audioEl.setSinkId !== 'function') {
      return;
    }
    audioEl.setSinkId(selectedSinkId).catch(() => {});
  }, [selectedSinkId, supportsSinkId]);

  const peerVideoEnabled = activeCall
    ? isCaller
      ? activeCall.calleeVideoEnabled
      : activeCall.callerVideoEnabled
    : false;

  const hasRemoteVideoTrack = Boolean(
    remoteStream && remoteStream.getVideoTracks().some((t) => t.readyState === 'live')
  );
  const isVideoCall = activeCall?.mode === 'video';
  const isActiveVideoStage =
    Boolean(activeCall) &&
    isVideoCall &&
    (activeCall?.status === 'connecting' || activeCall?.status === 'connected');
  const showRemoteVideoSurface = isActiveVideoStage && peerVideoEnabled && hasRemoteVideoTrack;

  useEffect(() => {
    const vidEl = remoteVideoRef.current;
    if (!vidEl) return;
    if (vidEl.srcObject !== remoteStream) {
      vidEl.srcObject = remoteStream;
    }
    if (remoteStream && showRemoteVideoSurface) {
      vidEl.play().catch(() => {});
    }
  }, [remoteStream, showRemoteVideoSurface, isMinimized]);

  useEffect(() => {
    const vidEl = localVideoRef.current;
    if (!vidEl) return;
    if (vidEl.srcObject !== localStream) {
      vidEl.srcObject = localStream;
    }
    if (localStream && isCameraOn) {
      vidEl.play().catch(() => {});
    }
  }, [localStream, isCameraOn, isMinimized]);

  const handleTapToHear = async () => {
    setAutoplayBlocked(false);
    try {
      await remoteAudioRef.current?.play();
    } catch {
      // ignore
    }
    try {
      await remoteVideoRef.current?.play();
    } catch {
      // ignore
    }
  };

  if (!activeCall) return null;

  const isTerminal = isTerminalCallStatus(activeCall.status);
  const isIncomingRinging = !isCaller && activeCall.status === 'ringing';
  const callTitle = isVideoCall ? vi.calls.videoCallTitle : vi.calls.voiceCallTitle;
  const statusLabel = formatCallStatusLabel({
    status: activeCall.status,
    calleeRinging: activeCall.calleeRinging,
    isCaller,
    isReconnecting,
    durationSec,
  });

  const useDarkVideoCanvas = isActiveVideoStage;

  return (
    <>
      {/* Persistent audio element so minimizing never cuts audio */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {!isMinimized && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={callTitle}
          data-testid="call-overlay"
          className={`fixed inset-0 z-50 flex flex-col justify-between overflow-hidden ${
            useDarkVideoCanvas
              ? 'bg-[#0A0A0A] text-white'
              : 'bg-[#FFFFFF] dark:bg-[#0A0A0A] text-[#111111] dark:text-[#F5F5F5]'
          }`}
        >
          {/* Remote Video Main Canvas (for active video calls) */}
          {isActiveVideoStage && (
            <div className="absolute inset-0 bg-[#0A0A0A] flex items-center justify-center">
              {showRemoteVideoSurface ? (
                <video
                  ref={remoteVideoRef}
                  autoPlay
                  playsInline
                  muted
                  data-testid="remote-video"
                  className="w-full h-full object-contain bg-[#0A0A0A]"
                />
              ) : (
                <div className="flex flex-col items-center justify-center px-6 text-center">
                  <Avatar
                    name={peerInfo?.displayName || 'Người dùng Joy'}
                    src={peerInfo?.avatarUrl ?? null}
                    size="xl"
                  />
                  <p className="mt-4 text-sm font-medium text-white/80">
                    {activeCall.status === 'connecting'
                      ? vi.calls.connecting
                      : vi.calls.peerCameraOff}
                  </p>
                </div>
              )}

              {/* Subtle top & bottom gradient scrims for guaranteed contrast */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/80 via-black/40 to-transparent"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/85 via-black/45 to-transparent"
              />
            </div>
          )}

          {/* Top Bar (Identity, Status, Minimize) */}
          <header className="relative z-10 shrink-0 px-4 pt-[calc(env(safe-area-inset-top,0px)+1rem)] pb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p
                className={`text-xs font-medium ${
                  useDarkVideoCanvas ? 'text-white/75' : 'text-[#595959] dark:text-[#B8B8B8]'
                }`}
              >
                {callTitle}
              </p>
              <h2 className="mt-0.5 text-lg font-bold tracking-tight truncate">
                {peerInfo?.displayName || 'Người dùng Joy'}
              </h2>
              <p
                className={`mt-0.5 text-sm font-mono tabular-nums ${
                  useDarkVideoCanvas ? 'text-white/85' : 'text-[#595959] dark:text-[#B8B8B8]'
                }`}
              >
                {statusLabel}
              </p>
            </div>

            {!isTerminal && !isIncomingRinging && (
              <button
                type="button"
                onClick={() => setMinimized(true)}
                aria-label={vi.calls.minimizeCall}
                className={`min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center shrink-0 transition ${
                  useDarkVideoCanvas
                    ? 'bg-white/15 text-white hover:bg-white/25'
                    : 'bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15'
                }`}
              >
                <ChevronDown className="w-5 h-5" />
              </button>
            )}
          </header>

          {/* Local Corner Self-Preview (Clear of Header Name & Bottom Controls, Mirrored Only for Front Selfie) */}
          {isActiveVideoStage && isCameraOn && localStream && (
            <div
              className="absolute z-20 top-24 right-4 rounded-2xl overflow-hidden border border-white/25 bg-[#161616] shadow-2xl"
              style={{
                width: 'min(28vw, 136px)',
                aspectRatio: `${localAspect}`,
                maxHeight: '220px',
              }}
            >
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                data-testid="local-video-preview"
                onLoadedMetadata={(e) => {
                  const vw = e.currentTarget.videoWidth;
                  const vh = e.currentTarget.videoHeight;
                  if (vw > 0 && vh > 0) {
                    setLocalAspect(vw / vh);
                  }
                }}
                className={`w-full h-full object-contain bg-black ${
                  facingMode === 'user' ? '-scale-x-100' : ''
                }`}
              />
            </div>
          )}

          {/* Center Avatar Stage (Voice calls & Ringing calls) */}
          {!isActiveVideoStage && (
            <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 text-center">
              <Avatar
                name={peerInfo?.displayName || 'Người dùng Joy'}
                src={peerInfo?.avatarUrl ?? null}
                size="xl"
              />
              <h3 className="mt-5 text-2xl font-bold tracking-tight">
                {peerInfo?.displayName || 'Người dùng Joy'}
              </h3>
              {peerInfo?.username && (
                <p className="mt-1 text-sm text-[#595959] dark:text-[#B8B8B8]">
                  @{peerInfo.username}
                </p>
              )}
              <p className="mt-3 text-base font-medium font-mono tabular-nums text-[#595959] dark:text-[#B8B8B8]">
                {statusLabel}
              </p>
            </div>
          )}

          {/* Non-blocking Banners (Autoplay blocked or Camera error with Audio-Only fallback) */}
          <div className="relative z-20 px-4 space-y-2">
            {autoplayBlocked && (
              <div className="mx-auto max-w-sm rounded-2xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] px-4 py-2.5 flex items-center justify-between gap-3 border border-white/15">
                <span className="text-xs font-medium">Trình duyệt tạm chặn tự động phát âm thanh.</span>
                <button
                  type="button"
                  onClick={handleTapToHear}
                  className="min-h-[38px] px-3 rounded-xl bg-white text-[#111111] dark:bg-[#111111] dark:text-white text-xs font-semibold shrink-0"
                >
                  {vi.calls.tapToHear}
                </button>
              </div>
            )}

            {mediaError && (
              <div className="mx-auto max-w-md rounded-2xl bg-[#1A1A1A] text-white px-4 py-3 border border-white/15 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs leading-relaxed">{mediaError.message}</p>
                  <button
                    type="button"
                    onClick={dismissMediaError}
                    aria-label="Đóng thông báo"
                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-full hover:bg-white/10 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {mediaError.canContinueAudioOnly && (
                  <button
                    type="button"
                    onClick={retryAudioOnlyAfterMediaError}
                    className="w-full min-h-[42px] rounded-xl bg-white text-[#111111] text-xs font-semibold flex items-center justify-center gap-2 hover:opacity-90"
                  >
                    <Phone className="w-4 h-4" />
                    <span>{vi.calls.continueAudioOnly}</span>
                  </button>
                )}
              </div>
            )}

            {/* Audio Output Picker Popover (only on browsers supporting setSinkId) */}
            {showSinkPicker && supportsSinkId && audioOutputs.length > 0 && (
              <div className="mx-auto max-w-sm rounded-2xl bg-[#FFFFFF] dark:bg-[#1A1A1A] text-[#111111] dark:text-[#F5F5F5] border border-black/10 dark:border-white/15 shadow-2xl p-2 space-y-1">
                <p className="px-2.5 py-1 text-xs font-semibold text-[#595959] dark:text-[#B8B8B8]">
                  {vi.calls.audioOutput}
                </p>
                {audioOutputs.map((dev, idx) => {
                  const selected = selectedSinkId
                    ? dev.deviceId === selectedSinkId
                    : idx === 0;
                  return (
                    <button
                      key={dev.deviceId || idx}
                      type="button"
                      onClick={() => {
                        selectAudioOutput(dev.deviceId);
                        setShowSinkPicker(false);
                      }}
                      className={`w-full min-h-[40px] px-3 rounded-xl text-left text-xs font-medium flex items-center justify-between ${
                        selected
                          ? 'bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A]'
                          : 'hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                    >
                      <span className="truncate">
                        {dev.label || `Thiết bị phát ${idx + 1}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Bottom One-Handed Thumb-Zone Controls */}
          <footer className="relative z-20 shrink-0 px-4 pt-4 pb-[calc(env(safe-area-inset-bottom,0px)+1.75rem)]">
            {isTerminal ? (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={cancelOrEndCall}
                  className={`min-h-[48px] px-6 rounded-full text-sm font-semibold ${
                    useDarkVideoCanvas
                      ? 'bg-white text-[#111111]'
                      : 'bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A]'
                  }`}
                >
                  Đóng
                </button>
              </div>
            ) : isIncomingRinging ? (
              <div className="mx-auto max-w-md space-y-3">
                {isVideoCall ? (
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={declineCall}
                      className="min-h-[52px] px-4 rounded-2xl border border-black/20 dark:border-white/25 bg-transparent text-[#111111] dark:text-[#F5F5F5] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition"
                    >
                      <PhoneOff className="w-4 h-4 shrink-0" />
                      <span>{vi.calls.declineCall}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => acceptCall('video')}
                      className="min-h-[52px] px-4 rounded-2xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 active:scale-[0.98] transition"
                    >
                      <Video className="w-4 h-4 shrink-0" />
                      <span>{vi.calls.acceptWithVideo}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => acceptCall('audio')}
                      className="col-span-2 min-h-[48px] px-4 rounded-2xl border border-black/15 dark:border-white/20 bg-[#F4F4F4] dark:bg-[#191919] text-[#111111] dark:text-[#F5F5F5] text-sm font-medium inline-flex items-center justify-center gap-2 hover:opacity-90 active:scale-[0.98] transition"
                    >
                      <Phone className="w-4 h-4 shrink-0" />
                      <span>{vi.calls.answerAudioOnly}</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={declineCall}
                      className="min-h-[54px] px-4 rounded-2xl border border-black/20 dark:border-white/25 bg-transparent text-[#111111] dark:text-[#F5F5F5] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition"
                    >
                      <PhoneOff className="w-4 h-4 shrink-0" />
                      <span>{vi.calls.declineCall}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => acceptCall('audio')}
                      className="min-h-[54px] px-4 rounded-2xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 active:scale-[0.98] transition"
                    >
                      <Phone className="w-4 h-4 shrink-0" />
                      <span>{vi.calls.acceptCall}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* Active / Outgoing Call Controls */
              <div className="mx-auto max-w-md flex flex-wrap items-center justify-center gap-3">
                {/* Mic Mute */}
                <button
                  type="button"
                  onClick={toggleMuteMic}
                  aria-label={isMicMuted ? vi.calls.unmuteMic : vi.calls.muteMic}
                  aria-pressed={isMicMuted}
                  className={`min-h-[52px] min-w-[52px] px-3.5 rounded-full flex items-center justify-center gap-1.5 text-xs font-medium transition ${
                    isMicMuted
                      ? useDarkVideoCanvas
                        ? 'bg-white text-[#111111]'
                        : 'bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A]'
                      : useDarkVideoCanvas
                        ? 'bg-white/15 text-white hover:bg-white/25'
                        : 'bg-[#EFEFEF] dark:bg-[#1E1E1E] hover:opacity-90'
                  }`}
                >
                  {isMicMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                </button>

                {/* Camera Toggle (only for video calls after answer or caller invite) */}
                {isVideoCall && (
                  <button
                    type="button"
                    onClick={toggleCamera}
                    aria-label={isCameraOn ? vi.calls.turnOffCamera : vi.calls.turnOnCamera}
                    aria-pressed={!isCameraOn}
                    className={`min-h-[52px] min-w-[52px] px-3.5 rounded-full flex items-center justify-center gap-1.5 text-xs font-medium transition ${
                      !isCameraOn
                        ? 'bg-white text-[#111111]'
                        : useDarkVideoCanvas
                          ? 'bg-white/15 text-white hover:bg-white/25'
                          : 'bg-[#EFEFEF] dark:bg-[#1E1E1E] hover:opacity-90'
                    }`}
                  >
                    {isCameraOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
                  </button>
                )}

                {/* Switch Front/Rear Camera where supported */}
                {isVideoCall && isCameraOn && canSwitchCamera && (
                  <button
                    type="button"
                    onClick={switchCamera}
                    aria-label={vi.calls.switchCamera}
                    className={`min-h-[52px] min-w-[52px] rounded-full flex items-center justify-center transition ${
                      useDarkVideoCanvas
                        ? 'bg-white/15 text-white hover:bg-white/25'
                        : 'bg-[#EFEFEF] dark:bg-[#1E1E1E] hover:opacity-90'
                    }`}
                  >
                    <RefreshCw className="w-5 h-5" />
                  </button>
                )}

                {/* Audio Output Picker ONLY if browser supports setSinkId */}
                {supportsSinkId && audioOutputs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSinkPicker((v) => !v)}
                    aria-label={vi.calls.audioOutput}
                    aria-expanded={showSinkPicker}
                    className={`min-h-[52px] min-w-[52px] rounded-full flex items-center justify-center transition ${
                      useDarkVideoCanvas
                        ? 'bg-white/15 text-white hover:bg-white/25'
                        : 'bg-[#EFEFEF] dark:bg-[#1E1E1E] hover:opacity-90'
                    }`}
                  >
                    <Volume2 className="w-5 h-5" />
                  </button>
                )}

                {/* End / Cancel Call */}
                <button
                  type="button"
                  onClick={cancelOrEndCall}
                  className={`min-h-[52px] px-5 rounded-full border-2 font-semibold text-sm inline-flex items-center justify-center gap-2 transition active:scale-95 ${
                    useDarkVideoCanvas
                      ? 'bg-[#1F1F1F] border-white/80 text-white hover:bg-white hover:text-[#111111]'
                      : 'bg-[#111111] border-[#111111] text-white dark:bg-[#F5F5F5] dark:border-[#F5F5F5] dark:text-[#0A0A0A]'
                  }`}
                >
                  <PhoneOff className="w-4 h-4 shrink-0" />
                  <span>
                    {isCaller && activeCall.status === 'ringing'
                      ? vi.calls.cancelCall
                      : vi.calls.endCall}
                  </span>
                </button>
              </div>
            )}
          </footer>
        </div>
      )}
    </>
  );
};
