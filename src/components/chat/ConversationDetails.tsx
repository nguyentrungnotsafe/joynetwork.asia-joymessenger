import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Ban,
  Camera,
  Check,
  Crown,
  LogOut,
  Pin,
  PinOff,
  Plus,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ApiError, uploadFileWithProgress } from '../../lib/api';
import {
  addContact,
  addGroupMember,
  blockUser,
  changeGroupMemberRole,
  CloudActionError,
  getConversationMembers,
  leaveGroupConversation,
  removeContact,
  removeGroupMember,
  unblockUser,
  updateGroupConversationInfo,
} from '../../lib/firestoreChat';
import { canManageGroupMember } from '../../shared/validation';
import type { AuthUser, ContactItem, ConversationMemberInfo, ConversationPreview } from '../../types/chat';
import { Avatar } from '../Avatar';

interface ConversationDetailsProps {
  open: boolean;
  currentUser: AuthUser;
  conversation: ConversationPreview;
  contacts: ContactItem[];
  onClose: () => void;
  onConversationRemoved: (conversationId: string) => void;
  onToggleSetting: (
    conversationId: string,
    patch: { isPinned?: boolean; isMuted?: boolean; isArchived?: boolean }
  ) => void;
}

export const ConversationDetails: React.FC<ConversationDetailsProps> = ({
  open,
  currentUser,
  conversation,
  contacts,
  onClose,
  onConversationRemoved,
  onToggleSetting,
}) => {
  const [members, setMembers] = useState<ConversationMemberInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [editingGroup, setEditingGroup] = useState(false);
  const [groupTitle, setGroupTitle] = useState(conversation.title);
  const [groupDesc, setGroupDesc] = useState(conversation.description);
  const [addUsername, setAddUsername] = useState('');
  const [actionError, setActionError] = useState('');
  const [leaveTransferId, setLeaveTransferId] = useState('');
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshMembers = useCallback(async () => {
    setLoading(true);
    try {
      const list = await getConversationMembers(conversation.id, currentUser.id);
      setMembers(list);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [conversation.id, currentUser.id]);

  useEffect(() => {
    if (!open) return;
    setGroupTitle(conversation.title);
    setGroupDesc(conversation.description);
    setActionError('');
    setShowTransferModal(false);
    void refreshMembers();
  }, [open, conversation.id, conversation.memberCount, refreshMembers]);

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

  const isGroup = conversation.type === 'group';
  const canEditGroup = isGroup && canManageGroupMember(conversation.myRole, 'member', 'edit_info');
  const isSavedContact =
    !isGroup &&
    conversation.otherUserId &&
    contacts.some((c) => c.userId === conversation.otherUserId);

  const handleSaveGroupInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupTitle.trim() || busy) return;
    setBusy(true);
    setActionError('');
    try {
      await updateGroupConversationInfo(conversation.id, {
        title: groupTitle.trim(),
        description: groupDesc.trim(),
      });
      setEditingGroup(false);
    } catch (err) {
      setActionError(
        err instanceof CloudActionError ? err.message : 'Không thể cập nhật thông tin nhóm.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleGroupAvatarUpload = async (file: File) => {
    setBusy(true);
    setActionError('');
    try {
      const att = await uploadFileWithProgress(file, 'group_avatar');
      await updateGroupConversationInfo(conversation.id, { avatarUrl: att.url });
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Không thể cập nhật ảnh nhóm.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addUsername.trim() || busy) return;
    setBusy(true);
    setActionError('');
    try {
      await addGroupMember({
        conversationId: conversation.id,
        actor: currentUser,
        usernameOrId: { username: addUsername.trim() },
      });
      setAddUsername('');
      await refreshMembers();
    } catch (err) {
      setActionError(err instanceof CloudActionError ? err.message : 'Không thể thêm thành viên.');
    } finally {
      setBusy(false);
    }
  };

  const handleMemberRoleAction = async (
    targetUserId: string,
    action: 'promote' | 'demote' | 'transfer_owner'
  ) => {
    setBusy(true);
    setActionError('');
    try {
      await changeGroupMemberRole({
        conversationId: conversation.id,
        actor: currentUser,
        targetUserId,
        action,
      });
      await refreshMembers();
    } catch (err) {
      setActionError(err instanceof CloudActionError ? err.message : 'Không thể thay đổi vai trò.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (targetUserId: string) => {
    setBusy(true);
    setActionError('');
    try {
      await removeGroupMember({
        conversationId: conversation.id,
        actor: currentUser,
        targetUserId,
      });
      await refreshMembers();
    } catch (err) {
      setActionError(err instanceof CloudActionError ? err.message : 'Không thể xóa thành viên.');
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveGroup = async (transferToUserId?: string) => {
    setBusy(true);
    setActionError('');
    try {
      await leaveGroupConversation({
        conversationId: conversation.id,
        actor: currentUser,
        transferToUserId,
      });
      onConversationRemoved(conversation.id);
      onClose();
    } catch (err) {
      if (err instanceof CloudActionError && err.code === 'OWNER_TRANSFER_REQUIRED') {
        const candidates = members.filter((m) => m.userId !== currentUser.id);
        setLeaveTransferId(candidates[0]?.userId || '');
        setShowTransferModal(true);
      } else {
        setActionError(err instanceof CloudActionError ? err.message : 'Không thể rời nhóm.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleBlock = async () => {
    if (!conversation.otherUserId || busy) return;
    setBusy(true);
    try {
      if (conversation.blockedByMe) {
        await unblockUser(currentUser.id, conversation.otherUserId);
      } else {
        await blockUser(currentUser.id, conversation.otherUserId);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleContact = async () => {
    if (!conversation.otherUserId || busy) return;
    setBusy(true);
    try {
      if (isSavedContact) {
        await removeContact(currentUser.id, conversation.otherUserId);
      } else {
        await addContact(currentUser.id, { userId: conversation.otherUserId });
      }
    } finally {
      setBusy(false);
    }
  };

  const roleLabel = (role: string) => {
    if (role === 'owner') return 'Trưởng nhóm';
    if (role === 'admin') return 'Quản trị viên';
    return 'Thành viên';
  };

  return (
    <aside
      aria-label="Thông tin cuộc trò chuyện"
      className="fixed inset-0 z-40 lg:static lg:z-auto lg:w-80 xl:w-88 shrink-0 flex flex-col bg-[#FFFFFF] dark:bg-[#0A0A0A] lg:border-l border-black/8 dark:border-white/8"
    >
      <header className="shrink-0 h-14 px-4 flex items-center justify-between border-b border-black/8 dark:border-white/8 pt-safe">
        <h2 className="text-base font-semibold">
          {isGroup ? 'Thông tin nhóm' : 'Thông tin liên hệ'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng bảng thông tin"
          className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        {/* Profile Header */}
        <div className="flex flex-col items-center text-center">
          <div className="relative">
            <Avatar
              name={conversation.title}
              src={conversation.avatarUrl}
              size="xl"
              isGroup={isGroup}
            />
            {canEditGroup && (
              <>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Đổi ảnh nhóm"
                  className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] flex items-center justify-center shadow"
                >
                  <Camera className="w-4 h-4" />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleGroupAvatarUpload(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </>
            )}
          </div>

          <h3 className="mt-3 text-lg font-bold">{conversation.title}</h3>
          {isGroup ? (
            <p className="text-xs text-[#595959] dark:text-[#B8B8B8]">
              Nhóm riêng tư · {members.length || conversation.memberCount} thành viên
            </p>
          ) : (
            conversation.username && (
              <p className="text-sm text-[#595959] dark:text-[#B8B8B8]">
                @{conversation.username}
              </p>
            )
          )}
          {conversation.description && (
            <p className="mt-2 text-xs text-[#595959] dark:text-[#B8B8B8]">
              {conversation.description}
            </p>
          )}

          {canEditGroup && !editingGroup && (
            <button
              type="button"
              onClick={() => setEditingGroup(true)}
              className="mt-3 min-h-[38px] px-3.5 rounded-xl bg-[#EFEFEF] dark:bg-[#1C1C1C] text-xs font-medium"
            >
              Chỉnh sửa thông tin nhóm
            </button>
          )}
        </div>

        {editingGroup && (
          <form onSubmit={handleSaveGroupInfo} className="space-y-3 p-3.5 rounded-2xl bg-[#F7F7F7] dark:bg-[#151515]">
            <div>
              <label className="block text-xs font-medium mb-1">Tên nhóm</label>
              <input
                type="text"
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                maxLength={64}
                className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#1E1E1E] border border-black/10 dark:border-white/10 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Mô tả nhóm</label>
              <textarea
                rows={2}
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                maxLength={240}
                className="w-full p-2.5 rounded-xl bg-white dark:bg-[#1E1E1E] border border-black/10 dark:border-white/10 text-sm resize-none"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEditingGroup(false)}
                className="flex-1 min-h-[40px] rounded-xl bg-[#EFEFEF] dark:bg-[#242424] text-xs font-medium"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[40px] rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold"
              >
                Lưu
              </button>
            </div>
          </form>
        )}

        {actionError && (
          <p role="alert" className="text-xs font-medium bg-[#EFEFEF] dark:bg-[#242424] rounded-xl p-3">
            {actionError}
          </p>
        )}

        {/* Quick Toggles */}
        <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06] rounded-2xl bg-[#F7F7F7] dark:bg-[#141414] overflow-hidden">
          <button
            type="button"
            onClick={() =>
              onToggleSetting(conversation.id, { isPinned: !conversation.isPinned })
            }
            className="w-full min-h-[48px] px-4 flex items-center justify-between text-sm hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
          >
            <span className="flex items-center gap-3">
              {conversation.isPinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
              <span>{conversation.isPinned ? 'Bỏ ghim hội thoại' : 'Ghim hội thoại'}</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() =>
              onToggleSetting(conversation.id, { isMuted: !conversation.isMuted })
            }
            className="w-full min-h-[48px] px-4 flex items-center justify-between text-sm hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
          >
            <span className="flex items-center gap-3">
              {conversation.isMuted ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span>{conversation.isMuted ? 'Bật thông báo' : 'Tắt thông báo'}</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() =>
              onToggleSetting(conversation.id, { isArchived: !conversation.isArchived })
            }
            className="w-full min-h-[48px] px-4 flex items-center justify-between text-sm hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
          >
            <span className="flex items-center gap-3">
              {conversation.isArchived ? (
                <ArchiveRestore className="w-4 h-4" />
              ) : (
                <Archive className="w-4 h-4" />
              )}
              <span>{conversation.isArchived ? 'Bỏ lưu trữ' : 'Lưu trữ hội thoại'}</span>
            </span>
          </button>
          {!isGroup && conversation.otherUserId && (
            <>
              <button
                type="button"
                onClick={handleToggleContact}
                className="w-full min-h-[48px] px-4 flex items-center justify-between text-sm hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
              >
                <span className="flex items-center gap-3">
                  {isSavedContact ? (
                    <UserCheck className="w-4 h-4" />
                  ) : (
                    <UserPlus className="w-4 h-4" />
                  )}
                  <span>{isSavedContact ? 'Xóa khỏi danh bạ' : 'Lưu vào danh bạ'}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={handleToggleBlock}
                className="w-full min-h-[48px] px-4 flex items-center justify-between text-sm hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
              >
                <span className="flex items-center gap-3">
                  <Ban className="w-4 h-4" />
                  <span>{conversation.blockedByMe ? 'Bỏ chặn người dùng' : 'Chặn người dùng'}</span>
                </span>
              </button>
            </>
          )}
        </div>

        {!isGroup && (
          <p className="text-xs text-[#595959] dark:text-[#B8B8B8] leading-relaxed">
            Chặn tài khoản sẽ ngăn người đó gửi tin nhắn trực tiếp cho bạn. Nếu hai người cùng ở trong một nhóm riêng tư, tin nhắn trong nhóm đó vẫn hiển thị bình thường.
          </p>
        )}

        {/* Group Members Section */}
        {isGroup && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-[#595959] dark:text-[#B8B8B8]">
                Thành viên ({members.length})
              </h4>
            </div>

            {canManageGroupMember(conversation.myRole, 'member', 'add') && (
              <form onSubmit={handleAddMember} className="flex gap-2">
                <input
                  type="text"
                  autoCapitalize="none"
                  value={addUsername}
                  onChange={(e) => setAddUsername(e.target.value)}
                  placeholder="Thêm @tên_người_dùng"
                  className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#EFEFEF] dark:bg-[#181818] text-sm"
                />
                <button
                  type="submit"
                  disabled={busy || !addUsername.trim()}
                  aria-label="Thêm thành viên vào nhóm"
                  className="min-h-[42px] px-3 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <Plus className="w-4 h-4" />
                  <span>Thêm</span>
                </button>
              </form>
            )}

            <p className="text-xs text-[#595959] dark:text-[#B8B8B8] leading-relaxed">
              Thành viên mới chỉ xem được tin nhắn từ lúc được thêm vào nhóm.
            </p>

            {loading && members.length === 0 ? (
              <p className="text-xs text-[#595959] dark:text-[#B8B8B8]">Đang tải danh sách…</p>
            ) : (
              <ul className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                {members.map((m) => {
                  const canRemove =
                    m.userId !== currentUser.id &&
                    canManageGroupMember(conversation.myRole, m.role, 'remove');
                  const canPromote =
                    m.userId !== currentUser.id &&
                    m.role === 'member' &&
                    canManageGroupMember(conversation.myRole, m.role, 'promote');
                  const canDemote =
                    m.userId !== currentUser.id &&
                    m.role === 'admin' &&
                    canManageGroupMember(conversation.myRole, m.role, 'demote');

                  return (
                    <li key={m.userId} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          name={m.displayName}
                          src={m.avatarUrl}
                          size="sm"
                          isOnline={m.isOnline}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">
                            {m.displayName}
                            {m.userId === currentUser.id && ' (Bạn)'}
                          </p>
                          <p className="text-xs text-[#595959] dark:text-[#B8B8B8] truncate">
                            @{m.username} · {roleLabel(m.role)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {canPromote && (
                          <button
                            type="button"
                            onClick={() => handleMemberRoleAction(m.userId, 'promote')}
                            aria-label={`Đặt ${m.displayName} làm quản trị viên`}
                            title="Đặt làm quản trị viên"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <Shield className="w-4 h-4" />
                          </button>
                        )}
                        {canDemote && (
                          <button
                            type="button"
                            onClick={() => handleMemberRoleAction(m.userId, 'demote')}
                            aria-label={`Hạ quyền quản trị của ${m.displayName}`}
                            title="Hạ quyền thành viên"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10 opacity-60"
                          >
                            <Shield className="w-4 h-4" />
                          </button>
                        )}
                        {conversation.myRole === 'owner' && m.userId !== currentUser.id && (
                          <button
                            type="button"
                            onClick={() => handleMemberRoleAction(m.userId, 'transfer_owner')}
                            aria-label={`Chuyển quyền trưởng nhóm cho ${m.displayName}`}
                            title="Chuyển quyền trưởng nhóm"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <Crown className="w-4 h-4" />
                          </button>
                        )}
                        {canRemove && (
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(m.userId)}
                            aria-label={`Xóa ${m.displayName} khỏi nhóm`}
                            title="Xóa khỏi nhóm"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#595959] dark:text-[#B8B8B8] hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {showTransferModal && (
              <div className="p-3.5 rounded-2xl bg-[#F7F7F7] dark:bg-[#171717] border border-black/10 dark:border-white/10 space-y-3">
                <p className="text-xs font-medium leading-relaxed">
                  Chọn trưởng nhóm mới trước khi bạn rời nhóm:
                </p>
                <select
                  value={leaveTransferId}
                  onChange={(e) => setLeaveTransferId(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#222222] border border-black/10 dark:border-white/10 text-sm"
                >
                  {members
                    .filter((m) => m.userId !== currentUser.id)
                    .map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.displayName} (@{m.username})
                      </option>
                    ))}
                </select>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowTransferModal(false)}
                    className="flex-1 min-h-[40px] rounded-xl bg-[#EFEFEF] dark:bg-[#242424] text-xs font-medium"
                  >
                    Ở lại
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLeaveGroup(leaveTransferId)}
                    className="flex-1 min-h-[40px] rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold flex items-center justify-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Chuyển & Rời nhóm</span>
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => handleLeaveGroup()}
              className="w-full min-h-[46px] rounded-xl bg-[#EFEFEF] dark:bg-[#1B1B1B] text-sm font-medium flex items-center justify-center gap-2 hover:opacity-90"
            >
              <LogOut className="w-4 h-4" />
              <span>Rời khỏi nhóm</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
