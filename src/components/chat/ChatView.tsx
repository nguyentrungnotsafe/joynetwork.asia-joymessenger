import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  EyeOff,
  FileText,
  Info,
  Mic,
  MoreHorizontal,
  Paperclip,
  Pause,
  Pencil,
  Phone,
  Pin,
  Play,
  Reply,
  RotateCcw,
  Search,
  Send,
  SmilePlus,
  Square,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder';
import { ApiError, downloadAuthenticatedFile, uploadFileWithProgress } from '../../lib/api';
import { vi } from '../../i18n/vi';
import { isVoiceHoldCancelGesture, isVoiceHoldLockGesture } from '../../lib/voiceRecorder';
import {
  computeMessageStatus,
  formatDurationSeconds,
  formatFileSize,
  formatMessageClock,
  formatMessageDateDivider,
  inferMimeType,
  isAudioMimeType,
  isImageMimeType,
  isSupportedUploadMimeType,
  isVideoMimeType,
} from '../../shared/validation';
import type { AttachmentInfo, CallMode, ChatMessage, ConversationPreview } from '../../types/chat';
import { Avatar } from '../Avatar';
import { AuthImage } from '../ui/AuthImage';
import { AuthVideo } from '../ui/AuthVideo';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ImageViewer } from '../ui/ImageViewer';
import { CallEventCard } from './CallEventCard';
import { VoiceMessageBubble } from './VoiceMessageBubble';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

interface PendingAttachmentState {
  file: File;
  previewUrl: string | null;
  isVideo?: boolean;
  progress: number;
  status: 'uploading' | 'ready' | 'error';
  error?: string;
  attachment?: AttachmentInfo;
}

interface ChatViewProps {
  currentUserId: string;
  conversation: ConversationPreview;
  messages: ChatMessage[];
  hasMoreOlder: boolean;
  loadingMessages: boolean;
  loadingOlder: boolean;
  typingNames: string[];
  draftText: string;
  isOnline: boolean;
  isCallMicActive?: boolean;
  callInterruptNonce?: number;
  onDraftChange: (conversationId: string, text: string) => void;
  onBack?: () => void;
  onOpenDetails: () => void;
  onStartCall?: (conversation: ConversationPreview, mode: CallMode) => void;
  onLoadOlder: () => Promise<void>;
  onSendMessage: (params: {
    conversationId: string;
    body: string;
    replyToMessageId?: string | null;
    attachment?: AttachmentInfo | null;
    clientMessageId?: string;
  }) => Promise<void>;
  onRetryMessage: (msg: ChatMessage) => Promise<void>;
  onEditMessage: (messageId: string, body: string) => Promise<void>;
  onDeleteMessage: (messageId: string, scope: 'all' | 'self') => Promise<void>;
  onToggleReaction: (messageId: string, emoji: string) => Promise<void>;
  onPinMessage: (conversationId: string, messageId: string | null) => Promise<void>;
  onTypingSignal: (conversationId: string, isTyping: boolean) => void;
  onMarkRead: (conversationId: string, seq: number) => void;
  onRecordingStateChange?: (isRecording: boolean) => void;
}

