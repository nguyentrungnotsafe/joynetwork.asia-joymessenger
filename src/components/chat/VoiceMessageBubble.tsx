import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { vi } from '../../i18n/vi';
import { fetchAuthenticatedBlobUrl } from '../../lib/api';
import { audioPlaybackBus } from '../../lib/audioPlaybackBus';
import { formatDurationSeconds } from '../../shared/validation';
import type { AttachmentInfo } from '../../types/chat';

interface VoiceMessageBubbleProps {
  messageId: string;
  attachment: AttachmentInfo;
  isOutgoing: boolean;
  isSending?: boolean;
  isFailed?: boolean;
  localError?: string;
  onRetrySend?: () => void;
}

const SPEED_STEPS = [1, 1.5, 2] as const;

export const VoiceMessageBubble: React.FC<VoiceMessageBubbleProps> = ({
  messageId,
  attachment,
  isOutgoing,
  isSending = false,
  isFailed = false,
  localError,
  onRetrySend,
}) => {
  const busId = useId();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasEnded, setHasEnded] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(() =>
    attachment.durationMs && attachment.durationMs > 0
      ? Math.max(1, Math.round(attachment.durationMs / 1000))
      : 0
  );
  const [speedIdx, setSpeedIdx] = useState(0);
  const playbackRate = SPEED_STEPS[speedIdx];

  const bars = useMemo(() => {
    if (Array.isArray(attachment.waveform) && attachment.waveform.length >= 8) {
      return attachment.waveform.slice(0, 32);
    }
    return [24, 38, 52, 40, 68, 84, 58, 44, 72, 90, 64, 48, 36, 60, 78, 50, 34, 46, 66, 42, 30, 26, 38, 28];
  }, [attachment.waveform]);

  const loadAudioBlob = async (): Promise<string | null> => {
    if (objectUrlRef.current) return objectUrlRef.current;
    setLoadingAudio(true);
    setLoadError(null);
    try {
      const url = await fetchAuthenticatedBlobUrl(attachment.url);
      objectUrlRef.current = url;
      setAudioSrc(url);
      return url;
    } catch {
      setLoadError('Không thể tải tin nhắn thoại.');
      return null;
    } finally {
      setLoadingAudio(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoadingAudio(true);
    setLoadError(null);
    fetchAuthenticatedBlobUrl(attachment.url)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
        }
        objectUrlRef.current = url;
        setAudioSrc(url);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Không thể tải tin nhắn thoại.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingAudio(false);
      });

    return () => {
      cancelled = true;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      setAudioSrc(null);
    };
  }, [attachment.url]);

  useEffect(() => {
    return audioPlaybackBus.register(busId, () => {
      const el = audioRef.current;
      if (el && !el.paused) {
        el.pause();
      }
      setIsPlaying(false);
    });
  }, [busId]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, audioSrc]);

  const handleTogglePlay = async () => {
    if (isSending) return;
    let el = audioRef.current;
    if (!audioSrc) {
      const loaded = await loadAudioBlob();
      if (!loaded) return;
      el = audioRef.current;
    }
    if (!el) return;

    if (!el.paused) {
      el.pause();
      setIsPlaying(false);
      audioPlaybackBus.notifyStopped(busId);
      return;
    }

    if (hasEnded || (durationSec > 0 && el.currentTime >= durationSec - 0.1)) {
      el.currentTime = 0;
      setHasEnded(false);
    }

    audioPlaybackBus.notifyPlaying(busId);
    try {
      el.playbackRate = playbackRate;
      await el.play();
      setIsPlaying(true);
    } catch {
      setIsPlaying(false);
      setLoadError('Không thể phát âm thanh trên trình duyệt này.');
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const target = Number(e.target.value);
    if (!Number.isFinite(target)) return;
    setCurrentTimeSec(target);
    setHasEnded(false);
    if (audioRef.current) {
      audioRef.current.currentTime = target;
    }
  };

  const cycleSpeed = () => {
    setSpeedIdx((prev) => (prev + 1) % SPEED_STEPS.length);
  };

  const totalSec = durationSec > 0 ? durationSec : 1;
  const progressRatio = Math.max(0, Math.min(1, currentTimeSec / totalSec));
  const playAriaLabel = isPlaying
    ? vi.voice.pauseLabel
    : hasEnded
      ? vi.voice.replayLabel
      : `${vi.voice.playLabel}, ${durationSec} giây`;

  return (
    <div className="min-w-[228px] max-w-[300px]" data-testid={`voice-bubble-${messageId}`}>
      {audioSrc && (
        <audio
          ref={audioRef}
          src={audioSrc}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) {
              setDurationSec(Math.max(1, Math.round(d)));
            }
          }}
          onTimeUpdate={(e) => {
            setCurrentTimeSec(e.currentTarget.currentTime);
          }}
          onEnded={() => {
            setIsPlaying(false);
            setHasEnded(true);
            setCurrentTimeSec(totalSec);
            audioPlaybackBus.notifyStopped(busId);
          }}
          onPause={() => {
            setIsPlaying(false);
            audioPlaybackBus.notifyStopped(busId);
          }}
        />
      )}

      <div className="flex items-center gap-2.5">
        {/* Play / Pause Button */}
        <button
          type="button"
          onClick={handleTogglePlay}
          disabled={loadingAudio && !audioSrc}
          aria-label={playAriaLabel}
          className={`min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center shrink-0 transition active:scale-95 ${
            isOutgoing
              ? 'bg-white text-[#111111] dark:bg-[#111111] dark:text-[#F5F5F5]'
              : 'bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#111111]'
          } disabled:opacity-50`}
        >
          {isPlaying ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" />
          )}
        </button>

        {/* Seekable Waveform Track */}
        <div className="flex-1 min-w-0">
          <div className="relative h-8 flex items-center">
            <div
              className="w-full h-6 flex items-center justify-between gap-[2px] pointer-events-none"
              aria-hidden="true"
            >
              {bars.map((val, idx) => {
                const barProgress = (idx + 0.5) / bars.length;
                const played = barProgress <= progressRatio;
                return (
                  <span
                    key={idx}
                    className={`w-[3px] rounded-full transition-opacity ${
                      isOutgoing
                        ? 'bg-white dark:bg-[#111111]'
                        : 'bg-[#111111] dark:bg-[#F5F5F5]'
                    } ${played ? 'opacity-100' : 'opacity-30'}`}
                    style={{ height: `${Math.max(20, Math.min(100, val))}%` }}
                  />
                );
              })}
            </div>
            <input
              type="range"
              min={0}
              max={totalSec}
              step={0.1}
              value={Math.min(totalSec, currentTimeSec)}
              onChange={handleSeek}
              aria-label="Tiến trình tin nhắn thoại"
              aria-valuetext={`${formatDurationSeconds(currentTimeSec)} trên ${formatDurationSeconds(durationSec)}`}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>

          <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums opacity-85">
            <span>
              {isPlaying || currentTimeSec > 0
                ? `${formatDurationSeconds(currentTimeSec)} / ${formatDurationSeconds(durationSec)}`
                : formatDurationSeconds(durationSec)}
            </span>
            <button
              type="button"
              onClick={cycleSpeed}
              aria-label={`Tốc độ phát ${playbackRate}×`}
              className={`min-h-[26px] px-1.5 rounded-md font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                isOutgoing
                  ? 'bg-white/15 hover:bg-white/25 dark:bg-black/15 dark:hover:bg-black/25'
                  : 'bg-black/10 hover:bg-black/15 dark:bg-white/15 dark:hover:bg-white/25'
              }`}
            >
              {playbackRate}×
            </button>
          </div>
        </div>
      </div>

      {isSending && (
        <p className="mt-1 text-[11px] opacity-80">{vi.voice.sendingLabel}</p>
      )}
      {(isFailed || loadError) && (
        <div className="mt-1 flex items-center gap-2 text-[11px]">
          <span className="opacity-85">{localError || loadError}</span>
          {onRetrySend && isFailed && (
            <button
              type="button"
              onClick={onRetrySend}
              className="inline-flex items-center gap-1 underline font-semibold"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{vi.voice.retrySend}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
