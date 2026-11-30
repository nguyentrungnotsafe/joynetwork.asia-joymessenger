import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, uploadFileWithProgress } from '../lib/api';
import { pauseAllVoicePlayback } from '../lib/audioPlaybackBus';
import {
  downsampleWaveformPeaks,
  extensionForAudioMime,
  mapMediaDeviceError,
  selectBestAudioMimeType,
  stripMimeParams,
  VOICE_MAX_DURATION_MS,
  VOICE_WAVEFORM_BARS,
} from '../lib/voiceRecorder';
import type { AttachmentInfo } from '../types/chat';

export type VoiceRecorderStage = 'idle' | 'recording' | 'preview' | 'sending' | 'failed';

const MIC_EXPLAINER_STORAGE_KEY = 'joy_voice_mic_explained_v1';

function generateClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface UseVoiceRecorderOptions {
  conversationId: string;
  isCallMicActive: boolean;
  onSendVoiceMessage: (params: {
    conversationId: string;
    attachment: AttachmentInfo;
    clientMessageId: string;
  }) => Promise<void>;
}

export interface VoiceRecorderController {
  stage: VoiceRecorderStage;
  elapsedMs: number;
  maxDurationMs: number;
  limitReached: boolean;
  liveWaveform: number[];
  previewUrl: string | null;
  previewDurationMs: number;
  previewWaveform: number[];
  sendError: string | null;
  micError: string | null;
  uploadProgress: number;
  showMicExplainer: boolean;
  isLocked: boolean;
  setIsLocked: (locked: boolean) => void;
  clearMicError: () => void;
  dismissMicExplainer: () => void;
  confirmMicExplainerAndStart: () => Promise<void>;
  requestStartRecording: () => Promise<void>;
  stopRecording: () => void;
  cancelRecording: () => void;
  rerecord: () => Promise<void>;
  sendPreview: () => Promise<void>;
  interruptToPreview: () => void;
  resetAll: () => void;
}

