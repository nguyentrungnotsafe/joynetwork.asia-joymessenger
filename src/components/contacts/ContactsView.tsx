import React, { useState } from 'react';
import { MessageSquare, Trash2, UserPlus } from 'lucide-react';
import { vi } from '../../i18n/vi';
import { addContact, CloudActionError, removeContact } from '../../lib/firestoreChat';
import type { ContactItem } from '../../types/chat';
import { Avatar } from '../Avatar';

interface ContactsViewProps {
  currentUserId: string;
  contacts: ContactItem[];
  onStartDirectChat: (userId: string) => Promise<void>;
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  currentUserId,
  contacts,
  onStartDirectChat,
}) => {
  const [usernameInput, setUsernameInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameInput.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await addContact(currentUserId, { username: usernameInput.trim() });
      setUsernameInput('');
    } catch (err) {
      setError(err instanceof CloudActionError ? err.message : vi.lookup.notFound);
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveContact = async (userId: string) => {
    try {
      await removeContact(currentUserId, userId);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#FFFFFF] dark:bg-[#0A0A0A]">
      <header className="shrink-0 px-4 pt-3 pb-3 border-b border-black/8 dark:border-white/8 pt-safe">
        <h1 className="text-xl font-bold tracking-tight">{vi.nav.contacts}</h1>
        <form onSubmit={handleAddContact} className="mt-3 flex gap-2">
          <input
            type="text"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={usernameInput}
            onChange={(e) => setUsernameInput(e.target.value)}
            placeholder={vi.lookup.placeholder}
            aria-label="Thêm vào danh bạ theo tên người dùng"
            className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#EFEFEF] dark:bg-[#171717] text-[15px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#595959] dark:placeholder:text-[#8E8E8E]"
          />
          <button
            type="submit"
            disabled={busy || !usernameInput.trim()}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            <span>Thêm</span>
          </button>
        </form>
        {error && (
          <p role="alert" className="mt-2 text-xs text-[#595959] dark:text-[#B8B8B8]">
            {error}
          </p>
        )}
      </header>

      <div className="flex-1 overflow-y-auto">
        {contacts.length === 0 ? (
          <div className="px-6 py-14 text-center text-sm text-[#595959] dark:text-[#B8B8B8]">
            Danh bạ của bạn đang trống. Nhập chính xác @tên_người_dùng để lưu liên hệ.
          </div>
        ) : (
          <ul className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            {contacts.map((c) => (
              <li
                key={c.userId}
                className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
              >
                <button
                  type="button"
                  onClick={() => onStartDirectChat(c.userId)}
                  className="flex-1 min-w-0 flex items-center gap-3 text-left"
                >
                  <Avatar name={c.displayName} src={c.avatarUrl} size="md" />
                  <div className="min-w-0">
                    <p className="text-[15px] font-medium truncate">{c.displayName}</p>
                    <p className="text-xs text-[#595959] dark:text-[#B8B8B8] truncate">
                      @{c.username}
                    </p>
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onStartDirectChat(c.userId)}
                    aria-label={`Nhắn tin với ${c.displayName}`}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <MessageSquare className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveContact(c.userId)}
                    aria-label={`Xóa ${c.displayName} khỏi danh bạ`}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[#595959] dark:text-[#B8B8B8] hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
