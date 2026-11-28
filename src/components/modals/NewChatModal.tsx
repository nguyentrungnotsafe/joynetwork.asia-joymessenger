import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, Plus, Search, UserPlus, Users, X } from 'lucide-react';
import { vi } from '../../i18n/vi';
import { ApiError, uploadFileWithProgress } from '../../lib/api';
import {
  addContact,
  CloudActionError,
  createGroupConversation,
  lookupUserByUsername,
} from '../../lib/firestoreChat';
import type { AuthUser, ContactItem, UserSummary } from '../../types/chat';
import { Avatar } from '../Avatar';
import { AuthImage } from '../ui/AuthImage';

interface NewChatModalProps {
  open: boolean;
  currentUser: AuthUser;
  contacts: ContactItem[];
  onClose: () => void;
  onStartDirectChat: (userId: string) => Promise<void>;
  onGroupCreated: (conversationId: string) => Promise<void>;
}

export const NewChatModal: React.FC<NewChatModalProps> = ({
  open,
  currentUser,
  contacts,
  onClose,
  onStartDirectChat,
  onGroupCreated,
}) => {
  const [tab, setTab] = useState<'direct' | 'group'>('direct');

  // Direct lookup state
  const [lookupInput, setLookupInput] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupResult, setLookupResult] = useState<{ user: UserSummary; isSelf: boolean } | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [startingChat, setStartingChat] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  // Group creation state
  const [groupTitle, setGroupTitle] = useState('');
  const [groupAvatarUrl, setGroupAvatarUrl] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [extraMembers, setExtraMembers] = useState<UserSummary[]>([]);
  const [groupLookupInput, setGroupLookupInput] = useState('');
  const [groupLookupError, setGroupLookupError] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupError, setGroupError] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setLookupError('');
      setLookupResult(null);
      setSavedNotice(false);
      setGroupError('');
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open, tab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupInput.trim() || lookupBusy) return;
    setLookupBusy(true);
    setLookupError('');
    setLookupResult(null);
    setSavedNotice(false);

    try {
      const res = await lookupUserByUsername(lookupInput.trim(), currentUser.id);
      setLookupResult(res);
    } catch (err) {
      setLookupError(err instanceof CloudActionError ? err.message : vi.lookup.notFound);
    } finally {
      setLookupBusy(false);
    }
  };

  const handleSaveContact = async (userId: string) => {
    try {
      await addContact(currentUser.id, { userId });
      setSavedNotice(true);
    } catch {
      // ignore
    }
  };

  const handleAddMemberByUsername = async () => {
    if (!groupLookupInput.trim()) return;
    setGroupLookupError('');
    try {
      const res = await lookupUserByUsername(groupLookupInput.trim(), currentUser.id);
      if (res.isSelf) {
        setGroupLookupError('Bạn đã là trưởng nhóm mặc định.');
        return;
      }
      if (!selectedMemberIds.includes(res.user.id)) {
        setSelectedMemberIds((prev) => [...prev, res.user.id]);
      }
      if (!contacts.some((c) => c.userId === res.user.id) && !extraMembers.some((u) => u.id === res.user.id)) {
        setExtraMembers((prev) => [...prev, res.user]);
      }
      setGroupLookupInput('');
    } catch (err) {
      setGroupLookupError(err instanceof CloudActionError ? err.message : vi.lookup.notFound);
    }
  };

  const handleGroupAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    setGroupError('');
    try {
      const att = await uploadFileWithProgress(file, 'group_avatar');
      setGroupAvatarUrl(att.url);
    } catch (err) {
      setGroupError(err instanceof ApiError ? err.message : 'Không thể tải ảnh nhóm lên.');
    } finally {
      setUploadingAvatar(false);
      e.target.value = '';
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupTitle.trim() || creatingGroup) return;
    setCreatingGroup(true);
    setGroupError('');
    try {
      const convId = await createGroupConversation({
        owner: currentUser,
        title: groupTitle.trim(),
        memberIds: selectedMemberIds,
        avatarUrl: groupAvatarUrl,
      });
      await onGroupCreated(convId);
      setGroupTitle('');
      setSelectedMemberIds([]);
      setExtraMembers([]);
      setGroupAvatarUrl(null);
      onClose();
    } catch (err) {
      setGroupError(err instanceof CloudActionError ? err.message : 'Không thể tạo nhóm.');
    } finally {
      setCreatingGroup(false);
    }
  };

  const toggleMember = (userId: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const isAlreadyContact = (userId: string) => contacts.some((c) => c.userId === userId);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-chat-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#FFFFFF] dark:bg-[#141414] border-t sm:border border-black/10 dark:border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 flex items-center justify-between border-b border-black/8 dark:border-white/8">
          <h2 id="new-chat-title" className="text-base font-semibold">
            {vi.lookup.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switch */}
        <div className="px-4 pt-3">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#EFEFEF] dark:bg-[#1E1E1E]">
            <button
              type="button"
              onClick={() => setTab('direct')}
              className={`min-h-[40px] rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-1.5 ${
                tab === 'direct'
                  ? 'bg-white dark:bg-[#2C2C2C] text-[#111111] dark:text-[#F5F5F5] shadow-sm'
                  : 'text-[#595959] dark:text-[#B8B8B8]'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              <span>{vi.lookup.tabDirect}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('group')}
              className={`min-h-[40px] rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-1.5 ${
                tab === 'group'
                  ? 'bg-white dark:bg-[#2C2C2C] text-[#111111] dark:text-[#F5F5F5] shadow-sm'
                  : 'text-[#595959] dark:text-[#B8B8B8]'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>{vi.lookup.tabGroup}</span>
            </button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto flex-1">
          {tab === 'direct' ? (
            <div className="space-y-4">
              <form onSubmit={handleLookupSubmit} className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#595959] dark:text-[#B8B8B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    ref={inputRef}
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={lookupInput}
                    onChange={(e) => setLookupInput(e.target.value)}
                    placeholder={vi.lookup.placeholder}
                    aria-label={vi.lookup.placeholder}
                    className="w-full min-h-[46px] pl-10 pr-3 rounded-xl bg-[#F7F7F7] dark:bg-[#1D1D1D] border border-black/10 dark:border-white/10 text-[16px]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={lookupBusy || !lookupInput.trim()}
                  className="min-h-[46px] px-4 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {lookupBusy ? 'Đang tìm…' : 'Tìm'}
                </button>
              </form>

              <p className="text-xs text-[#595959] dark:text-[#B8B8B8]">{vi.lookup.hint}</p>

              {lookupError && (
                <div
                  role="status"
                  className="p-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#1C1C1C] text-sm text-[#595959] dark:text-[#B8B8B8]"
                >
                  {lookupError}
                </div>
              )}

              {lookupResult && (
                <div className="p-4 rounded-2xl bg-[#F7F7F7] dark:bg-[#1B1B1B] border border-black/8 dark:border-white/10 space-y-3">
                  <div className="flex items-center gap-3">
                    <Avatar
                      name={lookupResult.user.displayName}
                      src={lookupResult.user.avatarUrl}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-semibold truncate">{lookupResult.user.displayName}</p>
                      <p className="text-sm text-[#595959] dark:text-[#B8B8B8] truncate">
                        @{lookupResult.user.username}
                      </p>
                      {lookupResult.user.bio && (
                        <p className="mt-1 text-xs text-[#595959] dark:text-[#B8B8B8] line-clamp-2">
                          {lookupResult.user.bio}
                        </p>
                      )}
                    </div>
                  </div>

                  {lookupResult.isSelf ? (
                    <p className="text-sm text-[#595959] dark:text-[#B8B8B8]">
                      {vi.lookup.cannotMessageSelf}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={startingChat}
                        onClick={async () => {
                          setStartingChat(true);
                          try {
                            await onStartDirectChat(lookupResult.user.id);
                            onClose();
                          } finally {
                            setStartingChat(false);
                          }
                        }}
                        className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                      >
                        {startingChat ? 'Đang mở…' : vi.lookup.startGreeting}
                      </button>
                      {!isAlreadyContact(lookupResult.user.id) && !savedNotice && (
                        <button
                          type="button"
                          onClick={() => handleSaveContact(lookupResult.user.id)}
                          className="min-h-[44px] px-3.5 rounded-xl bg-[#EFEFEF] dark:bg-[#262626] text-sm font-medium whitespace-nowrap"
                        >
                          Lưu danh bạ
                        </button>
                      )}
                      {savedNotice && (
                        <span className="min-h-[44px] px-3 inline-flex items-center gap-1 text-xs font-medium text-[#595959] dark:text-[#B8B8B8]">
                          <Check className="w-4 h-4" /> Đã lưu
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {contacts.length > 0 && (
                <div className="pt-2">
                  <h3 className="text-xs font-semibold text-[#595959] dark:text-[#B8B8B8] mb-2">
                    Danh bạ đã lưu
                  </h3>
                  <div className="divide-y divide-black/5 dark:divide-white/5">
                    {contacts.map((c) => (
                      <button
                        key={c.userId}
                        type="button"
                        onClick={async () => {
                          await onStartDirectChat(c.userId);
                          onClose();
                        }}
                        className="w-full py-2.5 flex items-center gap-3 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.04] rounded-xl px-2"
                      >
                        <Avatar name={c.displayName} src={c.avatarUrl} size="sm" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{c.displayName}</p>
                          <p className="text-xs text-[#595959] dark:text-[#B8B8B8] truncate">
                            @{c.username}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleCreateGroup} className="space-y-4">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Chọn ảnh nhóm"
                  className="w-14 h-14 rounded-2xl bg-[#EFEFEF] dark:bg-[#1E1E1E] border border-black/10 dark:border-white/10 flex items-center justify-center shrink-0 overflow-hidden"
                >
                  {groupAvatarUrl ? (
                    <AuthImage src={groupAvatarUrl} alt="Ảnh nhóm" className="w-full h-full object-cover" />
                  ) : (
                    <Camera className="w-5 h-5 text-[#595959] dark:text-[#B8B8B8]" />
                  )}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleGroupAvatarChange}
                  className="hidden"
                />
                <div className="flex-1">
                  <label htmlFor="group-title-input" className="block text-xs font-medium mb-1">
                    Tên nhóm
                  </label>
                  <input
                    id="group-title-input"
                    ref={inputRef}
                    type="text"
                    value={groupTitle}
                    onChange={(e) => setGroupTitle(e.target.value)}
                    placeholder="vd: Nhóm dự án cuối tuần"
                    maxLength={64}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F7F7F7] dark:bg-[#1D1D1D] border border-black/10 dark:border-white/10 text-[16px]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="group-member-lookup" className="block text-xs font-medium mb-1.5">
                  Thêm thành viên bằng @tên_người_dùng
                </label>
                <div className="flex gap-2">
                  <input
                    id="group-member-lookup"
                    type="text"
                    autoCapitalize="none"
                    value={groupLookupInput}
                    onChange={(e) => setGroupLookupInput(e.target.value)}
                    placeholder="@tên_người_dùng"
                    className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#F7F7F7] dark:bg-[#1D1D1D] border border-black/10 dark:border-white/10 text-[15px]"
                  />
                  <button
                    type="button"
                    onClick={handleAddMemberByUsername}
                    aria-label="Thêm thành viên"
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#EFEFEF] dark:bg-[#242424] text-sm font-medium inline-flex items-center gap-1"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Thêm</span>
                  </button>
                </div>
                {groupLookupError && (
                  <p className="mt-1 text-xs text-[#595959] dark:text-[#B8B8B8]">{groupLookupError}</p>
                )}
              </div>

              {(contacts.length > 0 || extraMembers.length > 0) && (
                <div>
                  <p className="text-xs font-medium text-[#595959] dark:text-[#B8B8B8] mb-2">
                    Thành viên được chọn ({selectedMemberIds.length})
                  </p>
                  <div className="max-h-44 overflow-y-auto space-y-1">
                    {[
                      ...extraMembers.map((u) => ({
                        userId: u.id,
                        displayName: u.displayName,
                        username: u.username,
                        avatarUrl: u.avatarUrl,
                      })),
                      ...contacts,
                    ].map((person) => {
                      const checked = selectedMemberIds.includes(person.userId);
                      return (
                        <button
                          key={person.userId}
                          type="button"
                          onClick={() => toggleMember(person.userId)}
                          className={`w-full min-h-[48px] px-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-colors ${
                            checked ? 'bg-[#EFEFEF] dark:bg-[#222222]' : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.03]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar name={person.displayName} src={person.avatarUrl} size="sm" />
                            <div className="min-w-0">
                              <p className="text-sm font-medium truncate">{person.displayName}</p>
                              <p className="text-xs text-[#595959] dark:text-[#B8B8B8] truncate">
                                @{person.username}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                              checked
                                ? 'bg-[#111111] border-[#111111] text-white dark:bg-[#F5F5F5] dark:border-[#F5F5F5] dark:text-[#0A0A0A]'
                                : 'border-black/25 dark:border-white/25'
                            }`}
                          >
                            {checked && <Check className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <p className="text-xs text-[#595959] dark:text-[#B8B8B8] leading-relaxed">
                Thành viên mới được thêm sau khi nhóm tạo sẽ chỉ xem được tin nhắn từ thời điểm tham gia.
              </p>

              {groupError && (
                <p role="alert" className="text-xs font-medium bg-[#EFEFEF] dark:bg-[#242424] rounded-xl px-3 py-2">
                  {groupError}
                </p>
              )}

              <button
                type="submit"
                disabled={!groupTitle.trim() || creatingGroup || uploadingAvatar}
                className="w-full min-h-[46px] rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold disabled:opacity-50"
              >
                {creatingGroup ? 'Đang tạo nhóm…' : 'Tạo nhóm riêng tư'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
