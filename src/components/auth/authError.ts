import { vi } from '../../i18n/vi';

export type AuthErrorKind = 'unauthorized-domain' | 'operation-not-allowed' | 'generic';

export interface AuthErrorState {
  message: string;
  kind: AuthErrorKind;
  hostname?: string;
}

export function buildFirebaseAuthConsoleUrl(
  projectId: string,
  section: 'settings' | 'providers' = 'settings'
): string {
  const cleanProjectId = projectId.trim();
  if (!cleanProjectId) {
    return 'https://console.firebase.google.com/';
  }
  return `https://console.firebase.google.com/project/${encodeURIComponent(cleanProjectId)}/authentication/${section}`;
}

export function mapFirebaseAuthError(
  err: unknown,
  context: 'google' | 'login' | 'register' | 'forgot',
  hostnameOverride?: string
): AuthErrorState {
  const code = (err as { code?: string } | null)?.code || '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return { kind: 'generic', message: 'Bạn đã đóng cửa sổ đăng nhập Google.' };
  }
  if (code === 'auth/popup-blocked') {
    return {
      kind: 'generic',
      message: 'Trình duyệt đang chặn cửa sổ đăng nhập Google. Vui lòng cho phép popup rồi thử lại.',
    };
  }
  if (code === 'auth/unauthorized-domain') {
    const host =
      hostnameOverride !== undefined
        ? hostnameOverride
        : typeof window !== 'undefined'
          ? window.location.hostname
          : '';
    return {
      kind: 'unauthorized-domain',
      hostname: host,
      message: `Tên miền "${host || 'hiện tại'}" chưa được cấp phép trong Firebase Authentication (Authorized domains). Hãy thêm tên miền này trong Firebase Console để đăng nhập.`,
    };
  }
  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    return {
      kind: 'operation-not-allowed',
      message:
        'Phương thức đăng nhập này chưa được bật trên dự án Firebase. Vui lòng bật trong Firebase Console (Authentication → Sign-in method).',
    };
  }
  if (code === 'auth/email-already-in-use') {
    return {
      kind: 'generic',
      message: 'Tài khoản hoặc email này đã được đăng ký. Vui lòng đăng nhập hoặc chọn thông tin khác.',
    };
  }
  if (code === 'auth/invalid-email') {
    return { kind: 'generic', message: 'Email chưa đúng định dạng.' };
  }
  if (code === 'auth/weak-password') {
    return {
      kind: 'generic',
      message: 'Mật khẩu quá yếu. Vui lòng chọn mật khẩu từ 8 ký tự trở lên.',
    };
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return { kind: 'generic', message: vi.auth.invalidCredentials };
  }
  if (code === 'auth/too-many-requests') {
    return {
      kind: 'generic',
      message: 'Bạn đã thử quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      kind: 'generic',
      message: 'Không thể kết nối tới máy chủ xác thực. Vui lòng kiểm tra kết nối mạng.',
    };
  }

  if (context === 'google') {
    return { kind: 'generic', message: 'Không thể đăng nhập bằng Google lúc này. Vui lòng thử lại.' };
  }
  if (context === 'forgot') {
    return { kind: 'generic', message: 'Không thể gửi email đặt lại mật khẩu lúc này. Vui lòng thử lại.' };
  }
  if (context === 'register') {
    return { kind: 'generic', message: 'Không thể tạo tài khoản lúc này. Vui lòng thử lại.' };
  }
  return { kind: 'generic', message: 'Không thể đăng nhập lúc này. Vui lòng thử lại.' };
}
