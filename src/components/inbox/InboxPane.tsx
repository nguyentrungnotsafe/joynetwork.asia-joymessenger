import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  MoreHorizontal,
  Pin,
  PinOff,
  Search,
  SquarePen,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { vi } from '../../i18n/vi';
import { formatRelativeInboxTime } from '../../shared/validation';
import type { ConversationPreview } from '../../types/chat';
import { Avatar } from '../Avatar';

interface InboxPaneProps {
  currentUserId: string;
  conversations: ConversationPreview[];
  selectedConversationId: string | null;
  typingByConv: Record<string, string[]>;
  localDrafts: Record<string, string>;
  scrollPosition: number;
  onSaveScrollPosition: (top: number) => void;
  onSelectConversation: (conversationId: string) => void;
  onOpenNewChat: () => void;
  onToggleSetting: (conversationId: string, patch: { isPinned?: boolean; isMuted?: boolean; isArchived?: boolean }) => void;
}

export const InboxPane: React.FC<InboxPaneProps> = ({
  currentUserId,
  conversations,
  selectedConversationId,
  typingByConv,
  localDrafts,
  scrollPosition,
  onSaveScrollPosition,
  onSelectConversation,
  onOpenNewChat,
  onToggleSetting,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [openMenuConvId, setOpenMenuConvId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (listRef.current && scrollPosition > 0) {
      listRef.current.scrollTop = scrollPosition;
    }
  }, [scrollPosition]);

  useEffect(() => {
    if (!openMenuConvId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuConvId(null);
    };
    const onClick = () => setOpenMenuConvId(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, [openMenuConvId]);

  const archivedCount = useMemo(
    () => conversations.filter((c) => c.isArchived).length,
    [conversations]
  );

  const visibleConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().replace(/^@+/, '');
    const pool = q
      ? conversations.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            (c.username && c.username.toLowerCase().includes(q))
        )
      : conversations.filter((c) => (showArchived ? c.isArchived : !c.isArchived));
    return pool;
  }, [conversations, searchQuery, showArchived]);

  const formatPreviewLine = (conv: ConversationPreview): { text: string; isDraft: boolean } => {
    const typingUsers = typingByConv[conv.id];
    if (typingUsers && typingUsers.length > 0) {
      return {
        text:
          conv.type === 'group'
            ? `${typingUsers[0]} đang nhập…`
            : 'Đang nhập…',
        isDraft: false,
      };
    }

    const draft = (localDrafts[conv.id] ?? conv.draftText ?? '').trim();
    if (draft && conv.id !== selectedConversationId) {
      return { text: draft, isDraft: true };
    }

    const lm = conv.lastMessage;
    if (!lm) {
      return { text: 'Chưa có tin nhắn nào', isDraft: false };
    }
    if (lm.deletedForAll) {
      return { text: vi.inbox.recalledMessage, isDraft: false };
    }

    let content = lm.body;
    if (lm.kind === 'image') {
      content = lm.body ? `Ảnh: ${lm.body}` : vi.inbox.sentPhoto;
    } else if (lm.kind === 'voice') {
      content = lm.body || vi.inbox.sentVoice;
    } else if (lm.kind === 'call') {
      content = lm.body || vi.calls.voiceCallTitle;
    } else if (lm.kind === 'file') {
      content = lm.body ? `Tệp: ${lm.body}` : vi.inbox.sentFile;
    }

    if (lm.kind === 'system' || lm.kind === 'call') {
      return { text: content, isDraft: false };
    }

    if (lm.senderId === currentUserId) {
      return { text: `${vi.inbox.youPrefix}${content}`, isDraft: false };
    }
    if (conv.type === 'group') {
      return { text: `${lm.senderName}: ${content}`, isDraft: false };
    }
    return { text: content, isDraft: false };
  };

  return (
    <div className="flex flex-col h-full bg-[#FFFFFF] dark:bg-[#0A0A0A]">
      {/* Header */}
      <header className="shrink-0 px-4 pt-3 pb-2 flex items-center justify-between gap-2 pt-safe">
        <div className="flex items-center gap-2 min-w-0">
          {showArchived ? (
            <button
              type="button"
              onClick={() => setShowArchived(false)}
              aria-label={vi.inbox.backToInbox}
              className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          ) : null}
          <h1 className="text-xl font-bold tracking-tight truncate">
            {showArchived ? vi.inbox.archived : vi.appName}
          </h1>
        </div>

        <button
          type="button"
          onClick={onOpenNewChat}
          aria-label={vi.lookup.title}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#111111] dark:text-[#F5F5F5] transition-colors"
        >
          <SquarePen className="w-5 h-5" />
        </button>
      </header>

      {/* Search bar */}
      <div className="shrink-0 px-4 pb-3 border-b border-black/8 dark:border-white/8">
        <div className="relative">
          <Search
            className="w-4 h-4 text-[#595959] dark:text-[#B8B8B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={vi.inbox.searchPlaceholder}
            aria-label={vi.inbox.searchPlaceholder}
            className="w-full min-h-[42px] pl-10 pr-9 rounded-xl bg-[#EFEFEF] dark:bg-[#171717] text-[15px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#595959] dark:placeholder:text-[#8E8E8E] focus:outline-none focus:ring-1 focus:ring-[#111111] dark:focus:ring-[#F5F5F5]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Xóa tìm kiếm"
              className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-[#595959] dark:text-[#B8B8B8]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Conversation List */}
      <div
        ref={listRef}
        onScroll={(e) => onSaveScrollPosition(e.currentTarget.scrollTop)}
        className="flex-1 overflow-y-auto overscroll-contain"
      >
        {/* Archived Entry Row */}
        {!showArchived && !searchQuery && archivedCount > 0 && (
          <button
            type="button"
            onClick={() => setShowArchived(true)}
            className="w-full px-4 py-3 flex items-center justify-between border-b border-black/6 dark:border-white/6 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors text-left"
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-full bg-[#EFEFEF] dark:bg-[#1C1C1C] flex items-center justify-center">
                <Archive className="w-5 h-5 text-[#595959] dark:text-[#B8B8B8]" />
              </div>
              <span className="text-[15px] font-medium">{vi.inbox.archived}</span>
            </div>
            <span className="text-xs font-medium text-[#595959] dark:text-[#B8B8B8] tabular-nums">
              {archivedCount}
            </span>
          </button>
        )}

        {conversations.length === 0 ? (
          <div className="px-6 py-16 flex flex-col items-center text-center">
            <p className="text-[15px] text-[#595959] dark:text-[#B8B8B8]">
              {vi.inbox.emptyTitle}
            </p>
            <button
              type="button"
              onClick={onOpenNewChat}
              className="mt-5 min-h-[46px] px-5 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold hover:opacity-90 active:scale-[0.98] transition"
            >
              {vi.inbox.emptyAction}
            </button>
          </div>
        ) : visibleConversations.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-[#595959] dark:text-[#B8B8B8]">
            {searchQuery ? vi.inbox.noSearchResults : 'Không có cuộc trò chuyện nào trong mục này.'}
          </div>
        ) : (
          <ul role="list" className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            {visibleConversations.map((conv) => {
              const isSelected = conv.id === selectedConversationId;
              const preview = formatPreviewLine(conv);
              const menuOpen = openMenuConvId === conv.id;

              return (
                <li key={conv.id} className="relative group">
                  <div
                    className={`flex items-center gap-3 px-4 py-3 transition-colors ${
                      isSelected
                        ? 'bg-[#EFEFEF] dark:bg-[#1A1A1A]'
                        : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectConversation(conv.id)}
                      className="flex-1 min-w-0 flex items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:focus-visible:outline-[#F5F5F5] rounded-lg"
                    >
                      <Avatar
                        name={conv.title}
                        src={conv.avatarUrl}
                        size="md"
                        isGroup={conv.type === 'group'}
                        isOnline={conv.type === 'direct' && conv.otherIsOnline}
                      />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[15px] font-medium text-[#111111] dark:text-[#F5F5F5] truncate">
                              {conv.title}
                            </span>
                            {conv.isMuted && (
                              <VolumeX
                                className="w-3.5 h-3.5 shrink-0 text-[#595959] dark:text-[#8E8E8E]"
                                aria-label="Đã tắt thông báo"
                              />
                            )}
                          </div>
                          <span className="text-xs text-[#595959] dark:text-[#B8B8B8] tabular-nums shrink-0">
                            {formatRelativeInboxTime(conv.lastMessageAt)}
                          </span>
                        </div>

                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <p className="text-[13.5px] text-[#595959] dark:text-[#B8B8B8] truncate">
                            {preview.isDraft ? (
                              <>
                                <span className="font-semibold text-[#111111] dark:text-[#F5F5F5]">
                                  {vi.inbox.draftPrefix}:{' '}
                                </span>
                                {preview.text}
                              </>
                            ) : (
                              preview.text
                            )}
                          </p>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {conv.isPinned && (
                              <Pin
                                className="w-3.5 h-3.5 text-[#595959] dark:text-[#B8B8B8]"
                                aria-label="Đã ghim"
                              />
                            )}
                            {conv.unreadCount > 0 && (
                              <span
                                aria-label={`${conv.unreadCount} tin nhắn chưa đọc`}
                                className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold tabular-nums flex items-center justify-center ${
                                  conv.isMuted
                                    ? 'bg-[#D4D4D4] text-[#111111] dark:bg-[#333333] dark:text-[#E5E5E5]'
                                    : 'bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A]'
                                }`}
                              >
                                {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      aria-label={`Tùy chọn cho ${conv.title}`}
                      aria-expanded={menuOpen}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenuConvId(menuOpen ? null : conv.id);
                      }}
                      className="min-h-[40px] min-w-[36px] flex items-center justify-center rounded-lg text-[#595959] dark:text-[#B8B8B8] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                  </div>

                  {menuOpen && (
                    <div
                      role="menu"
                      onClick={(e) => e.stopPropagation()}
                      className="absolute right-4 top-12 z-30 w-48 rounded-xl bg-[#FFFFFF] dark:bg-[#1B1B1B] border border-black/10 dark:border-white/12 shadow-xl py-1"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onToggleSetting(conv.id, { isPinned: !conv.isPinned });
                          setOpenMenuConvId(null);
                        }}
                        className="w-full min-h-[44px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5"
                      >
                        {conv.isPinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
                        <span>{conv.isPinned ? 'Bỏ ghim' : 'Ghim lên đầu'}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onToggleSetting(conv.id, { isMuted: !conv.isMuted });
                          setOpenMenuConvId(null);
                        }}
                        className="w-full min-h-[44px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5"
                      >
                        {conv.isMuted ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                        <span>{conv.isMuted ? 'Bật thông báo' : 'Tắt thông báo'}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onToggleSetting(conv.id, { isArchived: !conv.isArchived });
                          setOpenMenuConvId(null);
                        }}
                        className="w-full min-h-[44px] px-3.5 flex items-center gap-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/5"
                      >
                        {conv.isArchived ? (
                          <ArchiveRestore className="w-4 h-4" />
                        ) : (
                          <Archive className="w-4 h-4" />
                        )}
                        <span>{conv.isArchived ? 'Bỏ lưu trữ' : 'Lưu trữ'}</span>
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};