function renderTextWithLinks(text: string, isOutgoing: boolean) {
  const urlRegex = /(https?:\/\/[^\s<]+)/g;
  const parts = text.split(urlRegex);
  return parts.map((part, i) => {
    if (/^https?:\/\/[^\s<]+$/.test(part)) {
      return (
        <a
          key={i}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className={`underline break-all ${
            isOutgoing ? 'text-current opacity-90 hover:opacity-100' : 'text-current opacity-90 hover:opacity-100'
          }`}
        >
          {part}
        </a>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

export const ChatView: React.FC<ChatViewProps> = ({
  currentUserId,
  conversation,
  messages,
  hasMoreOlder,
  loadingMessages,
  loadingOlder,
  typingNames,
  draftText,
  isOnline,
  isCallMicActive = false,
  callInterruptNonce = 0,
  onDraftChange,
  onBack,
  onOpenDetails,
  onStartCall,
  onLoadOlder,
  onSendMessage,
  onRetryMessage,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onPinMessage,
  onTypingSignal,
  onMarkRead,
  onRecordingStateChange,
}) => {
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [editText, setEditText] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachmentState | null>(null);
  const [activeMenuMsgId, setActiveMenuMsgId] = useState<string | null>(null);
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(null);
  const [confirmDeleteMsg, setConfirmDeleteMsg] = useState<ChatMessage | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [downloadFailedMsgId, setDownloadFailedMsgId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [confirmDiscardRecording, setConfirmDiscardRecording] = useState(false);

  // Voice preview playback state
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewProgressSec, setPreviewProgressSec] = useState(0);

  // Optional press-and-hold gesture tracking (tap-first stays default)
  const holdTimerRef = useRef<number | null>(null);
  const holdOriginRef = useRef<{ x: number; y: number } | null>(null);
  const holdEngagedRef = useRef(false);
  const [holdHintMode, setHoldHintMode] = useState<'none' | 'holding' | 'cancel' | 'lock'>('none');

  // In-chat search
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchMatches, setSearchMatches] = useState<ChatMessage[]>([]);
  const [searchIndex, setSearchIndex] = useState(0);
  const [searching, setSearching] = useState(false);

  // Scroll state
  const timelineRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [showNewMsgBtn, setShowNewMsgBtn] = useState(false);
  const prevConvIdRef = useRef<string>(conversation.id);
  const prevMsgCountRef = useRef<number>(messages.length);
  const lastTypingSentRef = useRef<number>(0);

  const voiceRecorder = useVoiceRecorder({
    conversationId: conversation.id,
    isCallMicActive,
    onSendVoiceMessage: async ({ conversationId: cid, attachment, clientMessageId }) => {
      const replyTarget = replyTo;
      setReplyTo(null);
      await onSendMessage({
        conversationId: cid,
        body: '',
        replyToMessageId: replyTarget?.id ?? null,
        attachment,
        clientMessageId,
      });
    },
  });

  useEffect(() => {
    onRecordingStateChange?.(voiceRecorder.stage === 'recording');
  }, [voiceRecorder.stage, onRecordingStateChange]);

  useEffect(() => {
    if (callInterruptNonce > 0) {
      voiceRecorder.interruptToPreview();
    }
  }, [callInterruptNonce, voiceRecorder.interruptToPreview]);

  useEffect(() => {
    setPreviewPlaying(false);
    setPreviewProgressSec(0);
  }, [voiceRecorder.previewUrl]);

  // Reset per-chat ephemeral UI when switching conversations
  useEffect(() => {
    if (prevConvIdRef.current !== conversation.id) {
      prevConvIdRef.current = conversation.id;
      setReplyTo(null);
      setEditingMsg(null);
      setEditText('');
      setPendingAttachment((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return null;
      });
      setActiveMenuMsgId(null);
      setReactionPickerMsgId(null);
      setDownloadFailedMsgId(null);
      setSearchOpen(false);
      setSearchTerm('');
      setSearchMatches([]);
      setShowNewMsgBtn(false);
      setIsNearBottom(true);
      requestAnimationFrame(() => {
        if (timelineRef.current) {
          timelineRef.current.scrollTop = timelineRef.current.scrollHeight;
        }
      });
    }
  }, [conversation.id]);

  // Auto-scroll on initial load or new message when already near bottom
  useEffect(() => {
    const el = timelineRef.current;
    if (!el) return;
    const prevCount = prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;

    if (messages.length > prevCount) {
      const latest = messages[messages.length - 1];
      const sentByMe = latest?.senderId === currentUserId;
      if (isNearBottom || sentByMe || prevCount === 0) {
        requestAnimationFrame(() => {
          if (timelineRef.current) {
            timelineRef.current.scrollTop = timelineRef.current.scrollHeight;
          }
        });
        setShowNewMsgBtn(false);
      } else {
        setShowNewMsgBtn(true);
      }
    }
  }, [messages, isNearBottom, currentUserId]);

  // Mark messages as read when visible at bottom
  useEffect(() => {
    if (!isNearBottom || messages.length === 0) return;
    const maxSeq = messages.reduce((max, m) => (m.seq > max ? m.seq : max), 0);
    if (maxSeq > 0) {
      onMarkRead(conversation.id, maxSeq);
    }
  }, [conversation.id, messages, isNearBottom, onMarkRead]);

  // Auto-resize composer textarea up to ~5 lines
  const activeInputText = editingMsg ? editText : draftText;
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    const nextHeight = Math.min(ta.scrollHeight, 132);
    ta.style.height = `${Math.max(44, nextHeight)}px`;
  }, [activeInputText, conversation.id]);

  // Close menus on Escape or outside click
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeMenuMsgId || reactionPickerMsgId || headerMenuOpen) {
          setActiveMenuMsgId(null);
          setReactionPickerMsgId(null);
          setHeaderMenuOpen(false);
        } else if (searchOpen) {
          setSearchOpen(false);
        } else if (editingMsg) {
          setEditingMsg(null);
          setEditText('');
        } else if (replyTo) {
          setReplyTo(null);
        }
      }
    };
    const onClick = () => {
      setActiveMenuMsgId(null);
      setReactionPickerMsgId(null);
      setHeaderMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, [activeMenuMsgId, reactionPickerMsgId, headerMenuOpen, searchOpen, editingMsg, replyTo]);

  const handleScroll = useCallback(() => {
    const el = timelineRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom < 90;
    setIsNearBottom(near);
    if (near) {
      setShowNewMsgBtn(false);
    }
  }, []);

  const handleLoadOlderClick = async () => {
    const el = timelineRef.current;
    if (!el || loadingOlder) return;
    const prevScrollHeight = el.scrollHeight;
    const prevScrollTop = el.scrollTop;
    await onLoadOlder();
    requestAnimationFrame(() => {
      if (timelineRef.current) {
        const delta = timelineRef.current.scrollHeight - prevScrollHeight;
        timelineRef.current.scrollTop = prevScrollTop + delta;
      }
    });
  };

  const scrollToMessage = (messageId: string) => {
    const el = document.getElementById(`msg-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMsgId(messageId);
      setTimeout(() => setHighlightedMsgId((cur) => (cur === messageId ? null : cur)), 1600);
    }
  };

  const handleFileSelect = async (file: File) => {
    if (file.size === 0) {
      setPendingAttachment({
        file,
        previewUrl: null,
        progress: 0,
        status: 'error',
        error: 'Tệp rỗng không thể tải lên.',
      });
      return;
    }

    const mime = inferMimeType(file);
    if (!isSupportedUploadMimeType(mime, 'message')) {
      setPendingAttachment({
        file,
        previewUrl: null,
        progress: 0,
        status: 'error',
        error: 'Định dạng tệp chưa được hỗ trợ.',
      });
      return;
    }

    const isImg = isImageMimeType(mime);
    const isVid = isVideoMimeType(mime);
    const maxBytes = isImg ? 15 * 1024 * 1024 : 25 * 1024 * 1024;
    if (file.size > maxBytes) {
      setPendingAttachment({
        file,
        previewUrl: null,
        isVideo: isVid,
        progress: 0,
        status: 'error',
        error: isImg
          ? 'Ảnh vượt quá giới hạn 15 MB.'
          : isVid
            ? 'Video vượt quá giới hạn 25 MB.'
            : 'Tài liệu vượt quá giới hạn 25 MB.',
      });
      return;
    }

    const previewUrl = isImg || isVid ? URL.createObjectURL(file) : null;
    setPendingAttachment({
      file,
      previewUrl,
      isVideo: isVid,
      progress: 10,
      status: 'uploading',
    });

    try {
      const att = await uploadFileWithProgress(
        file,
        'message',
        (pct) => {
          setPendingAttachment((prev) => (prev ? { ...prev, progress: pct } : prev));
        },
        { conversationId: conversation.id }
      );
      setPendingAttachment((prev) =>
        prev ? { ...prev, progress: 100, status: 'ready', attachment: att } : prev
      );
    } catch (err) {
      setPendingAttachment((prev) =>
        prev
          ? {
              ...prev,
              status: 'error',
              error: err instanceof ApiError ? err.message : vi.chat.uploadFailedRetry,
            }
          : prev
      );
    }
  };

  const retryPendingUpload = () => {
    if (!pendingAttachment) return;
    const file = pendingAttachment.file;
    if (pendingAttachment.previewUrl) URL.revokeObjectURL(pendingAttachment.previewUrl);
    handleFileSelect(file);
  };

  const clearPendingAttachment = () => {
    if (pendingAttachment?.previewUrl) {
      URL.revokeObjectURL(pendingAttachment.previewUrl);
    }
    setPendingAttachment(null);
  };

  const canSend = useMemo(() => {
    if (conversation.blockedByMe || conversation.blockedMe) return false;
    if (editingMsg) return editText.trim().length > 0;
    if (pendingAttachment) {
      return pendingAttachment.status === 'ready';
    }
    return draftText.trim().length > 0;
  }, [conversation.blockedByMe, conversation.blockedMe, editingMsg, editText, pendingAttachment, draftText]);

  const handleSubmit = async () => {
    if (!canSend) return;

    if (editingMsg) {
      const target = editingMsg;
      const body = editText.trim();
      setEditingMsg(null);
      setEditText('');
      try {
        await onEditMessage(target.id, body);
      } catch {
        // Restore unfinished edit if request fails
        setEditingMsg(target);
        setEditText(body);
      }
      return;
    }

    const bodyToSend = draftText;
    const replyTarget = replyTo;
    const readyAtt = pendingAttachment?.status === 'ready' ? pendingAttachment.attachment : null;

    onDraftChange(conversation.id, '');
    setReplyTo(null);
    if (pendingAttachment?.previewUrl) URL.revokeObjectURL(pendingAttachment.previewUrl);
    setPendingAttachment(null);
    onTypingSignal(conversation.id, false);

    try {
      await onSendMessage({
        conversationId: conversation.id,
        body: bodyToSend,
        replyToMessageId: replyTarget?.id ?? null,
        attachment: readyAtt ?? null,
      });
    } catch {
      // Keep reply context if send fails; message stays in timeline with retry state
    }
  };

  const handleComposerChange = (val: string) => {
    if (editingMsg) {
      setEditText(val);
      return;
    }
    onDraftChange(conversation.id, val);
    const now = Date.now();
    if (val.trim() && now - lastTypingSentRef.current > 2000) {
      lastTypingSentRef.current = now;
      onTypingSignal(conversation.id, true);
    } else if (!val.trim()) {
      onTypingSignal(conversation.id, false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || isComposingRef.current || e.keyCode === 229) {
      return;
    }
    const isTouchDevice = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (!isTouchDevice && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleRunSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const term = searchTerm.trim().toLowerCase();
    if (!term || searching) return;
    setSearching(true);
    try {
      const matches = messages.filter(
        (m) =>
          !m.deletedForAllAt &&
          m.kind !== 'system' &&
          (m.body.toLowerCase().includes(term) ||
            (m.attachment?.originalName?.toLowerCase().includes(term) ?? false))
      );
      setSearchMatches(matches);
      setSearchIndex(matches.length > 0 ? matches.length - 1 : 0);
      if (matches.length > 0) {
        scrollToMessage(matches[matches.length - 1].id);
      }
    } finally {
      setSearching(false);
    }
  };

  const stepSearch = (dir: -1 | 1) => {
    if (searchMatches.length === 0) return;
    const next = (searchIndex + dir + searchMatches.length) % searchMatches.length;
    setSearchIndex(next);
    scrollToMessage(searchMatches[next].id);
  };

  const copyMessageText = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.body);
      setCopiedMsgId(msg.id);
      setTimeout(() => setCopiedMsgId((cur) => (cur === msg.id ? null : cur)), 1800);
    } catch {
      // ignore
    }
  };

  const headerSubtitle = useMemo(() => {
    if (typingNames.length > 0) {
      return conversation.type === 'group'
        ? `${typingNames.join(', ')} ${vi.chat.typingMany}`
        : vi.chat.typingOne;
    }
    if (conversation.type === 'group') {
      return `${conversation.memberCount} thành viên`;
    }
    if (conversation.otherIsOnline) {
      return 'Đang hoạt động';
    }
    return conversation.username ? `@${conversation.username}` : '';
  }, [typingNames, conversation]);

  const canMakeDirectCall =
    conversation.type === 'direct' &&
    Boolean(onStartCall) &&
    !conversation.blockedByMe &&
    !conversation.blockedMe;

  const handleBackClick = () => {
    if (!onBack) return;
    if (voiceRecorder.stage === 'recording') {
      setConfirmDiscardRecording(true);
      return;
    }
    onBack();
  };

  return (
    <div className="flex flex-col h-full bg-[#FFFFFF] dark:bg-[#101010] relative">
      {/* Header */}
      <header className="shrink-0 h-14 px-2 sm:px-4 flex items-center justify-between gap-1.5 bg-[#FFFFFF]/95 dark:bg-[#0A0A0A]/95 border-b border-black/8 dark:border-white/8 pt-safe z-20">
        <div className="flex items-center gap-1 min-w-0 flex-1">
          {onBack && (
            <button
              type="button"
              onClick={handleBackClick}
              aria-label="Quay lại hộp thư"
              className="md:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenDetails}
            className="flex items-center gap-2 min-w-0 text-left py-1 px-1 rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
          >
            <Avatar
              name={conversation.title}
              src={conversation.avatarUrl}
              size="sm"
              isGroup={conversation.type === 'group'}
              isOnline={conversation.type === 'direct' && conversation.otherIsOnline}
            />
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold leading-tight truncate text-[#111111] dark:text-[#F5F5F5]">
                {conversation.title}
              </h2>
              {headerSubtitle && (
                <p className="text-xs text-[#595959] dark:text-[#B8B8B8] truncate">
                  {headerSubtitle}
                </p>
              )}
            </div>
          </button>
        </div>

        <div className="relative flex items-center gap-0.5 shrink-0">
          {conversation.type === 'direct' && onStartCall && (
            <>
              <button
                type="button"
                onClick={() => onStartCall(conversation, 'voice')}
                disabled={!canMakeDirectCall || !isOnline}
                aria-label={vi.calls.voiceCallLabel}
                title={vi.calls.voiceCallLabel}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35 shrink-0"
              >
                <Phone className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onStartCall(conversation, 'video')}
                disabled={!canMakeDirectCall || !isOnline}
                aria-label={vi.calls.videoCallLabel}
                title={vi.calls.videoCallLabel}
                className="hidden min-[380px]:flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35 shrink-0"
              >
                <Video className="w-4 h-4" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            aria-label={vi.chat.searchInChat}
            aria-expanded={searchOpen}
            className={`${
              conversation.type === 'direct' ? 'hidden min-[380px]:flex' : 'flex'
            } min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0`}
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenDetails}
            aria-label="Chi tiết cuộc trò chuyện"
            className={`${
              conversation.type === 'direct' ? 'hidden min-[380px]:flex' : 'flex'
            } min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0`}
          >
            <Info className="w-4 h-4" />
          </button>

          {/* Narrow screen conversation menu (<380px direct chats): moves Video Call + Search + Info here so Voice Call + Back + Contact Name stay crisp */}
          {conversation.type === 'direct' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setHeaderMenuOpen((v) => !v);
              }}
              aria-label="Menu cuộc trò chuyện"
              aria-expanded={headerMenuOpen}
              className="min-[380px]:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>
          )}

          {headerMenuOpen && (
            <div
              role="menu"
              onClick={(e) => e.stopPropagation()}
              className="absolute right-0 top-12 z-30 w-56 rounded-xl bg-[#FFFFFF] dark:bg-[#1C1C1C] border border-black/10 dark:border-white/12 shadow-xl py-1"
            >
              {onStartCall && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={!canMakeDirectCall || !isOnline}
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    onStartCall(conversation, 'video');
                  }}
                  className="w-full min-h-[44px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-40"
                >
                  <Video className="w-4 h-4" />
                  <span>{vi.calls.videoCallLabel}</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setHeaderMenuOpen(false);
                  setSearchOpen((v) => !v);
                }}
                className="w-full min-h-[44px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5"
              >
                <Search className="w-4 h-4" />
                <span>{vi.chat.searchInChat}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setHeaderMenuOpen(false);
                  onOpenDetails();
                }}
                className="w-full min-h-[44px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5"
              >
                <Info className="w-4 h-4" />
                <span>Chi tiết cuộc trò chuyện</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* In-chat Search Bar */}
      {searchOpen && (
        <form
          onSubmit={handleRunSearch}
          className="shrink-0 px-3 py-2 bg-[#F7F7F7] dark:bg-[#141414] border-b border-black/8 dark:border-white/8 flex items-center gap-2"
        >
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder={vi.chat.searchInChat}
            autoFocus
            className="flex-1 min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#1E1E1E] border border-black/10 dark:border-white/10 text-sm"
          />
          {searchMatches.length > 0 && (
            <div className="flex items-center gap-1 text-xs tabular-nums text-[#595959] dark:text-[#B8B8B8]">
              <span>
                {searchIndex + 1}/{searchMatches.length}
              </span>
              <button
                type="button"
                onClick={() => stepSearch(-1)}
                aria-label="Kết quả trước"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => stepSearch(1)}
                aria-label="Kết quả tiếp"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          )}
          <button
            type="submit"
            disabled={searching}
            className="min-h-[38px] px-3 rounded-lg bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-medium"
          >
            Tìm
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchMatches([]);
            }}
            aria-label="Đóng tìm kiếm"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* Pinned Message Banner */}
      {conversation.pinnedMessage && (
        <div className="shrink-0 px-4 py-2 bg-[#F7F7F7] dark:bg-[#161616] border-b border-black/8 dark:border-white/8 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => scrollToMessage(conversation.pinnedMessage!.id)}
            className="flex-1 min-w-0 flex items-center gap-2 text-left"
          >
            <Pin className="w-3.5 h-3.5 shrink-0 text-[#595959] dark:text-[#B8B8B8]" />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-[#595959] dark:text-[#B8B8B8]">
                Tin nhắn đã ghim · {conversation.pinnedMessage.senderName}
              </p>
              <p className="text-xs truncate text-[#111111] dark:text-[#F5F5F5]">
                {conversation.pinnedMessage.body || 'Tệp đính kèm'}
              </p>
            </div>
          </button>
          {(conversation.myRole === 'owner' || conversation.myRole === 'admin') && (
            <button
              type="button"
              onClick={() => onPinMessage(conversation.id, null)}
              aria-label="Bỏ ghim tin nhắn"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Message Timeline */}
      <div
        ref={timelineRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto overscroll-contain px-3 sm:px-5 py-4"
      >
        {hasMoreOlder && (
          <div className="mb-4 flex justify-center">
            <button
              type="button"
              onClick={handleLoadOlderClick}
              disabled={loadingOlder}
              className="min-h-[38px] px-4 rounded-full bg-[#EFEFEF] dark:bg-[#1F1F1F] text-xs font-medium text-[#111111] dark:text-[#F5F5F5] hover:opacity-90 disabled:opacity-50"
            >
              {loadingOlder ? 'Đang tải…' : vi.chat.loadOlder}
            </button>
          </div>
        )}

        {loadingMessages && messages.length === 0 ? (
          <div className="py-16 text-center text-sm text-[#595959] dark:text-[#B8B8B8]">
            Đang tải cuộc trò chuyện…
          </div>
        ) : messages.length === 0 ? (
          <div className="py-16 text-center text-sm text-[#595959] dark:text-[#B8B8B8]">
            Hãy gửi lời chào đầu tiên tới {conversation.title}.
          </div>
        ) : (
          <div className="space-y-1">
            {messages.map((msg, idx) => {
              const prevMsg = idx > 0 ? messages[idx - 1] : null;
              const nextMsg = idx < messages.length - 1 ? messages[idx + 1] : null;
              const dateLabel = formatMessageDateDivider(msg.createdAt);
              const prevDateLabel = prevMsg ? formatMessageDateDivider(prevMsg.createdAt) : null;
              const showDateDivider = dateLabel !== prevDateLabel;

              if (msg.kind === 'system') {
                return (
                  <React.Fragment key={msg.id}>
                    {showDateDivider && (
                      <div className="py-3 flex justify-center">
                        <span className="text-xs font-medium text-[#595959] dark:text-[#B8B8B8] bg-[#EFEFEF] dark:bg-[#1B1B1B] px-3 py-1 rounded-full">
                          {dateLabel}
                        </span>
                      </div>
                    )}
                    <div className="py-2 text-center">
                      <span className="text-xs text-[#595959] dark:text-[#B8B8B8]">{msg.body}</span>
                    </div>
                  </React.Fragment>
                );
              }

              if (msg.kind === 'call' && !msg.deletedForAllAt) {
                return (
                  <React.Fragment key={msg.id}>
                    {showDateDivider && (
                      <div className="py-3 flex justify-center">
                        <span className="text-xs font-medium text-[#595959] dark:text-[#B8B8B8] bg-[#EFEFEF] dark:bg-[#1B1B1B] px-3 py-1 rounded-full">
                          {dateLabel}
                        </span>
                      </div>
                    )}
                    <CallEventCard
                      msg={msg}
                      currentUserId={currentUserId}
                      canCallback={canMakeDirectCall && isOnline}
                      onCallback={(mode) => onStartCall?.(conversation, mode)}
                    />
                  </React.Fragment>
                );
              }

              const isOutgoing = msg.senderId === currentUserId;
              const isGroupedPrev =
                Boolean(prevMsg) &&
                !showDateDivider &&
                prevMsg!.kind !== 'system' &&
                prevMsg!.senderId === msg.senderId &&
                msg.createdAt - prevMsg!.createdAt < 5 * 60 * 1000;

              const isGroupedNext =
                Boolean(nextMsg) &&
                nextMsg!.kind !== 'system' &&
                nextMsg!.senderId === msg.senderId &&
                formatMessageDateDivider(nextMsg!.createdAt) === dateLabel &&
                nextMsg!.createdAt - msg.createdAt < 5 * 60 * 1000;

              const showSenderName = !isOutgoing && conversation.type === 'group' && !isGroupedPrev;
              const status = computeMessageStatus({
                isOutgoing,
                conversationType: conversation.type,
                seq: msg.seq,
                pendingState: msg.pendingState,
                otherLastReadSeq: conversation.otherLastReadSeq,
              });

              const isLastOutgoing =
                isOutgoing &&
                (!nextMsg || nextMsg.senderId !== currentUserId || msg.pendingState === 'failed' || msg.pendingState === 'sending');

              const menuOpen = activeMenuMsgId === msg.id;
              const pickerOpen = reactionPickerMsgId === msg.id;
              const isHighlighted = highlightedMsgId === msg.id;

              return (
                <React.Fragment key={msg.id}>
                  {showDateDivider && (
                    <div className="py-3 flex justify-center">
                      <span className="text-xs font-medium text-[#595959] dark:text-[#B8B8B8] bg-[#EFEFEF] dark:bg-[#1B1B1B] px-3 py-1 rounded-full">
                        {dateLabel}
                      </span>
                    </div>
                  )}

                  <div
                    id={`msg-${msg.id}`}
                    className={`flex flex-col ${isOutgoing ? 'items-end' : 'items-start'} ${
                      isGroupedPrev ? 'mt-0.5' : 'mt-3'
                    } ${isHighlighted ? 'bg-black/5 dark:bg-white/10 rounded-xl p-1 -mx-1 transition-colors' : ''}`}
                  >
                    {showSenderName && (
                      <span className="text-xs font-medium text-[#595959] dark:text-[#B8B8B8] ml-2 mb-1">
                        {msg.senderName}
                      </span>
                    )}

                    <div
                      className={`group relative flex items-end gap-1.5 max-w-[85%] sm:max-w-[72%] ${
                        isOutgoing ? 'flex-row-reverse' : 'flex-row'
                      }`}
                    >
                      {/* Message Bubble */}
                      <div
                        className={`relative rounded-2xl px-3.5 py-2 text-[15.5px] leading-[1.45] break-words ${
                          msg.deletedForAllAt
                            ? 'bg-transparent border border-black/15 dark:border-white/15 text-[#595959] dark:text-[#B8B8B8] italic'
                            : isOutgoing
                              ? 'bg-[#151515] text-white dark:bg-[#F2F2F2] dark:text-[#111111]'
                              : 'bg-[#EFEFEF] text-[#111111] dark:bg-[#242424] dark:text-[#F5F5F5]'
                        } ${
                          isOutgoing
                            ? isGroupedNext
                              ? 'rounded-br-md'
                              : 'rounded-br-sm'
                            : isGroupedNext
                              ? 'rounded-bl-md'
                              : 'rounded-bl-sm'
                        }`}
                      >
                        {/* Reply Preview */}
                        {msg.replyTo && !msg.deletedForAllAt && (
                          <button
                            type="button"
                            onClick={() => scrollToMessage(msg.replyTo!.id)}
                            className={`mb-1.5 w-full text-left px-2.5 py-1.5 rounded-xl text-xs block ${
                              isOutgoing
                                ? 'bg-white/10 dark:bg-black/10 text-current'
                                : 'bg-black/5 dark:bg-white/10 text-current'
                            }`}
                          >
                            <p className="font-semibold truncate">{msg.replyTo.senderName}</p>
                            <p className="opacity-80 truncate">
                              {msg.replyTo.deletedForAll
                                ? vi.chat.recalledPlaceholder
                                : msg.replyTo.body ||
                                  (msg.replyTo.kind === 'image'
                                    ? 'Ảnh'
                                    : msg.replyTo.kind === 'voice'
                                      ? vi.inbox.sentVoice
                                      : 'Tệp đính kèm')}
                            </p>
                          </button>
                        )}

                        {/* Attachment */}
                        {msg.attachment && !msg.deletedForAllAt && (
                          <div className={msg.body ? 'mb-2' : ''}>
                            {msg.attachment.isImage ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxImage({
                                    src: msg.attachment!.url,
                                    alt: msg.attachment!.originalName,
                                  })
                                }
                                className="block rounded-xl overflow-hidden bg-black/10 dark:bg-white/10 focus-visible:outline-2"
                                style={{
                                  aspectRatio:
                                    msg.attachment.width && msg.attachment.height
                                      ? `${msg.attachment.width} / ${msg.attachment.height}`
                                      : '4 / 3',
                                  maxWidth: '280px',
                                  width: '100%',
                                }}
                              >
                                <AuthImage
                                  src={msg.attachment.url}
                                  alt={msg.attachment.originalName}
                                  loading="lazy"
                                  className="w-full h-full object-cover"
                                />
                              </button>
                            ) : msg.kind === 'voice' || isAudioMimeType(msg.attachment.mimeType) ? (
                              <VoiceMessageBubble
                                messageId={msg.id}
                                attachment={msg.attachment}
                                isOutgoing={isOutgoing}
                                isSending={msg.pendingState === 'sending'}
                                isFailed={msg.pendingState === 'failed'}
                                localError={msg.localError}
                                onRetrySend={() => onRetryMessage(msg)}
                              />
                            ) : isVideoMimeType(msg.attachment.mimeType) ? (
                              <AuthVideo
                                src={msg.attachment.url}
                                originalName={msg.attachment.originalName}
                                sizeBytes={msg.attachment.sizeBytes}
                                width={msg.attachment.width}
                                height={msg.attachment.height}
                                isOutgoing={isOutgoing}
                              />
                            ) : (
                              <div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDownloadFailedMsgId(null);
                                    downloadAuthenticatedFile(
                                      msg.attachment!.url,
                                      msg.attachment!.originalName
                                    ).catch(() => setDownloadFailedMsgId(msg.id));
                                  }}
                                  className={`w-full text-left flex items-center gap-2.5 p-2.5 rounded-xl border ${
                                    isOutgoing
                                      ? 'bg-white/10 border-white/15 dark:bg-black/10 dark:border-black/15'
                                      : 'bg-black/5 border-black/10 dark:bg-white/5 dark:border-white/10'
                                  }`}
                                >
                                  <div className="w-9 h-9 rounded-lg bg-black/10 dark:bg-white/10 flex items-center justify-center shrink-0">
                                    <FileText className="w-4 h-4" />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <p className="text-xs font-medium truncate">
                                      {msg.attachment.originalName}
                                    </p>
                                    <p className="text-[11px] opacity-75 tabular-nums">
                                      {formatFileSize(msg.attachment.sizeBytes)}
                                    </p>
                                  </div>
                                  <Download className="w-4 h-4 shrink-0 opacity-80" />
                                </button>
                                {downloadFailedMsgId === msg.id && (
                                  <p className="mt-1 text-[11px] opacity-80">
                                    Không tải được tệp xuống. Nhấn lại để thử.
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Body */}
                        {msg.deletedForAllAt ? (
                          <span className="text-sm">{vi.chat.recalledPlaceholder}</span>
                        ) : (
                          msg.body && (
                            <p className="whitespace-pre-wrap">
                              {renderTextWithLinks(msg.body, isOutgoing)}
                            </p>
                          )
                        )}

                        {/* Meta row: edited + clock */}
                        <div
                          className={`mt-1 flex items-center justify-end gap-1.5 text-[11px] tabular-nums ${
                            msg.deletedForAllAt
                              ? 'text-[#595959] dark:text-[#B8B8B8]'
                              : isOutgoing
                                ? 'text-white/70 dark:text-[#111111]/65'
                                : 'text-[#595959] dark:text-[#B8B8B8]'
                          }`}
                        >
                          {msg.editedAt && !msg.deletedForAllAt && <span>{vi.chat.editedMarker}</span>}
                          <span>{formatMessageClock(msg.createdAt)}</span>
                        </div>
                      </div>

                      {/* Accessible Action Trigger */}
                      {!msg.deletedForAllAt && msg.pendingState !== 'sending' && msg.pendingState !== 'failed' && (
                        <div className="flex items-center gap-0.5 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            aria-label="Thả biểu cảm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReactionPickerMsgId(pickerOpen ? null : msg.id);
                              setActiveMenuMsgId(null);
                            }}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-[#595959] dark:text-[#B8B8B8] hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <SmilePlus className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            aria-label="Tùy chọn tin nhắn"
                            aria-expanded={menuOpen}
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenuMsgId(menuOpen ? null : msg.id);
                              setReactionPickerMsgId(null);
                            }}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-[#595959] dark:text-[#B8B8B8] hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>
                        </div>
                      )}

                      {/* Quick Reaction Picker Popover */}
                      {pickerOpen && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute -top-12 z-30 flex items-center gap-1 px-2 py-1 rounded-full bg-[#FFFFFF] dark:bg-[#1E1E1E] border border-black/10 dark:border-white/15 shadow-xl ${
                            isOutgoing ? 'right-0' : 'left-0'
                          }`}
                        >
                          {QUICK_REACTIONS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => {
                                onToggleReaction(msg.id, emoji);
                                setReactionPickerMsgId(null);
                              }}
                              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-lg"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Message Context Menu */}
                      {menuOpen && (
                        <div
                          role="menu"
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute top-8 z-30 w-52 rounded-xl bg-[#FFFFFF] dark:bg-[#1C1C1C] border border-black/10 dark:border-white/12 shadow-xl py-1 ${
                            isOutgoing ? 'right-0' : 'left-0'
                          }`}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setReplyTo(msg);
                              setEditingMsg(null);
                              setActiveMenuMsgId(null);
                              textareaRef.current?.focus();
                            }}
                            className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5"
                          >
                            <Reply className="w-4 h-4" />
                            <span>Trả lời</span>
                          </button>
                          {msg.body && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                copyMessageText(msg);
                                setActiveMenuMsgId(null);
                              }}
                              className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5"
                            >
                              <Copy className="w-4 h-4" />
                              <span>Sao chép</span>
                            </button>
                          )}
                          {isOutgoing && msg.body && msg.kind !== 'voice' && msg.kind !== 'call' && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setEditingMsg(msg);
                                setEditText(msg.body);
                                setReplyTo(null);
                                setActiveMenuMsgId(null);
                                textareaRef.current?.focus();
                              }}
                              className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5"
                            >
                              <Pencil className="w-4 h-4" />
                              <span>Chỉnh sửa</span>
                            </button>
                          )}
                          {conversation.type === 'group' &&
                            (conversation.myRole === 'owner' || conversation.myRole === 'admin') && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  onPinMessage(conversation.id, msg.id);
                                  setActiveMenuMsgId(null);
                                }}
                                className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5"
                              >
                                <Pin className="w-4 h-4" />
                                <span>Ghim tin nhắn</span>
                              </button>
                            )}
                          {isOutgoing && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setConfirmDeleteMsg(msg);
                                setActiveMenuMsgId(null);
                              }}
                              className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5"
                            >
                              <Trash2 className="w-4 h-4" />
                              <span>Thu hồi với mọi người</span>
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onDeleteMessage(msg.id, 'self');
                              setActiveMenuMsgId(null);
                            }}
                            className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-sm text-left text-[#595959] dark:text-[#B8B8B8] hover:bg-black/5 dark:hover:bg-white/5"
                          >
                            <EyeOff className="w-4 h-4" />
                            <span>Ẩn ở phía tôi</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Reactions Row */}
                    {msg.reactions.length > 0 && !msg.deletedForAllAt && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {msg.reactions.map((r) => (
                          <button
                            key={r.emoji}
                            type="button"
                            onClick={() => onToggleReaction(msg.id, r.emoji)}
                            className={`min-h-[28px] px-2 rounded-full text-xs flex items-center gap-1 border transition-colors ${
                              r.reactedByMe
                                ? 'bg-[#111111] text-white border-[#111111] dark:bg-[#F5F5F5] dark:text-[#0A0A0A] dark:border-[#F5F5F5]'
                                : 'bg-[#EFEFEF] text-[#111111] border-black/10 dark:bg-[#242424] dark:text-[#F5F5F5] dark:border-white/10'
                            }`}
                          >
                            <span>{r.emoji}</span>
                            <span className="tabular-nums font-medium">{r.count}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Copied Feedback */}
                    {copiedMsgId === msg.id && (
                      <span className="mt-1 text-[11px] font-medium text-[#595959] dark:text-[#B8B8B8]">
                        {vi.chat.copied}
                      </span>
                    )}

                    {/* Delivery / Read Status */}
                    {status && (isLastOutgoing || status === 'failed' || status === 'sending') && (
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-[#595959] dark:text-[#B8B8B8]">
                        {status === 'sending' && <span>{vi.chat.statusSending}</span>}
                        {status === 'sent' && (
                          <span className="inline-flex items-center gap-1">
                            <Check className="w-3 h-3" />
                            <span>{vi.chat.statusSent}</span>
                          </span>
                        )}
                        {status === 'read' && (
                          <span className="inline-flex items-center gap-1 font-medium text-[#111111] dark:text-[#F5F5F5]">
                            <CheckCheck className="w-3.5 h-3.5" />
                            <span>{vi.chat.statusRead}</span>
                          </span>
                        )}
                        {status === 'failed' && (
                          <button
                            type="button"
                            onClick={() => onRetryMessage(msg)}
                            className="inline-flex items-center gap-1 font-medium text-[#111111] dark:text-[#F5F5F5] underline"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{vi.chat.statusFailedRetry}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        )}
      </div>

      {/* Jump to latest messages button when reading older history */}
      {showNewMsgBtn && (
        <button
          type="button"
          onClick={() => {
            if (timelineRef.current) {
              timelineRef.current.scrollTo({
                top: timelineRef.current.scrollHeight,
                behavior: 'smooth',
              });
            }
            setShowNewMsgBtn(false);
          }}
          className="absolute right-4 bottom-24 z-20 min-h-[40px] px-3.5 rounded-full bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold shadow-lg flex items-center gap-1.5"
        >
          <ArrowDown className="w-3.5 h-3.5" />
          <span>{vi.chat.newMessagesJump}</span>
        </button>
      )}

      {/* Composer / Blocked Notice */}
      <footer className="shrink-0 bg-[#FFFFFF] dark:bg-[#0A0A0A] border-t border-black/8 dark:border-white/8 pb-safe z-20">
        {conversation.blockedByMe || conversation.blockedMe ? (
          <div className="px-4 py-3 text-center text-xs text-[#595959] dark:text-[#B8B8B8]">
            {conversation.blockedByMe ? vi.chat.blockedNotice : vi.chat.blockedByOtherNotice}
          </div>
        ) : (
          <div className="px-2.5 sm:px-4 py-2 space-y-2">
            {/* Voice Mic Permission / Error Notice */}
            {voiceRecorder.micError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#EFEFEF] dark:bg-[#1C1C1C] border border-black/15 dark:border-white/15 text-xs text-[#111111] dark:text-[#F5F5F5]"
              >
                <span className="leading-snug">{voiceRecorder.micError}</span>
                <button
                  type="button"
                  onClick={voiceRecorder.clearMicError}
                  aria-label="Đóng thông báo micro"
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Reply or Edit Context Banner */}
            {(replyTo || editingMsg) && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F7F7F7] dark:bg-[#171717] border border-black/8 dark:border-white/8">
                <div className="min-w-0">
                  <p className="text-xs font-semibold">
                    {editingMsg
                      ? vi.chat.editingMessage
                      : `${vi.chat.replyingTo} ${replyTo!.senderName}`}
                  </p>
                  <p className="text-xs text-[#595959] dark:text-[#B8B8B8] truncate">
                    {editingMsg
                      ? editingMsg.body
                      : replyTo!.body ||
                        (replyTo!.kind === 'image'
                          ? 'Ảnh'
                          : replyTo!.kind === 'voice' ||
                              (replyTo!.attachment && isAudioMimeType(replyTo!.attachment.mimeType))
                            ? 'Tin nhắn thoại'
                            : replyTo!.kind === 'call'
                              ? 'Cuộc gọi'
                              : replyTo!.attachment && isVideoMimeType(replyTo!.attachment.mimeType)
                                ? 'Video'
                                : 'Tệp đính kèm')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(null);
                    setEditingMsg(null);
                    setEditText('');
                  }}
                  aria-label="Hủy"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Attachment Preview Bar */}
            {pendingAttachment && voiceRecorder.stage === 'idle' && (
              <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-[#F7F7F7] dark:bg-[#171717] border border-black/8 dark:border-white/8">
                {pendingAttachment.previewUrl ? (
                  pendingAttachment.isVideo ? (
                    <video
                      src={pendingAttachment.previewUrl}
                      muted
                      playsInline
                      className="w-12 h-12 rounded-lg object-cover shrink-0 bg-black"
                    />
                  ) : (
                    <img
                      src={pendingAttachment.previewUrl}
                      alt={pendingAttachment.file.name}
                      className="w-12 h-12 rounded-lg object-cover shrink-0"
                    />
                  )
                ) : (
                  <div className="w-10 h-10 rounded-lg bg-[#EFEFEF] dark:bg-[#242424] flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium truncate">{pendingAttachment.file.name}</p>
                  <p className="text-[11px] text-[#595959] dark:text-[#B8B8B8] tabular-nums">
                    {formatFileSize(pendingAttachment.file.size)}
                    {pendingAttachment.status === 'uploading' && ` · Đang tải ${pendingAttachment.progress}%`}
                    {pendingAttachment.status === 'ready' && ' · Sẵn sàng gửi'}
                  </p>
                  {pendingAttachment.status === 'uploading' && (
                    <div className="mt-1 h-1 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[#111111] dark:bg-[#F5F5F5] transition-all"
                        style={{ width: `${pendingAttachment.progress}%` }}
                      />
                    </div>
                  )}
                  {pendingAttachment.status === 'error' && (
                    <button
                      type="button"
                      onClick={retryPendingUpload}
                      className="mt-0.5 text-xs font-medium underline"
                    >
                      {pendingAttachment.error || vi.chat.uploadFailedRetry}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={clearPendingAttachment}
                  aria-label="Xóa tệp đính kèm"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Active Voice Recording Bar */}
            {voiceRecorder.stage === 'recording' ? (
              <div
                role="region"
                aria-label="Đang ghi âm tin nhắn thoại"
                className="space-y-1.5"
              >
                {holdHintMode !== 'none' && (
                  <p className="text-[11px] text-center text-[#595959] dark:text-[#B8B8B8]">
                    {holdHintMode === 'cancel'
                      ? 'Thả tay để hủy bản ghi'
                      : holdHintMode === 'lock'
                        ? 'Thả tay để khóa ghi âm'
                        : `${vi.voice.holdCancelHint} · ${vi.voice.holdLockHint}`}
                  </p>
                )}
                <div className="flex items-center gap-2 px-2.5 py-2 rounded-2xl bg-[#EFEFEF] dark:bg-[#191919] border border-black/12 dark:border-white/12">
                  <button
                    type="button"
                    onClick={voiceRecorder.cancelRecording}
                    aria-label={vi.voice.cancelLabel}
                    className="min-h-[44px] px-3 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#0A0A0A] text-xs font-semibold text-[#111111] dark:text-[#F5F5F5] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                  >
                    {vi.voice.cancelLabel}
                  </button>

                  <div className="flex-1 min-w-0 flex items-center gap-2.5 px-1">
                    <span
                      className="w-2.5 h-2.5 rounded-full bg-[#111111] dark:bg-[#F5F5F5] animate-pulse shrink-0"
                      aria-hidden="true"
                    />
                    <span className="text-sm font-mono font-semibold tabular-nums text-[#111111] dark:text-[#F5F5F5] shrink-0">
                      {formatDurationSeconds(Math.floor(voiceRecorder.elapsedMs / 1000))}
                    </span>
                    <div
                      className="flex-1 min-w-0 h-7 flex items-center gap-[2px] overflow-hidden"
                      aria-hidden="true"
                    >
                      {voiceRecorder.liveWaveform.map((peak, i) => (
                        <span
                          key={i}
                          className="flex-1 min-w-[2px] rounded-full bg-[#111111]/75 dark:bg-[#F5F5F5]/75 transition-all duration-100"
                          style={{ height: `${Math.max(16, peak)}%` }}
                        />
                      ))}
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[#595959] dark:text-[#8E8E8E] shrink-0 hidden sm:inline">
                      {formatDurationSeconds(Math.floor(voiceRecorder.maxDurationMs / 1000))}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={voiceRecorder.stopRecording}
                    aria-label={vi.voice.stopLabel}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 active:scale-95 transition shrink-0"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>{vi.voice.stopLabel}</span>
                  </button>
                </div>
              </div>
            ) : voiceRecorder.stage === 'preview' ||
              voiceRecorder.stage === 'sending' ||
              voiceRecorder.stage === 'failed' ? (
              <div
                role="region"
                aria-label="Xem trước tin nhắn thoại"
                className="space-y-1.5"
              >
                {voiceRecorder.previewUrl && (
                  <audio
                    ref={previewAudioRef}
                    src={voiceRecorder.previewUrl}
                    preload="metadata"
                    onTimeUpdate={(e) => {
                      setPreviewProgressSec(e.currentTarget.currentTime || 0);
                    }}
                    onEnded={() => {
                      setPreviewPlaying(false);
                      setPreviewProgressSec(0);
                    }}
                    onPause={() => setPreviewPlaying(false)}
                    onPlay={() => setPreviewPlaying(true)}
                  />
                )}

                {voiceRecorder.limitReached && !voiceRecorder.sendError && (
                  <p className="text-[11px] text-[#595959] dark:text-[#B8B8B8] px-1">
                    {vi.voice.limitReachedNotice}
                  </p>
                )}

                {voiceRecorder.sendError && (
                  <p className="text-xs font-medium text-[#111111] dark:text-[#F5F5F5] px-1">
                    {voiceRecorder.sendError}
                  </p>
                )}

                <div className="flex items-center gap-2 px-2.5 py-2 rounded-2xl bg-[#EFEFEF] dark:bg-[#191919] border border-black/12 dark:border-white/12">
                  <button
                    type="button"
                    onClick={() => {
                      const audio = previewAudioRef.current;
                      if (!audio) return;
                      if (previewPlaying) {
                        audio.pause();
                      } else {
                        audio.play().catch(() => {});
                      }
                    }}
                    disabled={!voiceRecorder.previewUrl}
                    aria-label={previewPlaying ? vi.voice.pauseLabel : vi.voice.playLabel}
                    className="min-h-[44px] min-w-[44px] rounded-full bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] flex items-center justify-center shrink-0 hover:opacity-90"
                  >
                    {previewPlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-[2px] h-6">
                      {(voiceRecorder.previewWaveform.length > 0
                        ? voiceRecorder.previewWaveform
                        : Array.from({ length: 24 }, () => 35)
                      ).map((peak, idx, arr) => {
                        const totalSec = Math.max(0.5, voiceRecorder.previewDurationMs / 1000);
                        const pct = Math.min(1, previewProgressSec / totalSec);
                        const active = idx / arr.length <= pct;
                        return (
                          <span
                            key={idx}
                            className={`flex-1 min-w-[2px] rounded-full transition-colors ${
                              active
                                ? 'bg-[#111111] dark:bg-[#F5F5F5]'
                                : 'bg-black/20 dark:bg-white/25'
                            }`}
                            style={{ height: `${Math.max(16, peak)}%` }}
                          />
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#595959] dark:text-[#B8B8B8]">
                      <span>
                        {voiceRecorder.stage === 'sending'
                          ? `${vi.voice.sendingLabel} ${voiceRecorder.uploadProgress}%`
                          : formatDurationSeconds(
                              previewPlaying || previewProgressSec > 0
                                ? Math.round(previewProgressSec)
                                : Math.round(voiceRecorder.previewDurationMs / 1000)
                            )}
                      </span>
                      <span>
                        {formatDurationSeconds(Math.round(voiceRecorder.previewDurationMs / 1000))}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={voiceRecorder.cancelRecording}
                    disabled={voiceRecorder.stage === 'sending'}
                    aria-label={vi.voice.discardLabel}
                    title={vi.voice.discardLabel}
                    className="min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center text-[#595959] dark:text-[#B8B8B8] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => voiceRecorder.rerecord()}
                    disabled={voiceRecorder.stage === 'sending'}
                    aria-label={vi.voice.rerecordLabel}
                    title={vi.voice.rerecordLabel}
                    className="min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center text-[#595959] dark:text-[#B8B8B8] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40 shrink-0"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => voiceRecorder.sendPreview()}
                    disabled={voiceRecorder.stage === 'sending' || !isOnline}
                    aria-label={
                      voiceRecorder.stage === 'failed'
                        ? vi.voice.retrySend
                        : vi.voice.sendLabel
                    }
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 hover:opacity-90 active:scale-95 transition shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">
                      {voiceRecorder.stage === 'failed'
                        ? vi.voice.retrySend
                        : vi.voice.sendLabel}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              /* Main Idle / Typing Composer Row */
              <div className="space-y-1">
                <div className="flex items-end gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={Boolean(editingMsg) || !isOnline}
                    aria-label={vi.chat.attach}
                    title={vi.chat.uploadLimitHint}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[#595959] dark:text-[#B8B8B8] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40 shrink-0"
                  >
                    <Paperclip className="w-5 h-5" />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/x-m4v,.jpg,.jpeg,.png,.webp,.gif,.mp4,.mov,.webm,.m4v,.pdf,.txt,.csv,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleFileSelect(file);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />

                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={activeInputText}
                    onChange={(e) => handleComposerChange(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onCompositionStart={() => {
                      isComposingRef.current = true;
                    }}
                    onCompositionEnd={() => {
                      isComposingRef.current = false;
                    }}
                    placeholder={vi.chat.composerPlaceholder}
                    aria-label={vi.chat.composerPlaceholder}
                    className="flex-1 min-h-[44px] max-h-[132px] py-2.5 px-3.5 rounded-2xl bg-[#EFEFEF] dark:bg-[#191919] text-[16px] leading-[1.35] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#595959] dark:placeholder:text-[#8E8E8E] resize-none overflow-y-auto focus:outline-none focus:ring-1 focus:ring-[#111111] dark:focus:ring-[#F5F5F5]"
                  />

                  {editingMsg || pendingAttachment || draftText.trim().length > 0 ? (
                    <button
                      type="button"
                      onClick={handleSubmit}
                      disabled={!canSend}
                      aria-label={editingMsg ? 'Lưu chỉnh sửa' : vi.chat.send}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] disabled:opacity-30 hover:opacity-90 active:scale-95 transition shrink-0"
                    >
                      {editingMsg ? <Check className="w-5 h-5" /> : <Send className="w-4 h-4" />}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!isOnline || isCallMicActive}
                      aria-label={vi.voice.recordLabel}
                      title={`${vi.voice.recordLabel} (${vi.voice.maxDurationHint})`}
                      onPointerDown={(e) => {
                        if (e.button !== 0 && e.pointerType === 'mouse') return;
                        holdOriginRef.current = { x: e.clientX, y: e.clientY };
                        holdEngagedRef.current = false;
                        if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
                        holdTimerRef.current = window.setTimeout(() => {
                          holdEngagedRef.current = true;
                          setHoldHintMode('holding');
                          void voiceRecorder.requestStartRecording();
                        }, 340);
                      }}
                      onPointerMove={(e) => {
                        if (!holdEngagedRef.current || !holdOriginRef.current) return;
                        const dx = e.clientX - holdOriginRef.current.x;
                        const dy = e.clientY - holdOriginRef.current.y;
                        if (isVoiceHoldCancelGesture(dx)) {
                          setHoldHintMode('cancel');
                        } else if (isVoiceHoldLockGesture(dy)) {
                          setHoldHintMode('lock');
                          voiceRecorder.setIsLocked(true);
                        } else {
                          setHoldHintMode('holding');
                        }
                      }}
                      onPointerUp={() => {
                        if (holdTimerRef.current) {
                          window.clearTimeout(holdTimerRef.current);
                          holdTimerRef.current = null;
                        }
                        if (holdEngagedRef.current) {
                          if (holdHintMode === 'cancel') {
                            voiceRecorder.cancelRecording();
                          } else if (holdHintMode === 'holding' && !voiceRecorder.isLocked) {
                            voiceRecorder.stopRecording();
                          }
                          setHoldHintMode('none');
                        }
                      }}
                      onPointerCancel={() => {
                        if (holdTimerRef.current) {
                          window.clearTimeout(holdTimerRef.current);
                          holdTimerRef.current = null;
                        }
                        holdEngagedRef.current = false;
                        setHoldHintMode('none');
                      }}
                      onClick={() => {
                        if (holdEngagedRef.current) {
                          holdEngagedRef.current = false;
                          return;
                        }
                        void voiceRecorder.requestStartRecording();
                      }}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-[#EFEFEF] text-[#111111] dark:bg-[#191919] dark:text-[#F5F5F5] border border-black/10 dark:border-white/12 disabled:opacity-35 hover:bg-black/10 dark:hover:bg-white/15 active:scale-95 transition shrink-0"
                    >
                      <Mic className="w-5 h-5" />
                    </button>
                  )}
                </div>
                {!editingMsg && !pendingAttachment && draftText.trim().length === 0 && (
                  <p className="text-[11px] text-right text-[#595959] dark:text-[#8E8E8E] px-1">
                    {vi.voice.recordLabel} · {vi.voice.maxDurationHint}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </footer>

      <ConfirmDialog
        open={Boolean(confirmDeleteMsg)}
        title={vi.chat.deleteForAllTitle}
        description={vi.chat.deleteForAllDesc}
        confirmLabel={vi.chat.deleteConfirm}
        cancelLabel={vi.chat.cancel}
        destructive
        onCancel={() => setConfirmDeleteMsg(null)}
        onConfirm={async () => {
          if (confirmDeleteMsg) {
            await onDeleteMessage(confirmDeleteMsg.id, 'all');
            setConfirmDeleteMsg(null);
          }
        }}
      />

      <ConfirmDialog
        open={voiceRecorder.showMicExplainer}
        title={vi.voice.micExplainTitle}
        description={vi.voice.micExplainDesc}
        confirmLabel={vi.voice.micExplainAllow}
        cancelLabel={vi.voice.micExplainDeny}
        onCancel={voiceRecorder.dismissMicExplainer}
        onConfirm={() => {
          void voiceRecorder.confirmMicExplainerAndStart();
        }}
      />

      <ConfirmDialog
        open={confirmDiscardRecording}
        title={vi.voice.discardConfirmTitle}
        description={vi.voice.discardConfirmDesc}
        confirmLabel={vi.voice.discardConfirmLeave}
        cancelLabel={vi.voice.discardConfirmStay}
        destructive
        onCancel={() => setConfirmDiscardRecording(false)}
        onConfirm={() => {
          voiceRecorder.cancelRecording();
          setConfirmDiscardRecording(false);
          onBack?.();
        }}
      />

      <ImageViewer
        src={lightboxImage?.src ?? null}
        alt={lightboxImage?.alt ?? ''}
        onClose={() => setLightboxImage(null)}
      />
    </div>
  );
};
