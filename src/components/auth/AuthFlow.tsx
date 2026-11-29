import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { ArrowLeft, Eye, EyeOff, LogOut } from 'lucide-react';
import { vi } from '../../i18n/vi';
import {
  buildUsernameAuthEmail,
  decryptAuthEmailForUsername,
  encryptAuthEmailForUsername,
  isSyntheticAuthEmail,
} from '../../lib/authCrypto';
import { auth, googleAuthProvider } from '../../lib/firebase';
import {
  claimUsernameAndCreateProfile,
  CloudActionError,
  getMyProfile,
  getUsernameAuthHint,
  isUsernameAvailable,
  upsertUsernameAuthHint,
} from '../../lib/firestoreChat';
import {
  looksLikeEmail,
  validateDisplayName,
  validateEmail,
  validatePassword,
  validateUsername,
} from '../../shared/validation';
import type { AuthUser } from '../../types/chat';
import { JoyLogo } from '../JoyLogo';

interface AuthFlowProps {
  firebaseUser: FirebaseUser | null;
  needsOnboarding: boolean;
  onProfileCreated: (user: AuthUser) => void;
}

type AuthScreen = 'welcome' | 'login' | 'register' | 'forgot';
type RegisterMethod = 'username' | 'email';

function mapFirebaseAuthError(err: unknown, context: 'google' | 'login' | 'register' | 'forgot'): string {
  const code = (err as any)?.code || '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Bạn đã đóng cửa sổ đăng nhập Google.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Trình duyệt đang chặn cửa sổ đăng nhập Google. Vui lòng cho phép popup rồi thử lại.';
  }
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    return `Tên miền "${host}" chưa được cấp phép trong Firebase Authentication (Authorized domains). Hãy thêm tên miền này trong Firebase Console để đăng nhập.`;
  }
  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    return 'Phương thức đăng nhập Email/Mật khẩu chưa được bật trên dự án Firebase. Vui lòng bật Email/Password trong Firebase Console (Authentication → Sign-in method).';
  }
  if (code === 'auth/email-already-in-use') {
    return 'Tài khoản hoặc email này đã được đăng ký. Vui lòng đăng nhập hoặc chọn thông tin khác.';
  }
  if (code === 'auth/invalid-email') {
    return 'Email chưa đúng định dạng.';
  }
  if (code === 'auth/weak-password') {
    return 'Mật khẩu quá yếu. Vui lòng chọn mật khẩu từ 8 ký tự trở lên.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return vi.auth.invalidCredentials;
  }
  if (code === 'auth/too-many-requests') {
    return 'Bạn đã thử quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Không thể kết nối tới máy chủ xác thực. Vui lòng kiểm tra kết nối mạng.';
  }

  if (context === 'google') return 'Không thể đăng nhập bằng Google lúc này. Vui lòng thử lại.';
  if (context === 'forgot') return 'Không thể gửi email đặt lại mật khẩu lúc này. Vui lòng thử lại.';
  if (context === 'register') return 'Không thể tạo tài khoản lúc này. Vui lòng thử lại.';
  return 'Không thể đăng nhập lúc này. Vui lòng thử lại.';
}

