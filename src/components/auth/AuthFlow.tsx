import React, { useEffect, useState } from 'react';
import { signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import { ArrowLeft, LogOut } from 'lucide-react';
import { vi } from '../../i18n/vi';
import { auth, googleAuthProvider } from '../../lib/firebase';
import { claimUsernameAndCreateProfile, CloudActionError } from '../../lib/firestoreChat';
import { validateDisplayName, validateUsername } from '../../shared/validation';
import type { AuthUser } from '../../types/chat';
import { JoyLogo } from '../JoyLogo';

interface AuthFlowProps {
  firebaseUser: FirebaseUser | null;
  needsOnboarding: boolean;
  onProfileCreated: (user: AuthUser) => void;
}

export const AuthFlow: React.FC<AuthFlowProps> = ({
  firebaseUser,
  needsOnboarding,
  onProfileCreated,
}) => {
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // Onboarding state after Google sign-in for first-time users
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (firebaseUser && needsOnboarding) {
      setDisplayName((prev) => prev || firebaseUser.displayName || '');
      if (!username && firebaseUser.email) {
        const prefix = firebaseUser.email
          .split('@')[0]
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 20);
        if (prefix.length >= 3) {
          setUsername(prefix);
        }
      }
    }
  }, [firebaseUser, needsOnboarding]);

  const handleGoogleSignIn = async () => {
    if (authBusy) return;
    setAuthError('');
    setAuthBusy(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError('Bạn đã đóng cửa sổ đăng nhập Google.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Trình duyệt đang chặn cửa sổ đăng nhập Google. Vui lòng cho phép popup rồi thử lại.');
      } else {
        setAuthError('Không thể đăng nhập bằng Google lúc này. Vui lòng thử lại.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || savingProfile) return;

    const errs: Record<string, string> = {};
    const uCheck = validateUsername(username);
    if (!uCheck.valid && uCheck.error) errs.username = uCheck.error;

    const dCheck = validateDisplayName(displayName);
    if (!dCheck.valid && dCheck.error) errs.displayName = dCheck.error;

    if (Object.keys(errs).length > 0) {
      setFormErrors(errs);
      return;
    }

    setFormErrors({});
    setSavingProfile(true);
    try {
      const created = await claimUsernameAndCreateProfile({
        firebaseUser,
        rawUsername: username,
        rawDisplayName: displayName,
      });
      onProfileCreated(created);
    } catch (err) {
      if (err instanceof CloudActionError) {
        if (err.field) {
          setFormErrors({ [err.field]: err.message });
        } else {
          setFormErrors({ form: err.message });
        }
      } else {
        setFormErrors({ form: 'Không thể lưu hồ sơ lúc này. Vui lòng thử lại.' });
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSwitchAccount = async () => {
    setFormErrors({});
    setAuthError('');
    await signOut(auth);
  };

  if (firebaseUser && needsOnboarding) {
    return (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[#FFFFFF] dark:bg-[#0A0A0A] text-[#111111] dark:text-[#F5F5F5] px-5 py-8">
        <div className="w-full max-w-sm">
          <button
            type="button"
            onClick={handleSwitchAccount}
            className="min-h-[44px] -ml-2 px-2 inline-flex items-center gap-1.5 text-sm font-medium text-[#595959] dark:text-[#B8B8B8] hover:text-[#111111] dark:hover:text-[#F5F5F5]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Đổi tài khoản Google</span>
          </button>

          <div className="mt-3 flex items-center gap-3">
            <JoyLogo size={38} />
            <div>
              <h1 className="text-xl font-bold tracking-tight">Hoàn tất hồ sơ Joy</h1>
              {firebaseUser.email && (
                <p className="text-xs text-[#595959] dark:text-[#B8B8B8] truncate max-w-[260px]">
                  {firebaseUser.email}
                </p>
              )}
            </div>
          </div>

          <p className="mt-3 text-sm text-[#595959] dark:text-[#B8B8B8] leading-relaxed">
            Chọn một @tên_người_dùng duy nhất để bạn bè tìm kiếm và nhắn tin với bạn.
          </p>

          <form onSubmit={handleCompleteOnboarding} className="mt-5 space-y-4" noValidate>
            <div>
              <label htmlFor="onboard-username" className="block text-sm font-medium mb-1.5">
                {vi.auth.usernameLabel}
              </label>
              <input
                id="onboard-username"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={vi.auth.usernamePlaceholder}
                aria-invalid={Boolean(formErrors.username)}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
              />
              <p className="mt-1.5 text-xs text-[#595959] dark:text-[#B8B8B8]">
                {vi.auth.usernameHint}
              </p>
              {formErrors.username && (
                <p role="alert" className="mt-1 text-xs font-medium underline">
                  {formErrors.username}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="onboard-displayname" className="block text-sm font-medium mb-1.5">
                {vi.auth.displayNameLabel}
              </label>
              <input
                id="onboard-displayname"
                name="name"
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={vi.auth.displayNamePlaceholder}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
              />
              {formErrors.displayName && (
                <p role="alert" className="mt-1 text-xs font-medium underline">
                  {formErrors.displayName}
                </p>
              )}
            </div>

            {formErrors.form && (
              <p
                role="alert"
                className="text-sm font-medium bg-[#EFEFEF] dark:bg-[#242424] rounded-xl px-3.5 py-2.5"
              >
                {formErrors.form}
              </p>
            )}

            <button
              type="submit"
              disabled={savingProfile}
              className="w-full min-h-[48px] rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-[15px] font-semibold hover:opacity-90 disabled:opacity-50 transition"
            >
              {savingProfile ? 'Đang tạo hồ sơ…' : 'Vào hộp thư Joy'}
            </button>
          </form>

          <button
            type="button"
            onClick={handleSwitchAccount}
            className="mt-4 w-full min-h-[44px] rounded-xl text-xs font-medium text-[#595959] dark:text-[#B8B8B8] inline-flex items-center justify-center gap-1.5 hover:text-[#111111] dark:hover:text-[#F5F5F5]"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Đăng xuất khỏi tài khoản Google này</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[#FFFFFF] dark:bg-[#0A0A0A] text-[#111111] dark:text-[#F5F5F5] px-5 py-8">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center">
          <JoyLogo size={68} />
          <h1 className="mt-6 text-2xl font-bold tracking-tight text-[#111111] dark:text-[#F5F5F5]">
            {vi.appName}
          </h1>
          <p className="mt-2.5 text-[15px] leading-relaxed text-[#595959] dark:text-[#B8B8B8] max-w-xs">
            {vi.welcomeTagline}
          </p>

          <div className="mt-9 w-full flex flex-col gap-3">
            <button
              type="button"
              disabled={authBusy}
              onClick={handleGoogleSignIn}
              className="w-full min-h-[48px] px-4 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-[15px] font-semibold hover:opacity-90 active:scale-[0.99] disabled:opacity-50 transition inline-flex items-center justify-center gap-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:focus-visible:outline-[#F5F5F5]"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
                />
              </svg>
              <span>{authBusy ? 'Đang kết nối Google…' : 'Đăng nhập với Google'}</span>
            </button>

            <button
              type="button"
              disabled={authBusy}
              onClick={handleGoogleSignIn}
              className="w-full min-h-[48px] px-4 rounded-xl bg-[#EFEFEF] text-[#111111] dark:bg-[#1C1C1C] dark:text-[#F5F5F5] border border-black/10 dark:border-white/10 text-[15px] font-semibold hover:opacity-90 active:scale-[0.99] disabled:opacity-50 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:focus-visible:outline-[#F5F5F5]"
            >
              {vi.auth.register}
            </button>
          </div>

          {authError && (
            <p
              role="alert"
              className="mt-4 w-full text-sm font-medium bg-[#EFEFEF] dark:bg-[#242424] border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5 text-left"
            >
              {authError}
            </p>
          )}

          <p className="mt-6 text-xs leading-relaxed text-[#595959] dark:text-[#8E8E8E] max-w-xs">
            Tài khoản và lịch sử trò chuyện được lưu trữ bảo mật trên Google Cloud để đồng bộ tức thì giữa các thiết bị.
          </p>
        </div>
      </div>
    </div>
  );
};