export function useVoiceRecorder(options: UseVoiceRecorderOptions): VoiceRecorderController {
  const { conversationId, isCallMicActive, onSendVoiceMessage } = options;

  const [stage, setStage] = useState<VoiceRecorderStage>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [limitReached, setLimitReached] = useState(false);
  const [liveWaveform, setLiveWaveform] = useState<number[]>(() =>
    Array.from({ length: 24 }, () => 16)
  );
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewDurationMs, setPreviewDurationMs] = useState(0);
  const [previewWaveform, setPreviewWaveform] = useState<number[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [showMicExplainer, setShowMicExplainer] = useState(false);
  const [isLocked, setIsLocked] = useState(false);

  const stageRef = useRef<VoiceRecorderStage>('idle');
  stageRef.current = stage;

  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserIntervalRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const rawSamplesRef = useRef<number[]>([]);
  const discardOnStopRef = useRef(false);
  const mimeTypeRef = useRef<string>('audio/webm');

  const recordedBlobRef = useRef<Blob | null>(null);
  const clientMsgIdRef = useRef<string>('');
  const previewUrlRef = useRef<string | null>(null);
  const uploadedAttachmentRef = useRef<AttachmentInfo | null>(null);

  const stopTimersAndAnalyser = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (analyserIntervalRef.current !== null) {
      window.clearInterval(analyserIntervalRef.current);
      analyserIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const releaseMicTracks = useCallback(() => {
    stopTimersAndAnalyser();
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current = null;
    }
  }, [stopTimersAndAnalyser]);

  const clearPreviewAssets = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
    recordedBlobRef.current = null;
    uploadedAttachmentRef.current = null;
    clientMsgIdRef.current = '';
    setPreviewDurationMs(0);
    setPreviewWaveform([]);
    setSendError(null);
    setUploadProgress(0);
    setLimitReached(false);
  }, []);

  const resetAll = useCallback(() => {
    discardOnStopRef.current = true;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null;
    chunksRef.current = [];
    releaseMicTracks();
    clearPreviewAssets();
    setElapsedMs(0);
    setIsLocked(false);
    setMicError(null);
    setShowMicExplainer(false);
    setStage('idle');
  }, [releaseMicTracks, clearPreviewAssets]);

  // Reset when conversation changes
  useEffect(() => {
    resetAll();
  }, [conversationId, resetAll]);

  // Unmount cleanup
  useEffect(() => {
    return () => {
      discardOnStopRef.current = true;
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
      releaseMicTracks();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, [releaseMicTracks]);

  const finalizeRecordingToPreview = useCallback(
    (hitLimit = false) => {
      const rec = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      releaseMicTracks();

      if (discardOnStopRef.current) {
        chunksRef.current = [];
        setStage('idle');
        setElapsedMs(0);
        setIsLocked(false);
        return;
      }

      const elapsed = startedAtRef.current > 0 ? Math.max(400, Date.now() - startedAtRef.current) : 1000;
      const clampedDuration = Math.min(VOICE_MAX_DURATION_MS, hitLimit ? VOICE_MAX_DURATION_MS : elapsed);
      const actualMime = stripMimeParams(rec?.mimeType || mimeTypeRef.current || 'audio/webm');
      const blob = new Blob(chunksRef.current, { type: actualMime });
      chunksRef.current = [];

      if (blob.size === 0) {
        setMicError('Không thu được dữ liệu âm thanh. Vui lòng thử ghi âm lại.');
        setStage('idle');
        setElapsedMs(0);
        setIsLocked(false);
        return;
      }

      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      const nextUrl = URL.createObjectURL(blob);
      previewUrlRef.current = nextUrl;
      recordedBlobRef.current = blob;
      mimeTypeRef.current = actualMime;
      uploadedAttachmentRef.current = null;
      clientMsgIdRef.current = generateClientId();

      const peaks = downsampleWaveformPeaks(rawSamplesRef.current, VOICE_WAVEFORM_BARS);
      setPreviewDurationMs(clampedDuration);
      setPreviewWaveform(peaks);
      setPreviewUrl(nextUrl);
      setSendError(null);
      setLimitReached(hitLimit);
      setIsLocked(false);
      setStage('preview');
    },
    [releaseMicTracks]
  );

  const stopRecording = useCallback(() => {
    if (stageRef.current !== 'recording') return;
    discardOnStopRef.current = false;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
        return;
      } catch {
        // Fallback if stop throws
      }
    }
    finalizeRecordingToPreview(false);
  }, [finalizeRecordingToPreview]);

  const interruptToPreview = useCallback(() => {
    if (stageRef.current === 'recording') {
      stopRecording();
    }
  }, [stopRecording]);

  // If a call acquires the mic while we are recording, immediately move into unsent preview
  useEffect(() => {
    if (isCallMicActive && stageRef.current === 'recording') {
      interruptToPreview();
    }
  }, [isCallMicActive, interruptToPreview]);

  const beginCapture = useCallback(async () => {
    setMicError(null);
    if (isCallMicActive) {
      setMicError('Micro đang được sử dụng cho cuộc gọi hiện tại.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicError('Trình duyệt này chưa hỗ trợ ghi âm hoặc trang cần chạy qua HTTPS.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setMicError('Trình duyệt này chưa hỗ trợ MediaRecorder để ghi âm.');
      return;
    }

    pauseAllVoicePlayback();
    clearPreviewAssets();
    discardOnStopRef.current = false;
    chunksRef.current = [];
    rawSamplesRef.current = [];
    setElapsedMs(0);
    setLiveWaveform(Array.from({ length: 24 }, () => 16));

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const mapped = mapMediaDeviceError(err, 'mic');
      setMicError(mapped.message);
      setStage('idle');
      return;
    }

    // Re-check call collision immediately after async permission resolve
    if (isCallMicActive) {
      for (const t of stream.getTracks()) t.stop();
      setMicError('Cuộc gọi vừa bắt đầu nên không thể ghi âm cùng lúc.');
      return;
    }

    mediaStreamRef.current = stream;
    const chosenMime = selectBestAudioMimeType((m) =>
      typeof MediaRecorder.isTypeSupported === 'function' ? MediaRecorder.isTypeSupported(m) : false
    );

    let recorder: MediaRecorder;
    try {
      recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch (err) {
        releaseMicTracks();
        const mapped = mapMediaDeviceError(err, 'mic');
        setMicError(mapped.message);
        return;
      }
    }

    mimeTypeRef.current = recorder.mimeType || chosenMime || 'audio/webm';
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunksRef.current.push(ev.data);
      }
    };

    let autoLimited = false;
    recorder.onstop = () => {
      finalizeRecordingToPreview(autoLimited);
    };

    recorder.onerror = () => {
      discardOnStopRef.current = true;
      releaseMicTracks();
      setMicError('Quá trình ghi âm bị gián đoạn. Vui lòng thử lại.');
      setStage('idle');
    };

    // Set up WebAudio live amplitude metering
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        src.connect(analyser);
        audioCtxRef.current = ctx;
        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        analyserIntervalRef.current = window.setInterval(() => {
          analyser.getByteTimeDomainData(dataArray);
          let peak = 0;
          for (let i = 0; i < dataArray.length; i++) {
            const amp = Math.abs(dataArray[i] - 128) / 128;
            if (amp > peak) peak = amp;
          }
          const pct = Math.max(12, Math.min(100, Math.round(peak * 220)));
          rawSamplesRef.current.push(pct);
          setLiveWaveform((prev) => [...prev.slice(1), pct]);
        }, 120);
      }
    } catch {
      // Optional visual meter; recording still succeeds if AudioContext is blocked
    }

    try {
      recorder.start(250);
    } catch (err) {
      releaseMicTracks();
      const mapped = mapMediaDeviceError(err, 'mic');
      setMicError(mapped.message);
      return;
    }

    // Start timer ONLY after recording actually starts
    startedAtRef.current = Date.now();
    setStage('recording');
    timerIntervalRef.current = window.setInterval(() => {
      const nextMs = Date.now() - startedAtRef.current;
      if (nextMs >= VOICE_MAX_DURATION_MS) {
        setElapsedMs(VOICE_MAX_DURATION_MS);
        autoLimited = true;
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          try {
            mediaRecorderRef.current.stop();
          } catch {
            finalizeRecordingToPreview(true);
          }
        } else {
          finalizeRecordingToPreview(true);
        }
      } else {
        setElapsedMs(nextMs);
      }
    }, 200);
  }, [clearPreviewAssets, finalizeRecordingToPreview, isCallMicActive, releaseMicTracks]);

  const requestStartRecording = useCallback(async () => {
    setMicError(null);
    if (isCallMicActive) {
      setMicError('Micro đang được sử dụng cho cuộc gọi hiện tại.');
      return;
    }
    let alreadyExplained = false;
    try {
      alreadyExplained = window.localStorage.getItem(MIC_EXPLAINER_STORAGE_KEY) === '1';
    } catch {
      alreadyExplained = false;
    }

    if (!alreadyExplained) {
      setShowMicExplainer(true);
      return;
    }
    await beginCapture();
  }, [beginCapture, isCallMicActive]);

  const confirmMicExplainerAndStart = useCallback(async () => {
    try {
      window.localStorage.setItem(MIC_EXPLAINER_STORAGE_KEY, '1');
    } catch {
      // ignore storage failure
    }
    setShowMicExplainer(false);
    await beginCapture();
  }, [beginCapture]);

  const dismissMicExplainer = useCallback(() => {
    setShowMicExplainer(false);
  }, []);

  const cancelRecording = useCallback(() => {
    resetAll();
  }, [resetAll]);

  const rerecord = useCallback(async () => {
    resetAll();
    await beginCapture();
  }, [beginCapture, resetAll]);

  const sendPreview = useCallback(async () => {
    const blob = recordedBlobRef.current;
    if (!blob || (stageRef.current !== 'preview' && stageRef.current !== 'failed')) return;

    setStage('sending');
    setSendError(null);
    setUploadProgress(uploadedAttachmentRef.current ? 100 : 12);

    const mime = stripMimeParams(mimeTypeRef.current || blob.type || 'audio/webm');
    const ext = extensionForAudioMime(mime);
    const filename = `voice-message-${Date.now()}${ext}`;
    const file = new File([blob], filename, { type: mime });
    const cid = conversationIdRef.current;
    const stableClientId = clientMsgIdRef.current || generateClientId();
    clientMsgIdRef.current = stableClientId;

    try {
      let attachment = uploadedAttachmentRef.current;
      if (!attachment) {
        attachment = await uploadFileWithProgress(
          file,
          'message',
          (pct) => setUploadProgress(pct),
          {
            conversationId: cid,
            durationMs: previewDurationMs,
            waveform: previewWaveform,
          }
        );
        uploadedAttachmentRef.current = attachment;
      }

      await onSendVoiceMessage({
        conversationId: cid,
        attachment: {
          ...attachment,
          durationMs: previewDurationMs,
          waveform: previewWaveform,
        },
        clientMessageId: stableClientId,
      });

      resetAll();
    } catch (err) {
      const reason =
        err instanceof ApiError
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : 'Chưa gửi được tin nhắn thoại. Bản ghi vẫn được giữ lại.';
      setSendError(reason);
      setStage('failed');
    }
  }, [onSendVoiceMessage, previewDurationMs, previewWaveform, resetAll]);

  return {
    stage,
    elapsedMs,
    maxDurationMs: VOICE_MAX_DURATION_MS,
    limitReached,
    liveWaveform,
    previewUrl,
    previewDurationMs,
    previewWaveform,
    sendError,
    micError,
    uploadProgress,
    showMicExplainer,
    isLocked,
    setIsLocked,
    clearMicError: () => setMicError(null),
    dismissMicExplainer,
    confirmMicExplainerAndStart,
    requestStartRecording,
    stopRecording,
    cancelRecording,
    rerecord,
    sendPreview,
    interruptToPreview,
    resetAll,
  };
}
