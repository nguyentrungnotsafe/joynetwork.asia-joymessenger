import React, { useEffect, useRef, useState } from 'react';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import {
  Camera,
  Check,
  Cloud,
  Download,
  KeyRound,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  Sun,
} from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { vi } from '../../i18n/vi';
import { ApiError, uploadFileWithProgress } from '../../lib/api';
import { encryptAuthEmailForUsername, isSyntheticAuthEmail } from '../../lib/authCrypto';
import { auth } from '../../lib/firebase';
import {
  CloudActionError,
  subscribeBlockedUsers,
  unblockUser,
  updateMyProfile,
  upsertUsernameAuthHint,
} from '../../lib/firestoreChat';
import { useTheme } from '../../lib/theme';
import { validatePassword } from '../../shared/validation';
import type { AuthUser, ThemePreference, UserSummary } from '../../types/chat';
import { Avatar } from '../Avatar';
import { ConfirmDialog } from '../ui/ConfirmDialog';

interface SettingsViewProps {
  user: AuthUser;
  needUpdate: boolean;
  onUpdateApp: () => void;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  needUpdate,
  onUpdateApp,
  onUserUpdated,
  onLogout,
}) => {
  const { preference, setPreference } = useTheme();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  // Profile form
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState('');
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // Blocked users
  const [blockedUsers, setBlockedUsers] = useState<UserSummary[]>([]);

  // Password change (for email/username + password accounts)
  const [showChangePw, setShowChangePw] = useState(false);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmNewPw, setConfirmNewPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwFeedback, setPwFeedback] = useState('');
  const [pwError, setPwError] = useState('');

  // Dialog
  const [confirmLogout, setConfirmLogout] = useState(false);

  useEffect(() => {
    setDisplayName(user.displayName);
    setBio(user.bio);
  }, [user.displayName, user.bio]);

  useEffect(() => {
    const unsub = subscribeBlockedUsers(user.id, (users) => {
      setBlockedUsers(users);
    });
    return () => unsub();
  }, [user.id]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (profileBusy) return;
    setProfileBusy(true);
    setProfileFeedback('');
    try {
      const updated = await updateMyProfile(user.id, { displayName, bio });
      onUserUpdated(updated);
      setProfileFeedback('Đã lưu hồ sơ');
      setTimeout(() => setProfileFeedback(''), 2000);
    } catch (err) {
      setProfileFeedback(
        err instanceof CloudActionError || err instanceof ApiError
          ? err.message
          : 'Không thể lưu hồ sơ.'
      );
    } finally {
      setProfileBusy(false);
    }
  };

  const handleAvatarUpload = async (file: File) => {
    setProfileBusy(true);
    setProfileFeedback('');
    try {
      const att = await uploadFileWithProgress(file, 'avatar');
      const updated = await updateMyProfile(user.id, { avatarUrl: att.url });
      onUserUpdated(updated);
      setProfileFeedback('Đã cập nhật ảnh đại diện');
      setTimeout(() => setProfileFeedback(''), 2000);
    } catch (err) {
      setProfileFeedback(err instanceof ApiError ? err.message : 'Chưa tải được ảnh lên.');
    } finally {
      setProfileBusy(false);
    }
  };

  const handleTogglePrivacy = async (
    patch: Partial<Pick<AuthUser, 'showOnlineStatus' | 'hideNotificationPreviews'>>
  ) => {
    try {
      const updated = await updateMyProfile(user.id, patch);
      onUserUpdated(updated);
    } catch {
      // ignore
    }
  };

  const handleUnblock = async (userId: string) => {
    await unblockUser(user.id, userId);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwBusy) return;
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.email) return;

    setPwError('');
    setPwFeedback('');
    if (!curPw) {
      setPwError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    const pCheck = validatePassword(newPw);
    if (!pCheck.valid) {
      setPwError(pCheck.error || 'Mật khẩu mới chưa hợp lệ.');
      return;
    }
    if (newPw !== confirmNewPw) {
      setPwError(vi.auth.passwordMismatch);
      return;
    }

    setPwBusy(true);
    try {
      const cred = EmailAuthProvider.credential(fbUser.email, curPw);
      await reauthenticateWithCredential(fbUser, cred);
      await updatePassword(fbUser, newPw);
      if (!isSyntheticAuthEmail(fbUser.email)) {
        const wrapped = await encryptAuthEmailForUsername(user.username, newPw, fbUser.email);
        await upsertUsernameAuthHint({
          uid: user.id,
          username: user.username,
          encryptedEmail: wrapped.encryptedEmail,
          iv: wrapped.iv,
        });
      }
      setCurPw('');
      setNewPw('');
      setConfirmNewPw('');
      setShowChangePw(false);
      setPwFeedback('Đã cập nhật mật khẩu');
      setTimeout(() => setPwFeedback(''), 2500);
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setPwError('Mật khẩu hiện tại chưa đúng.');
      } else if (code === 'auth/too-many-requests') {
        setPwError('Bạn đã thử quá nhiều lần. Vui lòng thử lại sau.');
      } else {
        setPwError('Không thể đổi mật khẩu lúc này.');
      }
    } finally {
      setPwBusy(false);
    }
  };

  const themeOptions: Array<{ value: ThemePreference; label: string; icon: React.ReactNode }> = [
    { value: 'dark', label: vi.settings.themeDark, icon: <Moon className="w-4 h-4" /> },
    { value: 'light', label: vi.settings.themeLight, icon: <Sun className="w-4 h-4" /> },
    { value: 'system', label: vi.settings.themeSystem, icon: <Monitor className="w-4 h-4" /> },
  ];

  const fbEmail = auth.currentUser?.email;
  const visibleAccountEmail = fbEmail && !isSyntheticAuthEmail(fbEmail) ? fbEmail : null;
  const hasPasswordProvider = Boolean(
    auth.currentUser?.providerData?.some((p) => p.providerId === 'password')
  );

  return (
    <div className="flex flex-col h-full bg-[#FFFFFF] dark:bg-[#0A0A0A]">
      <header className="shrink-0 px-4 pt-3 pb-3 border-b border-black/8 dark:border-white/8 pt-safe">
        <h1 className="text-xl font-bold tracking-tight">{vi.settings.title}</h1>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-7 max-w-xl w-full mx-auto">
        {/* Profile */}
        <section className="space-y-4">
          <div className="flex items-center gap-4">
            <div className="relative">
              <Avatar name={user.displayName} src={user.avatarUrl} size="xl" />
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                aria-label="Đổi ảnh đại diện"
                className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] flex items-center justify-center shadow"
              >
                <Camera className="w-4 h-4" />
              </button>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleAvatarUpload(f);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </div>
            <div className="min-w-0">
              <p className="text-base font-bold truncate">{user.displayName}</p>
              <p className="text-sm text-[#595959] dark:text-[#B8B8B8] truncate">
                @{user.username}
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="space-y-3">
            <div>
              <label htmlFor="settings-displayname" className="block text-xs font-medium mb-1">
                Tên hiển thị
              </label>
              <input
                id="settings-displayname"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={48}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/10 text-[15px]"
              />
            </div>
            <div>
              <label htmlFor="settings-bio" className="block text-xs font-medium mb-1">
                Giới thiệu ngắn
              </label>
              <textarea
                id="settings-bio"
                rows={2}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={160}
                placeholder="Thêm một dòng giới thiệu ngắn…"
                className="w-full p-3 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/10 text-[15px] resize-none"
              />
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={profileBusy}
                className="min-h-[44px] px-5 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold disabled:opacity-50"
              >
                {profileBusy ? 'Đang lưu…' : 'Lưu hồ sơ'}
              </button>
              {profileFeedback && (
                <span className="text-xs font-medium text-[#595959] dark:text-[#B8B8B8] inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  {profileFeedback}
                </span>
              )}
            </div>
          </form>
        </section>

        {/* Theme */}
        <section className="space-y-2.5 pt-4 border-t border-black/8 dark:border-white/8">
          <h2 className="text-sm font-semibold">{vi.settings.themeLabel}</h2>
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#EFEFEF] dark:bg-[#181818]">
            {themeOptions.map((opt) => {
              const active = preference === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setPreference(opt.value)}
                  className={`min-h-[42px] px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-white dark:bg-[#2A2A2A] text-[#111111] dark:text-[#F5F5F5] shadow-sm'
                      : 'text-[#595959] dark:text-[#B8B8B8]'
                  }`}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Privacy */}
        <section className="space-y-3 pt-4 border-t border-black/8 dark:border-white/8">
          <h2 className="text-sm font-semibold">Quyền riêng tư</h2>
          <label className="min-h-[48px] flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Hiển thị trạng thái hoạt động</p>
              <p className="text-xs text-[#595959] dark:text-[#B8B8B8]">
                Mặc định tắt để giữ riêng tư thời điểm trực tuyến của bạn.
              </p>
            </div>
            <input
              type="checkbox"
              checked={user.showOnlineStatus}
              onChange={(e) => handleTogglePrivacy({ showOnlineStatus: e.target.checked })}
              className="w-5 h-5 accent-[#111111] dark:accent-[#F5F5F5] shrink-0"
            />
          </label>

          <label className="min-h-[48px] flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Ẩn nội dung xem trước thông báo</p>
              <p className="text-xs text-[#595959] dark:text-[#B8B8B8]">
                Chỉ hiển thị tên người gửi khi có thông báo mới.
              </p>
            </div>
            <input
              type="checkbox"
              checked={user.hideNotificationPreviews}
              onChange={(e) =>
                handleTogglePrivacy({ hideNotificationPreviews: e.target.checked })
              }
              className="w-5 h-5 accent-[#111111] dark:accent-[#F5F5F5] shrink-0"
            />
          </label>

          {blockedUsers.length > 0 && (
            <div className="pt-2 space-y-2">
              <p className="text-xs font-medium text-[#595959] dark:text-[#B8B8B8]">
                Tài khoản đã chặn ({blockedUsers.length})
              </p>
              <ul className="space-y-1.5">
                {blockedUsers.map((bu) => (
                  <li
                    key={bu.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#F7F7F7] dark:bg-[#151515]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{bu.displayName}</p>
                      <p className="text-xs text-[#595959] dark:text-[#B8B8B8] truncate">
                        @{bu.username}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleUnblock(bu.id)}
                      className="min-h-[38px] px-3 rounded-lg bg-[#EFEFEF] dark:bg-[#242424] text-xs font-medium shrink-0"
                    >
                      Bỏ chặn
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Cloud Account Info & Security */}
        <section className="space-y-3 pt-4 border-t border-black/8 dark:border-white/8">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4" />
            <h2 className="text-sm font-semibold">Tài khoản Google Cloud</h2>
          </div>
          <div className="p-3.5 rounded-2xl bg-[#F7F7F7] dark:bg-[#141414] space-y-1">
            {visibleAccountEmail ? (
              <p className="text-sm font-medium truncate">{visibleAccountEmail}</p>
            ) : (
              <p className="text-sm font-medium truncate">
                Đăng nhập bằng @{user.username} và mật khẩu
              </p>
            )}
            <p className="text-xs text-[#595959] dark:text-[#B8B8B8] leading-relaxed">
              Tài khoản, danh bạ và lịch sử trò chuyện của bạn được đồng bộ bảo mật qua Google Cloud Firestore.
            </p>
          </div>

          {hasPasswordProvider && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowChangePw((v) => !v);
                    setPwError('');
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#EFEFEF] dark:bg-[#181818] text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{showChangePw ? 'Đóng đổi mật khẩu' : 'Đổi mật khẩu'}</span>
                </button>
                {pwFeedback && (
                  <span className="text-xs font-medium text-[#595959] dark:text-[#B8B8B8] inline-flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" />
                    {pwFeedback}
                  </span>
                )}
              </div>

              {showChangePw && (
                <form
                  onSubmit={handleChangePassword}
                  className="p-3.5 rounded-2xl bg-[#F7F7F7] dark:bg-[#141414] space-y-3"
                >
                  <div>
                    <label htmlFor="cur-pw" className="block text-xs font-medium mb-1">
                      Mật khẩu hiện tại
                    </label>
                    <input
                      id="cur-pw"
                      type="password"
                      autoComplete="current-password"
                      value={curPw}
                      onChange={(e) => setCurPw(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#0D0D0D] border border-black/10 dark:border-white/10 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="new-pw" className="block text-xs font-medium mb-1">
                      Mật khẩu mới
                    </label>
                    <input
                      id="new-pw"
                      type="password"
                      autoComplete="new-password"
                      value={newPw}
                      onChange={(e) => setNewPw(e.target.value)}
                      placeholder={vi.auth.passwordPlaceholder}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#0D0D0D] border border-black/10 dark:border-white/10 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="confirm-new-pw" className="block text-xs font-medium mb-1">
                      Nhập lại mật khẩu mới
                    </label>
                    <input
                      id="confirm-new-pw"
                      type="password"
                      autoComplete="new-password"
                      value={confirmNewPw}
                      onChange={(e) => setConfirmNewPw(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#0D0D0D] border border-black/10 dark:border-white/10 text-sm"
                    />
                  </div>
                  {pwError && (
                    <p role="alert" className="text-xs font-medium underline">
                      {pwError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={pwBusy}
                    className="min-h-[42px] px-4 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold disabled:opacity-50"
                  >
                    {pwBusy ? 'Đang cập nhật…' : 'Cập nhật mật khẩu'}
                  </button>
                </form>
              )}
            </div>
          )}
        </section>

        {/* PWA Install & Update */}
        {(!isInstalled || needUpdate) && (
          <section className="space-y-3 pt-4 border-t border-black/8 dark:border-white/8">
            <h2 className="text-sm font-semibold">Ứng dụng trên thiết bị</h2>

            {needUpdate && (
              <div className="p-3.5 rounded-2xl bg-[#EFEFEF] dark:bg-[#1B1B1B] flex items-center justify-between gap-3">
                <span className="text-xs font-medium">{vi.settings.updateAvailable}</span>
                <button
                  type="button"
                  onClick={onUpdateApp}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{vi.settings.updateBtn}</span>
                </button>
              </div>
            )}

            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="w-full min-h-[46px] rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4" />
                <span>{vi.settings.installApp}</span>
              </button>
            )}

            {!isInstalled && !isInstallable && (
              <p className="text-xs text-[#595959] dark:text-[#B8B8B8] leading-relaxed">
                {isIOS
                  ? 'Để cài đặt trên iPhone/iPad: chạm nút Chia sẻ ở thanh dưới Safari, sau đó chọn “Thêm vào Màn hình chính”.'
                  : 'Để cài đặt ứng dụng: mở menu trình duyệt (trên HTTPS hoặc localhost) và chọn “Cài đặt ứng dụng” hoặc “Thêm vào Màn hình chính”.'}
              </p>
            )}
          </section>
        )}

        {/* Logout */}
        <section className="space-y-2.5 pt-4 pb-8 border-t border-black/8 dark:border-white/8">
          <button
            type="button"
            onClick={() => setConfirmLogout(true)}
            className="w-full min-h-[46px] rounded-xl bg-[#EFEFEF] dark:bg-[#1B1B1B] text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-90"
          >
            <LogOut className="w-4 h-4" />
            <span>{vi.settings.logout}</span>
          </button>
        </section>
      </div>

      <ConfirmDialog
        open={confirmLogout}
        title={vi.settings.logoutConfirmTitle}
        description="Bản nháp chưa gửi và dữ liệu riêng tư của phiên này sẽ được xóa khỏi trình duyệt."
        confirmLabel={vi.settings.logoutConfirmLeave}
        cancelLabel={vi.settings.logoutConfirmStay}
        onCancel={() => setConfirmLogout(false)}
        onConfirm={async () => {
          setConfirmLogout(false);
          await onLogout();
        }}
      />
    </div>
  );
};