export const AuthFlow: React.FC<AuthFlowProps> = ({
  firebaseUser,
  needsOnboarding,
  onProfileCreated,
}) => {
  const [screen, setScreen] = useState<AuthScreen>('welcome');
  const [registerMethod, setRegisterMethod] = useState<RegisterMethod>('username');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // Login form state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);

  // Register form state
  const [regEmail, setRegEmail] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regDisplayName, setRegDisplayName] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPw, setShowRegPw] = useState(false);
  const [showRegConfirmPw, setShowRegConfirmPw] = useState(false);
  const [regErrors, setRegErrors] = useState<Record<string, string>>({});

  // Forgot password state
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotMessage, setForgotMessage] = useState('');

  // Onboarding state after Google sign-in (or incomplete profile)
  const [onboardUsername, setOnboardUsername] = useState('');
  const [onboardDisplayName, setOnboardDisplayName] = useState('');
  const [onboardErrors, setOnboardErrors] = useState<Record<string, string>>({});
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (firebaseUser && needsOnboarding) {
      setOnboardDisplayName((prev) => prev || firebaseUser.displayName || '');
      if (
        !onboardUsername &&
        firebaseUser.email &&
        !isSyntheticAuthEmail(firebaseUser.email)
      ) {
        const prefix = firebaseUser.email
          .split('@')[0]
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 20);
        if (prefix.length >= 3) {
          setOnboardUsername(prefix);
        }
      }
    }
  }, [firebaseUser, needsOnboarding]);

  const navigateScreen = (next: AuthScreen) => {
    setScreen(next);
    setAuthError('');
    setRegErrors({});
    setForgotMessage('');
  };

  const handleGoogleSignIn = async () => {
    if (authBusy) return;
    setAuthError('');
    setAuthBusy(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err, 'google'));
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;

    const rawId = loginIdentifier.trim();
    if (!rawId) {
      setAuthError('Vui lòng nhập tên người dùng hoặc email.');
      return;
    }
    if (!loginPassword) {
      setAuthError('Vui lòng nhập mật khẩu.');
      return;
    }

    setAuthError('');
    setAuthBusy(true);

    try {
      if (looksLikeEmail(rawId)) {
        const emailCheck = validateEmail(rawId);
        if (!emailCheck.valid) {
          setAuthError(emailCheck.error || 'Email chưa đúng định dạng.');
          return;
        }
        const cred = await signInWithEmailAndPassword(auth, emailCheck.normalized, loginPassword);
        // Keep @username -> encrypted email hint synced if user previously reset password via email
        void (async () => {
          try {
            const prof = await getMyProfile(cred.user.uid);
            if (prof && !isSyntheticAuthEmail(cred.user.email)) {
              const existingHint = await getUsernameAuthHint(prof.username);
              const decrypted = existingHint
                ? await decryptAuthEmailForUsername(
                    prof.username,
                    loginPassword,
                    existingHint.encryptedEmail,
                    existingHint.iv
                  )
                : null;
              if (!decrypted) {
                const wrapped = await encryptAuthEmailForUsername(
                  prof.username,
                  loginPassword,
                  emailCheck.normalized
                );
                await upsertUsernameAuthHint({
                  uid: cred.user.uid,
                  username: prof.username,
                  encryptedEmail: wrapped.encryptedEmail,
                  iv: wrapped.iv,
                });
              }
            }
          } catch {
            // Non-blocking sync
          }
        })();
      } else {
        const uCheck = validateUsername(rawId);
        if (!uCheck.valid) {
          setAuthError(uCheck.error || 'Tên người dùng không hợp lệ.');
          return;
        }

        const hint = await getUsernameAuthHint(uCheck.normalized);
        let authEmailToTry: string | null = null;
        if (hint) {
          authEmailToTry = await decryptAuthEmailForUsername(
            uCheck.normalized,
            loginPassword,
            hint.encryptedEmail,
            hint.iv
          );
          if (!authEmailToTry) {
            setAuthError(vi.auth.invalidCredentials);
            return;
          }
        } else {
          authEmailToTry = buildUsernameAuthEmail(uCheck.normalized);
        }

        await signInWithEmailAndPassword(auth, authEmailToTry, loginPassword);
      }
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err, 'login'));
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;

    const errs: Record<string, string> = {};
    let normalizedEmail = '';
    if (registerMethod === 'email') {
      const emailCheck = validateEmail(regEmail);
      if (!emailCheck.valid && emailCheck.error) {
        errs.email = emailCheck.error;
      } else {
        normalizedEmail = emailCheck.normalized;
      }
    }

    const uCheck = validateUsername(regUsername);
    if (!uCheck.valid && uCheck.error) errs.username = uCheck.error;

    const dCheck = validateDisplayName(regDisplayName);
    if (!dCheck.valid && dCheck.error) errs.displayName = dCheck.error;

    const pCheck = validatePassword(regPassword);
    if (!pCheck.valid && pCheck.error) errs.password = pCheck.error;

    if (regPassword !== regConfirmPassword) {
      errs.confirmPassword = vi.auth.passwordMismatch;
    }

    if (Object.keys(errs).length > 0) {
      setRegErrors(errs);
      return;
    }

    setRegErrors({});
    setAuthError('');
    setAuthBusy(true);

    try {
      const available = await isUsernameAvailable(uCheck.normalized);
      if (!available) {
        setRegErrors({ username: 'Tên người dùng này đã có người sử dụng.' });
        return;
      }

      const authEmail =
        registerMethod === 'email'
          ? normalizedEmail
          : buildUsernameAuthEmail(uCheck.normalized);

      const cred = await createUserWithEmailAndPassword(auth, authEmail, regPassword);
      const authEmailHint =
        registerMethod === 'email'
          ? await encryptAuthEmailForUsername(uCheck.normalized, regPassword, normalizedEmail)
          : null;

      const created = await claimUsernameAndCreateProfile({
        firebaseUser: cred.user,
        rawUsername: uCheck.normalized,
        rawDisplayName: dCheck.cleaned || uCheck.normalized,
        contactEmail: registerMethod === 'email' ? normalizedEmail : '',
        authEmailHint,
      });

      onProfileCreated(created);
    } catch (err) {
      if (err instanceof CloudActionError) {
        if (err.field) {
          setRegErrors({ [err.field]: err.message });
        } else {
          setRegErrors({ form: err.message });
        }
      } else {
        const msg = mapFirebaseAuthError(err, 'register');
        if ((err as any)?.code === 'auth/email-already-in-use') {
          if (registerMethod === 'email') {
            setRegErrors({ email: 'Email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng email khác.' });
          } else {
            setRegErrors({ username: 'Tên người dùng này đã có người sử dụng.' });
          }
        } else {
          setRegErrors({ form: msg });
        }
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;

    const emailCheck = validateEmail(forgotEmail);
    if (!emailCheck.valid) {
      setAuthError(emailCheck.error || 'Email chưa đúng định dạng.');
      return;
    }

    setAuthError('');
    setForgotMessage('');
    setAuthBusy(true);

    try {
      await sendPasswordResetEmail(auth, emailCheck.normalized);
      setForgotMessage(
        'Nếu email này đã được đăng ký, liên kết đặt lại mật khẩu đã được gửi tới hộp thư của bạn.'
      );
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err, 'forgot'));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || savingProfile) return;

    const errs: Record<string, string> = {};
    const uCheck = validateUsername(onboardUsername);
    if (!uCheck.valid && uCheck.error) errs.username = uCheck.error;

    const dCheck = validateDisplayName(onboardDisplayName);
    if (!dCheck.valid && dCheck.error) errs.displayName = dCheck.error;

    if (Object.keys(errs).length > 0) {
      setOnboardErrors(errs);
      return;
    }

    setOnboardErrors({});
    setSavingProfile(true);
    try {
      const contactEmail = isSyntheticAuthEmail(firebaseUser.email)
        ? ''
        : (firebaseUser.email || '').trim().toLowerCase();
      const created = await claimUsernameAndCreateProfile({
        firebaseUser,
        rawUsername: onboardUsername,
        rawDisplayName: onboardDisplayName,
        contactEmail,
      });
      onProfileCreated(created);
    } catch (err) {
      if (err instanceof CloudActionError) {
        if (err.field) {
          setOnboardErrors({ [err.field]: err.message });
        } else {
          setOnboardErrors({ form: err.message });
        }
      } else {
        setOnboardErrors({ form: 'Không thể lưu hồ sơ lúc này. Vui lòng thử lại.' });
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSwitchAccount = async () => {
    setOnboardErrors({});
    setAuthError('');
    await signOut(auth);
  };

  if (firebaseUser && needsOnboarding) {
    const visibleEmail =
      firebaseUser.email && !isSyntheticAuthEmail(firebaseUser.email) ? firebaseUser.email : '';

    return (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[#FFFFFF] dark:bg-[#0A0A0A] text-[#111111] dark:text-[#F5F5F5] px-5 py-8">
        <div className="w-full max-w-sm">
          <button
            type="button"
            onClick={handleSwitchAccount}
            className="min-h-[44px] -ml-2 px-2 inline-flex items-center gap-1.5 text-sm font-medium text-[#595959] dark:text-[#B8B8B8] hover:text-[#111111] dark:hover:text-[#F5F5F5]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Đổi tài khoản</span>
          </button>

          <div className="mt-3 flex items-center gap-3">
            <JoyLogo size={38} />
            <div>
              <h1 className="text-xl font-bold tracking-tight">Hoàn tất hồ sơ Joy</h1>
              {visibleEmail && (
                <p className="text-xs text-[#595959] dark:text-[#B8B8B8] truncate max-w-[260px]">
                  {visibleEmail}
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
                value={onboardUsername}
                onChange={(e) => setOnboardUsername(e.target.value)}
                placeholder={vi.auth.usernamePlaceholder}
                aria-invalid={Boolean(onboardErrors.username)}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
              />
              <p className="mt-1.5 text-xs text-[#595959] dark:text-[#B8B8B8]">
                {vi.auth.usernameHint}
              </p>
              {onboardErrors.username && (
                <p role="alert" className="mt-1 text-xs font-medium underline">
                  {onboardErrors.username}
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
                value={onboardDisplayName}
                onChange={(e) => setOnboardDisplayName(e.target.value)}
                placeholder={vi.auth.displayNamePlaceholder}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
              />
              {onboardErrors.displayName && (
                <p role="alert" className="mt-1 text-xs font-medium underline">
                  {onboardErrors.displayName}
                </p>
              )}
            </div>

            {onboardErrors.form && (
              <p
                role="alert"
                className="text-sm font-medium bg-[#EFEFEF] dark:bg-[#242424] rounded-xl px-3.5 py-2.5"
              >
                {onboardErrors.form}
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
            <span>Đăng xuất khỏi tài khoản này</span>
          </button>
        </div>
      </div>
    );
  }

  if (screen === 'login') {
    return (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[#FFFFFF] dark:bg-[#0A0A0A] text-[#111111] dark:text-[#F5F5F5] px-5 py-8">
        <div className="w-full max-w-sm">
          <button
            type="button"
            onClick={() => navigateScreen('welcome')}
            className="min-h-[44px] -ml-2 px-2 inline-flex items-center gap-1.5 text-sm font-medium text-[#595959] dark:text-[#B8B8B8] hover:text-[#111111] dark:hover:text-[#F5F5F5]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại</span>
          </button>

          <div className="mt-3 flex items-center gap-3">
            <JoyLogo size={36} />
            <h1 className="text-2xl font-bold tracking-tight">{vi.auth.login}</h1>
          </div>

          <form onSubmit={handlePasswordLogin} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="login-identifier" className="block text-sm font-medium mb-1.5">
                {vi.auth.usernameLoginLabel}
              </label>
              <input
                id="login-identifier"
                name="identifier"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={loginIdentifier}
                onChange={(e) => setLoginIdentifier(e.target.value)}
                placeholder={vi.auth.usernameLoginPlaceholder}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="login-password" className="block text-sm font-medium">
                  {vi.auth.passwordLabel}
                </label>
                <button
                  type="button"
                  onClick={() => navigateScreen('forgot')}
                  className="text-xs font-medium text-[#595959] dark:text-[#B8B8B8] hover:underline"
                >
                  {vi.auth.forgotPassword}
                </button>
              </div>
              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showLoginPw ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder={vi.auth.passwordPlaceholder}
                  className="w-full min-h-[46px] pl-3.5 pr-12 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPw((v) => !v)}
                  aria-label={showLoginPw ? vi.auth.hidePassword : vi.auth.showPassword}
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-[#595959] dark:text-[#B8B8B8]"
                >
                  {showLoginPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {authError && (
              <p
                role="alert"
                className="text-sm font-medium bg-[#EFEFEF] dark:bg-[#242424] border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5"
              >
                {authError}
              </p>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full min-h-[48px] rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-[15px] font-semibold hover:opacity-90 disabled:opacity-50 transition"
            >
              {authBusy ? 'Đang đăng nhập…' : vi.auth.login}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="flex-1 h-px bg-black/10 dark:bg-white/10" />
            <span className="text-xs text-[#595959] dark:text-[#8E8E8E]">hoặc</span>
            <div className="flex-1 h-px bg-black/10 dark:bg-white/10" />
          </div>

          <button
            type="button"
            disabled={authBusy}
            onClick={handleGoogleSignIn}
            className="w-full min-h-[46px] px-4 rounded-xl bg-[#EFEFEF] text-[#111111] dark:bg-[#181818] dark:text-[#F5F5F5] border border-black/10 dark:border-white/10 text-sm font-semibold hover:opacity-90 disabled:opacity-50 transition inline-flex items-center justify-center gap-2.5"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
              />
            </svg>
            <span>Tiếp tục với Google</span>
          </button>

          <button
            type="button"
            onClick={() => navigateScreen('register')}
            className="mt-5 w-full min-h-[44px] text-sm font-medium text-[#595959] dark:text-[#B8B8B8] hover:text-[#111111] dark:hover:text-[#F5F5F5]"
          >
            {vi.auth.noAccountYet}
          </button>
        </div>
      </div>
    );
  }

  if (screen === 'register') {
    return (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[#FFFFFF] dark:bg-[#0A0A0A] text-[#111111] dark:text-[#F5F5F5] px-5 py-8">
        <div className="w-full max-w-sm">
          <button
            type="button"
            onClick={() => navigateScreen('welcome')}
            className="min-h-[44px] -ml-2 px-2 inline-flex items-center gap-1.5 text-sm font-medium text-[#595959] dark:text-[#B8B8B8] hover:text-[#111111] dark:hover:text-[#F5F5F5]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại</span>
          </button>

          <div className="mt-2 flex items-center gap-3">
            <JoyLogo size={36} />
            <h1 className="text-2xl font-bold tracking-tight">{vi.auth.register}</h1>
          </div>

          <div
            role="tablist"
            aria-label="Phương thức tạo tài khoản"
            className="mt-5 grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#EFEFEF] dark:bg-[#161616]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={registerMethod === 'username'}
              onClick={() => {
                setRegisterMethod('username');
                setRegErrors({});
              }}
              className={`min-h-[40px] rounded-lg text-sm font-medium transition-colors ${
                registerMethod === 'username'
                  ? 'bg-white dark:bg-[#282828] text-[#111111] dark:text-[#F5F5F5] shadow-sm'
                  : 'text-[#595959] dark:text-[#B8B8B8]'
              }`}
            >
              Tên người dùng
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={registerMethod === 'email'}
              onClick={() => {
                setRegisterMethod('email');
                setRegErrors({});
              }}
              className={`min-h-[40px] rounded-lg text-sm font-medium transition-colors ${
                registerMethod === 'email'
                  ? 'bg-white dark:bg-[#282828] text-[#111111] dark:text-[#F5F5F5] shadow-sm'
                  : 'text-[#595959] dark:text-[#B8B8B8]'
              }`}
            >
              Email
            </button>
          </div>

          <form onSubmit={handlePasswordRegister} className="mt-4 space-y-3.5" noValidate>
            {registerMethod === 'email' && (
              <div>
                <label htmlFor="reg-email" className="block text-sm font-medium mb-1">
                  {vi.auth.emailLabel}
                </label>
                <input
                  id="reg-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder={vi.auth.emailPlaceholder}
                  aria-invalid={Boolean(regErrors.email)}
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
                />
                {regErrors.email && (
                  <p role="alert" className="mt-1 text-xs font-medium underline">
                    {regErrors.email}
                  </p>
                )}
              </div>
            )}

            <div>
              <label htmlFor="reg-username" className="block text-sm font-medium mb-1">
                {vi.auth.usernameLabel}
              </label>
              <input
                id="reg-username"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={regUsername}
                onChange={(e) => setRegUsername(e.target.value)}
                placeholder={vi.auth.usernamePlaceholder}
                aria-invalid={Boolean(regErrors.username)}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
              />
              <p className="mt-1 text-xs text-[#595959] dark:text-[#B8B8B8]">
                {vi.auth.usernameHint}
              </p>
              {regErrors.username && (
                <p role="alert" className="mt-1 text-xs font-medium underline">
                  {regErrors.username}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="reg-displayname" className="block text-sm font-medium mb-1">
                {vi.auth.displayNameLabel}
              </label>
              <input
                id="reg-displayname"
                name="name"
                type="text"
                autoComplete="name"
                value={regDisplayName}
                onChange={(e) => setRegDisplayName(e.target.value)}
                placeholder={vi.auth.displayNamePlaceholder}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
              />
              {regErrors.displayName && (
                <p role="alert" className="mt-1 text-xs font-medium underline">
                  {regErrors.displayName}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="reg-password" className="block text-sm font-medium mb-1">
                {vi.auth.passwordLabel}
              </label>
              <div className="relative">
                <input
                  id="reg-password"
                  name="new-password"
                  type={showRegPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder={vi.auth.passwordPlaceholder}
                  aria-invalid={Boolean(regErrors.password)}
                  className="w-full min-h-[46px] pl-3.5 pr-12 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
                />
                <button
                  type="button"
                  onClick={() => setShowRegPw((v) => !v)}
                  aria-label={showRegPw ? vi.auth.hidePassword : vi.auth.showPassword}
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-[#595959] dark:text-[#B8B8B8]"
                >
                  {showRegPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {regErrors.password && (
                <p role="alert" className="mt-1 text-xs font-medium underline">
                  {regErrors.password}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="reg-confirm-password" className="block text-sm font-medium mb-1">
                {vi.auth.confirmPasswordLabel}
              </label>
              <div className="relative">
                <input
                  id="reg-confirm-password"
                  name="confirm-password"
                  type={showRegConfirmPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={regConfirmPassword}
                  onChange={(e) => setRegConfirmPassword(e.target.value)}
                  placeholder={vi.auth.confirmPasswordPlaceholder}
                  aria-invalid={Boolean(regErrors.confirmPassword)}
                  className="w-full min-h-[46px] pl-3.5 pr-12 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
                />
                <button
                  type="button"
                  onClick={() => setShowRegConfirmPw((v) => !v)}
                  aria-label={showRegConfirmPw ? vi.auth.hidePassword : vi.auth.showPassword}
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-[#595959] dark:text-[#B8B8B8]"
                >
                  {showRegConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {regErrors.confirmPassword && (
                <p role="alert" className="mt-1 text-xs font-medium underline">
                  {regErrors.confirmPassword}
                </p>
              )}
            </div>

            {(regErrors.form || authError) && (
              <p
                role="alert"
                className="text-sm font-medium bg-[#EFEFEF] dark:bg-[#242424] border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5"
              >
                {regErrors.form || authError}
              </p>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full min-h-[48px] rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-[15px] font-semibold hover:opacity-90 disabled:opacity-50 transition"
            >
              {authBusy ? 'Đang tạo tài khoản…' : vi.auth.register}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="flex-1 h-px bg-black/10 dark:bg-white/10" />
            <span className="text-xs text-[#595959] dark:text-[#8E8E8E]">hoặc</span>
            <div className="flex-1 h-px bg-black/10 dark:bg-white/10" />
          </div>

          <button
            type="button"
            disabled={authBusy}
            onClick={handleGoogleSignIn}
            className="w-full min-h-[46px] px-4 rounded-xl bg-[#EFEFEF] text-[#111111] dark:bg-[#181818] dark:text-[#F5F5F5] border border-black/10 dark:border-white/10 text-sm font-semibold hover:opacity-90 disabled:opacity-50 transition inline-flex items-center justify-center gap-2.5"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
              />
            </svg>
            <span>Tiếp tục với Google</span>
          </button>

          <button
            type="button"
            onClick={() => navigateScreen('login')}
            className="mt-4 w-full min-h-[44px] text-sm font-medium text-[#595959] dark:text-[#B8B8B8] hover:text-[#111111] dark:hover:text-[#F5F5F5]"
          >
            {vi.auth.alreadyHaveAccount}
          </button>
        </div>
      </div>
    );
  }

  if (screen === 'forgot') {
    return (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[#FFFFFF] dark:bg-[#0A0A0A] text-[#111111] dark:text-[#F5F5F5] px-5 py-8">
        <div className="w-full max-w-sm">
          <button
            type="button"
            onClick={() => navigateScreen('login')}
            className="min-h-[44px] -ml-2 px-2 inline-flex items-center gap-1.5 text-sm font-medium text-[#595959] dark:text-[#B8B8B8] hover:text-[#111111] dark:hover:text-[#F5F5F5]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{vi.auth.backToLogin}</span>
          </button>

          <div className="mt-3 flex items-center gap-3">
            <JoyLogo size={36} />
            <h1 className="text-xl font-bold tracking-tight">{vi.auth.recoveryTitle}</h1>
          </div>

          <p className="mt-3 text-sm text-[#595959] dark:text-[#B8B8B8] leading-relaxed">
            {vi.auth.recoverySubtitle}
          </p>

          <form onSubmit={handleForgotPassword} className="mt-5 space-y-4" noValidate>
            <div>
              <label htmlFor="forgot-email" className="block text-sm font-medium mb-1.5">
                {vi.auth.emailLabel}
              </label>
              <input
                id="forgot-email"
                name="email"
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder={vi.auth.emailPlaceholder}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F7F7F7] dark:bg-[#141414] border border-black/10 dark:border-white/12 text-[16px] text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#111111] dark:focus:border-[#F5F5F5]"
              />
            </div>

            {authError && (
              <p
                role="alert"
                className="text-sm font-medium bg-[#EFEFEF] dark:bg-[#242424] border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5"
              >
                {authError}
              </p>
            )}

            {forgotMessage && (
              <p
                role="status"
                className="text-sm font-medium bg-[#EFEFEF] dark:bg-[#1A1A1A] border border-black/10 dark:border-white/12 rounded-xl px-3.5 py-2.5"
              >
                {forgotMessage}
              </p>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full min-h-[48px] rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-[15px] font-semibold hover:opacity-90 disabled:opacity-50 transition"
            >
              {authBusy ? 'Đang gửi…' : vi.auth.resetPasswordBtn}
            </button>
          </form>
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
              onClick={() => navigateScreen('login')}
              className="w-full min-h-[48px] px-4 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-[15px] font-semibold hover:opacity-90 active:scale-[0.99] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:focus-visible:outline-[#F5F5F5]"
            >
              {vi.auth.login}
            </button>

            <button
              type="button"
              onClick={() => navigateScreen('register')}
              className="w-full min-h-[48px] px-4 rounded-xl bg-[#EFEFEF] text-[#111111] dark:bg-[#1C1C1C] dark:text-[#F5F5F5] border border-black/10 dark:border-white/10 text-[15px] font-semibold hover:opacity-90 active:scale-[0.99] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:focus-visible:outline-[#F5F5F5]"
            >
              {vi.auth.register}
            </button>
          </div>

          <div className="my-5 w-full flex items-center gap-3">
            <div className="flex-1 h-px bg-black/10 dark:bg-white/10" />
            <span className="text-xs text-[#595959] dark:text-[#8E8E8E]">hoặc</span>
            <div className="flex-1 h-px bg-black/10 dark:bg-white/10" />
          </div>

          <button
            type="button"
            disabled={authBusy}
            onClick={handleGoogleSignIn}
            className="w-full min-h-[46px] px-4 rounded-xl bg-transparent text-[#111111] dark:text-[#F5F5F5] border border-black/15 dark:border-white/15 text-sm font-semibold hover:bg-black/4 dark:hover:bg-white/6 disabled:opacity-50 transition inline-flex items-center justify-center gap-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:focus-visible:outline-[#F5F5F5]"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
              />
            </svg>
            <span>{authBusy ? 'Đang kết nối Google…' : 'Tiếp tục với Google'}</span>
          </button>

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
