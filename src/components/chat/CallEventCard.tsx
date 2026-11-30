import React from 'react';
import { Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Video } from 'lucide-react';
import { vi } from '../../i18n/vi';
import { formatCallHistoryText } from '../../lib/callState';
import { formatMessageClock } from '../../shared/validation';
import type { CallMode, ChatMessage } from '../../types/chat';

interface CallEventCardProps {
  msg: ChatMessage;
  currentUserId: string;
  canCallback: boolean;
  onCallback: (mode: CallMode) => void;
}

export const CallEventCard: React.FC<CallEventCardProps> = ({
  msg,
  currentUserId,
  canCallback,
  onCallback,
}) => {
  const info = msg.callInfo;
  if (!info) return null;

  const isCaller = info.callerUid === currentUserId;
  const { title, subtitle, showCallback } = formatCallHistoryText({
    mode: info.mode,
    outcome: info.outcome,
    durationSec: info.durationSec,
    isCaller,
  });

  const isMissed = info.outcome === 'missed' && !isCaller;

  return (
    <div
      id={`msg-${msg.id}`}
      className="my-3 flex justify-center"
      data-testid={`call-event-${msg.id}`}
    >
      <div className="w-full max-w-xs rounded-2xl border border-black/10 dark:border-white/12 bg-[#F7F7F7] dark:bg-[#171717] px-3.5 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
              isMissed
                ? 'bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A]'
                : 'bg-[#E5E5E5] text-[#111111] dark:bg-[#262626] dark:text-[#F5F5F5]'
            }`}
          >
            {info.mode === 'video' ? (
              <Video className="w-4 h-4" />
            ) : isMissed ? (
              <PhoneMissed className="w-4 h-4" />
            ) : isCaller ? (
              <PhoneOutgoing className="w-4 h-4" />
            ) : (
              <PhoneIncoming className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold text-[#111111] dark:text-[#F5F5F5] truncate">
              {title}
            </p>
            <p className="text-xs text-[#595959] dark:text-[#B8B8B8] truncate tabular-nums">
              {subtitle} · {formatMessageClock(msg.createdAt)}
            </p>
          </div>
        </div>

        {showCallback && canCallback && (
          <button
            type="button"
            onClick={() => onCallback(info.mode)}
            className="min-h-[38px] px-3 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 hover:opacity-90 active:scale-95 transition"
          >
            {info.mode === 'video' ? (
              <Video className="w-3.5 h-3.5" />
            ) : (
              <Phone className="w-3.5 h-3.5" />
            )}
            <span>{vi.calls.callback}</span>
          </button>
        )}
      </div>
    </div>
  );
};
