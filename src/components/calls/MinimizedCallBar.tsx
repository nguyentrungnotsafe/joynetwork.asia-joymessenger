import React from 'react';
import { Mic, MicOff, Phone, PhoneOff, Video } from 'lucide-react';
import { vi } from '../../i18n/vi';
import { formatCallStatusLabel, isTerminalCallStatus } from '../../lib/callState';
import type { CallSessionDoc } from '../../lib/firestoreCalls';
import type { CallPeerInfo } from '../../hooks/useWebRTCCall';

interface MinimizedCallBarProps {
  activeCall: CallSessionDoc;
  peerInfo: CallPeerInfo | null;
  isCaller: boolean;
  isReconnecting: boolean;
  durationSec: number;
  isMicMuted: boolean;
  onExpand: () => void;
  onToggleMute: () => void;
  onEndCall: () => void;
}

export const MinimizedCallBar: React.FC<MinimizedCallBarProps> = ({
  activeCall,
  peerInfo,
  isCaller,
  isReconnecting,
  durationSec,
  isMicMuted,
  onExpand,
  onToggleMute,
  onEndCall,
}) => {
  if (isTerminalCallStatus(activeCall.status)) return null;

  const statusText = formatCallStatusLabel({
    status: activeCall.status,
    calleeRinging: activeCall.calleeRinging,
    isCaller,
    isReconnecting,
    durationSec,
  });

  return (
    <div
      role="region"
      aria-label={vi.calls.returnToCall}
      data-testid="minimized-call-bar"
      className="shrink-0 z-40 px-3 sm:px-4 py-2 bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] border-b border-white/10 dark:border-black/10 flex items-center justify-between gap-2"
    >
      <button
        type="button"
        onClick={onExpand}
        aria-label={`${vi.calls.returnToCall}: ${peerInfo?.displayName || 'Cuộc gọi'}`}
        className="flex-1 min-w-0 min-h-[40px] flex items-center gap-2.5 text-left rounded-lg px-1.5 hover:bg-white/10 dark:hover:bg-black/10 transition"
      >
        <div className="w-8 h-8 rounded-full bg-white/15 dark:bg-black/10 flex items-center justify-center shrink-0">
          {activeCall.mode === 'video' ? (
            <Video className="w-4 h-4" />
          ) : (
            <Phone className="w-4 h-4" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold truncate">
            {peerInfo?.displayName || 'Người dùng Joy'}
          </p>
          <p className="text-xs opacity-80 font-mono tabular-nums truncate">
            {statusText} · {vi.calls.returnToCall}
          </p>
        </div>
      </button>

      <div className="flex items-center gap-1.5 shrink-0">
        {activeCall.status !== 'ringing' && (
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMicMuted ? vi.calls.unmuteMic : vi.calls.muteMic}
            className="min-h-[40px] min-w-[40px] rounded-full bg-white/15 dark:bg-black/10 flex items-center justify-center hover:opacity-85"
          >
            {isMicMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        )}
        <button
          type="button"
          onClick={onEndCall}
          aria-label={vi.calls.endCall}
          className="min-h-[40px] px-3 rounded-full bg-white text-[#111111] dark:bg-[#111111] dark:text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90"
        >
          <PhoneOff className="w-3.5 h-3.5" />
          <span>{vi.calls.endCall}</span>
        </button>
      </div>
    </div>
  );
};
