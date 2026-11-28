import React from 'react';
import { RefreshCw } from 'lucide-react';
import { JoyLogo } from './JoyLogo';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly = 'Ứng dụng gặp sự cố kết nối dữ liệu đám mây.';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && typeof parsed.error === 'string') {
        if (parsed.error.includes('Quota exceeded')) {
          friendly = 'Hệ thống tạm thời vượt quá hạn mức miễn phí hôm nay. Vui lòng thử lại sau.';
        } else if (parsed.error.includes('Missing or insufficient permissions')) {
          friendly = 'Bạn không có quyền thực hiện thao tác này hoặc phiên đăng nhập đã thay đổi.';
        }
      }
    } catch {
      if (error.message) {
        friendly = error.message;
      }
    }
    return { hasError: true, errorMessage: friendly };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[#FFFFFF] dark:bg-[#0A0A0A] text-[#111111] dark:text-[#F5F5F5] px-6 text-center">
          <JoyLogo size={56} />
          <h1 className="mt-5 text-lg font-bold">Đã xảy ra sự cố</h1>
          <p className="mt-2 text-sm text-[#595959] dark:text-[#B8B8B8] max-w-sm leading-relaxed">
            {this.state.errorMessage}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 min-h-[44px] px-5 rounded-xl bg-[#111111] text-white dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-sm font-semibold inline-flex items-center gap-2 hover:opacity-90"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Tải lại ứng dụng</span>
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
