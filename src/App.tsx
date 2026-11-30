import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User as FirebaseUser } from 'firebase/auth';
import { MessageCircle, RefreshCw, Settings, Users, WifiOff } from 'lucide-react';
import { AuthFlow } from './components/auth/AuthFlow';
import { CallOverlay } from './components/calls/CallOverlay';
import { MinimizedCallBar } from './components/calls/MinimizedCallBar';
import { ChatView } from './components/chat/ChatView';
import { ConversationDetails } from './components/chat/ConversationDetails';
import { ContactsView } from './components/contacts/ContactsView';
import { InboxPane } from './components/inbox/InboxPane';
import { JoyLogo } from './components/JoyLogo';
import { NewChatModal } from './components/modals/NewChatModal';
import { SettingsView } from './components/settings/SettingsView';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useWebRTCCall } from './hooks/useWebRTCCall';
import { vi } from './i18n/vi';
import { pauseAllVoicePlayback } from './lib/audioPlaybackBus';
import { auth } from './lib/firebase';
import {
  CloudActionError,
  editMessageInFirestore,
  getOrCreateDirectConversation,
  hideMessageForSelf,
  markConversationRead,
  recallMessageForAllInFirestore,
  sendMessageToFirestore,
  setTypingSignal,
  subscribeContacts,
  subscribeConversationMessages,
  subscribeConversations,
  subscribeHiddenMessageIds,
  subscribeMyProfile,
  subscribeTypingIndicators,
  toggleMessageReaction,
  updateConversationMemberSettings,
  updateGroupConversationInfo,
  updateMyProfile,
} from './lib/firestoreChat';
import { isAudioMimeType, mergePaginatedMessages } from './shared/validation';
import type {
  AttachmentInfo,
  AuthUser,
  CallMode,
  ChatMessage,
  ContactItem,
  ConversationPreview,
} from './types/chat';

function generateClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

type NavTab = 'messages' | 'contacts' | 'settings';

export default function App() {
  const isOnline = useOnlineStatus();
  const [authChecked, setAuthChecked] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('messages');
  const [conversations, setConversations] = useState<ConversationPreview[]>([]);
  const [visibleFromByConv, setVisibleFromByConv] = useState<Record<string, number>>({});
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messagesByConv, setMessagesByConv] = useState<Record<string, ChatMessage[]>>({});
  const [pendingByConv, setPendingByConv] = useState<Record<string, ChatMessage[]>>({});
  const [hasMoreByConv, setHasMoreByConv] = useState<Record<string, boolean>>({});
  const [limitByConv, setLimitByConv] = useState<Record<string, number>>({});
  const [loadingConvId, setLoadingConvId] = useState<string | null>(null);
  const [loadingOlderConvId, setLoadingOlderConvId] = useState<string | null>(null);
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [hiddenMessageIds, setHiddenMessageIds] = useState<Set<string>>(() => new Set());
  const [typingByConv, setTypingByConv] = useState<Record<string, Record<string, string>>>({});
  const [localDrafts, setLocalDrafts] = useState<Record<string, string>>({});
  const [inboxScrollTop, setInboxScrollTop] = useState(0);

  const [newChatOpen, setNewChatOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [permissionBanner, setPermissionBanner] = useState('');
  const [callInterruptNonce, setCallInterruptNonce] = useState(0);
  const [isVoiceRecording, setIsVoiceRecording] = useState(false);

  // PWA update state
  const [needUpdate, setNeedUpdate] = useState(false);
  const updateSWRef = useRef<((reload?: boolean) => Promise<void>) | null>(null);

  const selectedConvIdRef = useRef<string | null>(null);
  selectedConvIdRef.current = selectedConvId;

  const userRef = useRef<AuthUser | null>(null);
  userRef.current = user;

  const messagesByConvRef = useRef<Record<string, ChatMessage[]>>({});
  messagesByConvRef.current = messagesByConv;

  const isVoiceRecordingRef = useRef(false);
  isVoiceRecordingRef.current = isVoiceRecording;

  const handleIncomingCallArrived = useCallback(() => {
    pauseAllVoicePlayback();
    setCallInterruptNonce((n) => n + 1);
  }, []);

  const call = useWebRTCCall({
    currentUser: user,
    conversations,
    onIncomingCallArrived: handleIncomingCallArrived,
  });

  const handleStartCall = useCallback(
    async (conv: ConversationPreview, mode: CallMode) => {
      pauseAllVoicePlayback();
      setCallInterruptNonce((n) => n + 1);
      await call.startCall(conv, mode);
    },
    [call.startCall]
  );

  // Warn if leaving tab while actively recording an unsent voice message
  useEffect(() => {
    if (!isVoiceRecording) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isVoiceRecording]);

  useEffect(() => {
    const onSwUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      updateSWRef.current = detail?.updateSW ?? null;
      setNeedUpdate(true);
    };
    window.addEventListener('joy:sw-update', onSwUpdate);
    return () => window.removeEventListener('joy:sw-update', onSwUpdate);
  }, []);

  const clearAllPrivateState = useCallback(() => {
    setUser(null);
    setConversations([]);
    setVisibleFromByConv({});
    setSelectedConvId(null);
    setMessagesByConv({});
    setPendingByConv({});
    setHasMoreByConv({});
    setLimitByConv({});
    setContacts([]);
    setHiddenMessageIds(new Set());
    setTypingByConv({});
    setLocalDrafts({});
    setInboxScrollTop(0);
    setNewChatOpen(false);
    setDetailsOpen(false);
    setActiveTab('messages');
    setPermissionBanner('');

    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith('joy_drafts_')) {
          localStorage.removeItem(key);
        }
      }
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
    } catch {
      // ignore
    }
  }, []);

  // Firebase Auth & Profile subscription
  useEffect(() => {
    let profileUnsub: (() => void) | null = null;
    const authUnsub = onAuthStateChanged(auth, (fbUser) => {
      if (profileUnsub) {
        profileUnsub();
        profileUnsub = null;
      }

      setFirebaseUser(fbUser);
      if (!fbUser) {
        setNeedsOnboarding(false);
        clearAllPrivateState();
        setAuthChecked(true);
        return;
      }

      setAuthChecked(false);
      profileUnsub = subscribeMyProfile(fbUser.uid, (prof) => {
        if (!prof) {
          setUser(null);
          setNeedsOnboarding(true);
        } else {
          setUser(prof);
          setNeedsOnboarding(false);
          try {
            const savedDrafts = localStorage.getItem(`joy_drafts_${prof.id}`);
            if (savedDrafts) setLocalDrafts(JSON.parse(savedDrafts));
          } catch {
            // ignore
          }
          if (window.location.hash.startsWith('#chat-')) {
            const cid = window.location.hash.slice('#chat-'.length);
            if (cid) setSelectedConvId(cid);
          }
        }
        setAuthChecked(true);
      });
    });

    return () => {
      authUnsub();
      if (profileUnsub) profileUnsub();
    };
  }, [clearAllPrivateState]);

  // Browser Back button handling for mobile inbox <-> chat navigation
  useEffect(() => {
    const onPopState = () => {
      if (!userRef.current) {
        setSelectedConvId(null);
        return;
      }
      const hash = window.location.hash;
      if (hash.startsWith('#chat-')) {
        const cid = hash.slice('#chat-'.length);
        setSelectedConvId(cid || null);
      } else {
        setSelectedConvId(null);
        setDetailsOpen(false);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Subscribe to conversations, contacts, and hidden messages when authenticated with profile
  useEffect(() => {
    if (!user) return;
    const unsubConvs = subscribeConversations(user.id, (nextConvs, visibleMap) => {
      setConversations(nextConvs);
      setVisibleFromByConv(visibleMap);

      setLocalDrafts((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const c of nextConvs) {
          if (c.draftText && next[c.id] === undefined) {
            next[c.id] = c.draftText;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    });

    const unsubContacts = subscribeContacts(user.id, setContacts);
    const unsubHidden = subscribeHiddenMessageIds(user.id, setHiddenMessageIds);

    return () => {
      unsubConvs();
      unsubContacts();
      unsubHidden();
    };
  }, [user?.id]);

  // Presence heartbeat when user enables online status
  useEffect(() => {
    if (!user || !user.showOnlineStatus) return;
    const ping = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        updateMyProfile(user.id, { touchLastSeen: true }).catch(() => {});
      }
    };
    ping();
    const interval = window.setInterval(ping, 60_000);
    return () => window.clearInterval(interval);
  }, [user?.id, user?.showOnlineStatus]);

  // Subscribe to messages + reactions + typing for the active conversation
  const activeVisibleFrom = selectedConvId ? visibleFromByConv[selectedConvId] ?? 0 : 0;
  const activeLimit = selectedConvId ? limitByConv[selectedConvId] ?? 50 : 50;

  useEffect(() => {
    if (!user || !selectedConvId) return;
    const convExists = conversations.some((c) => c.id === selectedConvId);
    if (!convExists && conversations.length > 0) {
      // Wait briefly or handle removed conversation
    }

    setLoadingConvId(selectedConvId);
    let firstSnapshot = true;

    const unsubMsgs = subscribeConversationMessages({
      conversationId: selectedConvId,
      myUid: user.id,
      visibleFromSeq: activeVisibleFrom,
      limitCount: activeLimit,
      hiddenMessageIds,
      onChange: (msgs, hasMore) => {
        setMessagesByConv((prev) => ({
          ...prev,
          [selectedConvId]: msgs,
        }));
        setHasMoreByConv((prev) => ({ ...prev, [selectedConvId]: hasMore }));
        if (firstSnapshot) {
          firstSnapshot = false;
          setLoadingConvId((cur) => (cur === selectedConvId ? null : cur));
          setLoadingOlderConvId((cur) => (cur === selectedConvId ? null : cur));
        }
      },
      onPermissionDenied: () => {
        setSelectedConvId(null);
        setDetailsOpen(false);
        setPermissionBanner(vi.chat.permissionError);
        setLoadingConvId(null);
      },
    });

    const unsubTyping = subscribeTypingIndicators(selectedConvId, user.id, (typingMap) => {
      setTypingByConv((prev) => ({
        ...prev,
        [selectedConvId]: typingMap,
      }));
    });

    return () => {
      unsubMsgs();
      unsubTyping();
    };
  }, [user?.id, selectedConvId, activeVisibleFrom, activeLimit, hiddenMessageIds]);

  const handleSelectConversation = useCallback(async (conversationId: string) => {
    setPermissionBanner('');
    setSelectedConvId(conversationId);
    setActiveTab('messages');
    setDetailsOpen(false);
    if (window.location.hash !== `#chat-${conversationId}`) {
      window.history.pushState({ convId: conversationId }, '', `#chat-${conversationId}`);
    }
  }, []);

  const handleBackToInbox = useCallback(() => {
    setSelectedConvId(null);
    setDetailsOpen(false);
    if (window.location.hash.startsWith('#chat-')) {
      window.history.back();
    }
  }, []);

  const handleStartDirectChat = async (targetUserId: string) => {
    if (!user) return;
    const convId = await getOrCreateDirectConversation(user.id, targetUserId);
    await handleSelectConversation(convId);
  };

  const handleLoadOlder = async () => {
    if (!selectedConvId || loadingOlderConvId) return;
    setLoadingOlderConvId(selectedConvId);
    setLimitByConv((prev) => ({
      ...prev,
      [selectedConvId]: (prev[selectedConvId] ?? 50) + 40,
    }));
  };

  const dispatchMessageSend = async (
    optimistic: ChatMessage,
    attachment?: AttachmentInfo | null,
    rethrowOnError = false
  ) => {
    if (!user) return;
    try {
      await sendMessageToFirestore({
        conversationId: optimistic.conversationId,
        myProfile: user,
        clientMessageId: optimistic.clientMessageId,
        body: optimistic.body,
        replyTo: optimistic.replyTo,
        attachment: attachment ?? null,
      });
      setPendingByConv((prev) => ({
        ...prev,
        [optimistic.conversationId]: (prev[optimistic.conversationId] ?? []).filter(
          (m) => m.clientMessageId !== optimistic.clientMessageId
        ),
      }));
    } catch (err) {
      if (rethrowOnError) {
        setPendingByConv((prev) => ({
          ...prev,
          [optimistic.conversationId]: (prev[optimistic.conversationId] ?? []).filter(
            (m) => m.clientMessageId !== optimistic.clientMessageId
          ),
        }));
        throw err;
      }
      const reason =
        err instanceof CloudActionError ? err.message : !navigator.onLine ? 'Ngoại tuyến' : 'Không thể gửi';
      setPendingByConv((prev) => ({
        ...prev,
        [optimistic.conversationId]: (prev[optimistic.conversationId] ?? []).map((m) =>
          m.clientMessageId === optimistic.clientMessageId
            ? { ...m, pendingState: 'failed', localError: reason }
            : m
        ),
      }));
    }
  };

  const handleSendMessage = async (params: {
    conversationId: string;
    body: string;
    replyToMessageId?: string | null;
    attachment?: AttachmentInfo | null;
    clientMessageId?: string;
  }) => {
    if (!user) return;
    const clientMessageId = params.clientMessageId || generateClientId();
    const isVoice = Boolean(params.attachment && isAudioMimeType(params.attachment.mimeType));
    const convMsgs = [
      ...(messagesByConv[params.conversationId] ?? []),
      ...(pendingByConv[params.conversationId] ?? []),
    ];
    const replyTarget = params.replyToMessageId
      ? convMsgs.find((m) => m.id === params.replyToMessageId)
      : undefined;

    const optimistic: ChatMessage = {
      id: `temp-${clientMessageId}`,
      conversationId: params.conversationId,
      seq: 0,
      senderId: user.id,
      senderName: user.displayName,
      senderUsername: user.username,
      senderAvatarUrl: user.avatarUrl,
      clientMessageId,
      kind: params.attachment
        ? params.attachment.isImage
          ? 'image'
          : isVoice
            ? 'voice'
            : 'file'
        : 'text',
      body: params.body.trim(),
      replyTo: replyTarget
        ? {
            id: replyTarget.id,
            senderId: replyTarget.senderId,
            senderName: replyTarget.senderName,
            kind: replyTarget.kind,
            body: replyTarget.body,
            deletedForAll: Boolean(replyTarget.deletedForAllAt),
          }
        : null,
      attachment: params.attachment ?? null,
      reactions: [],
      editedAt: null,
      deletedForAllAt: null,
      createdAt: Date.now(),
      pendingState: 'sending',
    };

    setPendingByConv((prev) => ({
      ...prev,
      [params.conversationId]: [...(prev[params.conversationId] ?? []), optimistic],
    }));

    await dispatchMessageSend(optimistic, params.attachment ?? null, isVoice);
  };

  const handleRetryMessage = async (msg: ChatMessage) => {
    setPendingByConv((prev) => ({
      ...prev,
      [msg.conversationId]: (prev[msg.conversationId] ?? []).map((m) =>
        m.clientMessageId === msg.clientMessageId ? { ...m, pendingState: 'sending' } : m
      ),
    }));
    await dispatchMessageSend(msg, msg.attachment ?? null);
  };

  const handleEditMessage = async (messageId: string, body: string) => {
    if (!selectedConvId) return;
    await editMessageInFirestore(selectedConvId, messageId, body);
  };

  const handleDeleteMessage = async (messageId: string, scope: 'all' | 'self') => {
    if (!user || !selectedConvId) return;
    if (scope === 'self') {
      await hideMessageForSelf(user.id, messageId);
    } else {
      await recallMessageForAllInFirestore(selectedConvId, messageId);
    }
  };

  const handleToggleReaction = async (messageId: string, emoji: string) => {
    if (!user || !selectedConvId) return;
    await toggleMessageReaction(selectedConvId, messageId, user.id, emoji);
  };

  const handlePinMessage = async (conversationId: string, messageId: string | null) => {
    const msgs = messagesByConvRef.current[conversationId] ?? [];
    const target = messageId ? msgs.find((m) => m.id === messageId) : undefined;
    await updateGroupConversationInfo(conversationId, {
      pinnedMessage: target
        ? {
            id: target.id,
            senderId: target.senderId,
            senderName: target.senderName,
            kind: target.kind,
            body: target.body.slice(0, 300),
            deletedForAll: Boolean(target.deletedForAllAt),
          }
        : null,
    });
  };

  const handleToggleConvSetting = async (
    conversationId: string,
    patch: { isPinned?: boolean; isMuted?: boolean; isArchived?: boolean }
  ) => {
    if (!user) return;
    await updateConversationMemberSettings(conversationId, user.id, patch);
  };

  const draftSyncTimerRef = useRef<number | null>(null);
  const handleDraftChange = useCallback((conversationId: string, text: string) => {
    setLocalDrafts((prev) => {
      const next = { ...prev, [conversationId]: text };
      if (userRef.current) {
        try {
          localStorage.setItem(`joy_drafts_${userRef.current.id}`, JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      return next;
    });

    if (draftSyncTimerRef.current) window.clearTimeout(draftSyncTimerRef.current);
    draftSyncTimerRef.current = window.setTimeout(() => {
      if (!userRef.current || !navigator.onLine) return;
      updateConversationMemberSettings(conversationId, userRef.current.id, {
        draftText: text,
      }).catch(() => {});
    }, 700);
  }, []);

  const handleTypingSignal = useCallback((conversationId: string, isTyping: boolean) => {
    if (!userRef.current || !navigator.onLine) return;
    void setTypingSignal(conversationId, userRef.current.id, isTyping);
  }, []);

  const lastReadSentRef = useRef<Record<string, number>>({});
  const handleMarkRead = useCallback((conversationId: string, seq: number) => {
    if (seq <= 0 || !userRef.current) return;
    const prevSent = lastReadSentRef.current[conversationId] ?? 0;
    if (seq <= prevSent) return;
    lastReadSentRef.current[conversationId] = seq;
    void markConversationRead(conversationId, userRef.current.id, seq).catch(() => {});
  }, []);

  const handleLogout = async () => {
    pauseAllVoicePlayback();
    await call.cleanupForLogout().catch(() => {});
    if (selectedConvId && user && localDrafts[selectedConvId] !== undefined) {
      await updateConversationMemberSettings(selectedConvId, user.id, {
        draftText: localDrafts[selectedConvId],
      }).catch(() => {});
    }
    await signOut(auth);
    clearAllPrivateState();
  };

  const handleUpdateApp = async () => {
    if (selectedConvId && user && localDrafts[selectedConvId] !== undefined) {
      await updateConversationMemberSettings(selectedConvId, user.id, {
        draftText: localDrafts[selectedConvId],
      }).catch(() => {});
    }
    if (updateSWRef.current) {
      await updateSWRef.current(true);
    } else {
      window.location.reload();
    }
  };

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.id === selectedConvId) ?? null,
    [conversations, selectedConvId]
  );

  const mergedSelectedMessages = useMemo(() => {
    if (!selectedConversation) return [];
    const synced = messagesByConv[selectedConversation.id] ?? [];
    const pending = (pendingByConv[selectedConversation.id] ?? []).filter(
      (p) => !synced.some((s) => s.clientMessageId === p.clientMessageId)
    );
    return mergePaginatedMessages(synced, pending);
  }, [selectedConversation, messagesByConv, pendingByConv]);

  const totalUnread = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.isArchived ? 0 : c.unreadCount), 0),
    [conversations]
  );

  if (!authChecked) {
    return (
      <div className="h-[100dvh] w-full flex flex-col items-center justify-center bg-[#FFFFFF] dark:bg-[#0A0A0A]">
        <JoyLogo size={48} />
      </div>
    );
  }

  if (!user || needsOnboarding) {
    return (
      <>
        {!isOnline && (
          <div
            role="status"
            className="fixed top-0 inset-x-0 z-50 py-1.5 px-4 bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-medium text-center flex items-center justify-center gap-2"
          >
            <WifiOff className="w-3.5 h-3.5" />
            <span>{vi.connectivity.offline}</span>
          </div>
        )}
        <AuthFlow
          firebaseUser={firebaseUser}
          needsOnboarding={needsOnboarding}
          onProfileCreated={(created) => {
            setUser(created);
            setNeedsOnboarding(false);
          }}
        />
      </>
    );
  }

  const activeTypingNames = selectedConversation
    ? Object.values(typingByConv[selectedConversation.id] ?? {})
    : [];

  const typingListByConv: Record<string, string[]> = {};
  for (const [cid, map] of Object.entries(typingByConv)) {
    typingListByConv[cid] = Object.values(map);
  }

  const showMobileChat = Boolean(selectedConversation);

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#FFFFFF] dark:bg-[#0A0A0A] text-[#111111] dark:text-[#F5F5F5] overflow-hidden">
      {/* Offline / Update / Permission Top Banner */}
      {(!isOnline || needUpdate || permissionBanner) && (
        <div
          role="status"
          aria-live="polite"
          className="shrink-0 px-4 py-1.5 bg-[#171717] text-white dark:bg-[#E5E5E5] dark:text-[#0A0A0A] text-xs font-medium flex items-center justify-between gap-3 z-50"
        >
          <span className="inline-flex items-center gap-2 truncate">
            {!isOnline ? (
              <>
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
                <span>{vi.connectivity.offline}</span>
              </>
            ) : permissionBanner ? (
              <span>{permissionBanner}</span>
            ) : (
              <span>{vi.settings.updateAvailable}</span>
            )}
          </span>
          {needUpdate && isOnline && (
            <button
              type="button"
              onClick={handleUpdateApp}
              className="px-2.5 py-1 rounded-lg bg-white text-[#111111] dark:bg-[#111111] dark:text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{vi.settings.updateBtn}</span>
            </button>
          )}
          {permissionBanner && (
            <button
              type="button"
              onClick={() => setPermissionBanner('')}
              className="text-[11px] underline shrink-0"
            >
              Đóng
            </button>
          )}
        </div>
      )}

      {/* Compact Active Call Bar when minimized */}
      {call.activeCall && call.isMinimized && (
        <MinimizedCallBar
          activeCall={call.activeCall}
          peerInfo={call.peerInfo}
          isCaller={call.isCaller}
          isReconnecting={call.isReconnecting}
          durationSec={call.durationSec}
          isMicMuted={call.isMicMuted}
          onExpand={() => call.setMinimized(false)}
          onToggleMute={call.toggleMuteMic}
          onEndCall={() => {
            void call.cancelOrEndCall();
          }}
        />
      )}

      {/* Main Responsive Layout */}
      <div className="flex-1 min-h-0 flex">
        {/* Left Sidebar */}
        <div
          className={`${
            showMobileChat ? 'hidden md:flex' : 'flex'
          } w-full md:w-80 lg:w-[348px] shrink-0 flex-col border-r border-black/8 dark:border-white/8 min-h-0`}
        >
          <div className="flex-1 min-h-0 overflow-hidden">
            {activeTab === 'messages' && (
              <InboxPane
                currentUserId={user.id}
                conversations={conversations}
                selectedConversationId={selectedConvId}
                typingByConv={typingListByConv}
                localDrafts={localDrafts}
                scrollPosition={inboxScrollTop}
                onSaveScrollPosition={setInboxScrollTop}
                onSelectConversation={handleSelectConversation}
                onOpenNewChat={() => setNewChatOpen(true)}
                onToggleSetting={handleToggleConvSetting}
              />
            )}
            {activeTab === 'contacts' && (
              <ContactsView
                currentUserId={user.id}
                contacts={contacts}
                onStartDirectChat={handleStartDirectChat}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsView
                user={user}
                needUpdate={needUpdate}
                onUpdateApp={handleUpdateApp}
                onUserUpdated={setUser}
                onLogout={handleLogout}
              />
            )}
          </div>

          {/* Bottom Navigation Bar */}
          <nav
            aria-label="Điều hướng chính"
            className="shrink-0 h-14 grid grid-cols-3 border-t border-black/8 dark:border-white/8 bg-[#FFFFFF] dark:bg-[#0A0A0A] pb-safe"
          >
            <button
              type="button"
              onClick={() => setActiveTab('messages')}
              aria-current={activeTab === 'messages' ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                activeTab === 'messages'
                  ? 'text-[#111111] dark:text-[#F5F5F5]'
                  : 'text-[#595959] dark:text-[#8E8E8E]'
              }`}
            >
              <div className="relative">
                <MessageCircle
                  className="w-5 h-5"
                  strokeWidth={activeTab === 'messages' ? 2.4 : 1.8}
                />
                {totalUnread > 0 && (
                  <span className="absolute -top-1 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {totalUnread > 99 ? '99+' : totalUnread}
                  </span>
                )}
              </div>
              <span>{vi.nav.messages}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('contacts')}
              aria-current={activeTab === 'contacts' ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                activeTab === 'contacts'
                  ? 'text-[#111111] dark:text-[#F5F5F5]'
                  : 'text-[#595959] dark:text-[#8E8E8E]'
              }`}
            >
              <Users className="w-5 h-5" strokeWidth={activeTab === 'contacts' ? 2.4 : 1.8} />
              <span>{vi.nav.contacts}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              aria-current={activeTab === 'settings' ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                activeTab === 'settings'
                  ? 'text-[#111111] dark:text-[#F5F5F5]'
                  : 'text-[#595959] dark:text-[#8E8E8E]'
              }`}
            >
              <Settings className="w-5 h-5" strokeWidth={activeTab === 'settings' ? 2.4 : 1.8} />
              <span>{vi.nav.settings}</span>
            </button>
          </nav>
        </div>

        {/* Right Pane */}
        <main
          className={`${
            showMobileChat ? 'flex' : 'hidden md:flex'
          } flex-1 min-w-0 min-h-0 bg-[#FFFFFF] dark:bg-[#101010]`}
        >
          {selectedConversation ? (
            <>
              <div className="flex-1 min-w-0 min-h-0">
                <ChatView
                  currentUserId={user.id}
                  conversation={selectedConversation}
                  messages={mergedSelectedMessages}
                  hasMoreOlder={Boolean(hasMoreByConv[selectedConversation.id])}
                  loadingMessages={loadingConvId === selectedConversation.id}
                  loadingOlder={loadingOlderConvId === selectedConversation.id}
                  typingNames={activeTypingNames}
                  draftText={
                    localDrafts[selectedConversation.id] ?? selectedConversation.draftText ?? ''
                  }
                  isOnline={isOnline}
                  isCallMicActive={call.isMicCapturedByCall}
                  callInterruptNonce={callInterruptNonce}
                  onDraftChange={handleDraftChange}
                  onBack={handleBackToInbox}
                  onOpenDetails={() => setDetailsOpen((v) => !v)}
                  onStartCall={(conv, mode) => {
                    void handleStartCall(conv, mode);
                  }}
                  onLoadOlder={handleLoadOlder}
                  onSendMessage={handleSendMessage}
                  onRetryMessage={handleRetryMessage}
                  onEditMessage={handleEditMessage}
                  onDeleteMessage={handleDeleteMessage}
                  onToggleReaction={handleToggleReaction}
                  onPinMessage={handlePinMessage}
                  onTypingSignal={handleTypingSignal}
                  onMarkRead={handleMarkRead}
                  onRecordingStateChange={setIsVoiceRecording}
                />
              </div>

              <ConversationDetails
                open={detailsOpen}
                currentUser={user}
                conversation={selectedConversation}
                contacts={contacts}
                onClose={() => setDetailsOpen(false)}
                onConversationRemoved={(cid) => {
                  setConversations((prev) => prev.filter((c) => c.id !== cid));
                  setSelectedConvId(null);
                  setDetailsOpen(false);
                }}
                onToggleSetting={handleToggleConvSetting}
              />
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <JoyLogo size={52} />
              <p className="mt-4 text-base font-medium text-[#111111] dark:text-[#F5F5F5]">
                {vi.inbox.selectConversation}
              </p>
              <p className="mt-1.5 text-sm text-[#595959] dark:text-[#B8B8B8] max-w-xs">
                {vi.inbox.selectConversationHint}
              </p>
              <button
                type="button"
                onClick={() => setNewChatOpen(true)}
                className="mt-5 min-h-[44px] px-4 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold hover:opacity-90"
              >
                {vi.lookup.title}
              </button>
            </div>
          )}
        </main>
      </div>

      <NewChatModal
        open={newChatOpen}
        currentUser={user}
        contacts={contacts}
        onClose={() => setNewChatOpen(false)}
        onStartDirectChat={handleStartDirectChat}
        onGroupCreated={async (convId) => {
          await handleSelectConversation(convId);
        }}
      />

      <CallOverlay call={call} />
    </div>
  );
}
