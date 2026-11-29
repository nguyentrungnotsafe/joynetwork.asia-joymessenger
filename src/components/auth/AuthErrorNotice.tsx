import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { firebaseProjectId } from '../../lib/firebase';
import { buildFirebaseAuthConsoleUrl, type AuthErrorState } from './authError';

interface AuthErrorNoticeProps {
  error: AuthErrorState;
  onUsePasswordAuth?: () => void;
  className?: string;
}

async function copyDomainToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for restricted webviews
  }

  if (typeof document === 'undefined') {
    return false;
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export const AuthErrorNotice: React.FC<AuthErrorNoticeProps> = ({
  error,
  onUsePasswordAuth,
  className = '',
}) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCopied(false);
  }, [error.hostname, error.message]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (error.kind === 'unauthorized-domain') {
    const hostname = error.hostname || (typeof window !== 'undefined' ? window.location.hostname : '');
    const consoleUrl = buildFirebaseAuthConsoleUrl(firebaseProjectId, 'settings');

    const handleCopy = async () => {
      if (!hostname) return;
      const ok = await copyDomainToClipboard(hostname);
      if (!ok) return;
      setCopied(true);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setCopied(false);
      }, 2000);
    };

    return (
      <div
        role="alert"
        className={`w-full rounded-xl bg-[#EFEFEF] dark:bg-[#1B1B1B] border border-black/15 dark:border-white/15 px-4 py-3.5 text-left ${className}`}
      >
        <p className="text-sm font-medium leading-relaxed text-[#111111] dark:text-[#F5F5F5]">
          {error.message}
        </p>

        <p className="mt-2 text-xs leading-relaxed text-[#595959] dark:text-[#B8B8B8]">
          Mở Firebase Console → Authentication → Settings → Authorized domains → Add domain
          {hostname ? (
            <>
              {' '}
              rồi dán{' '}
              <span className="font-mono font-medium text-[#111111] dark:text-[#F5F5F5]">
                {hostname}
              </span>
              .
            </>
          ) : (
            '.'
          )}
        </p>

        <div className="mt-3 flex flex-col sm:flex-row gap-2">
          {hostname && (
            <button
              type="button"
              onClick={handleCopy}
              className="flex-1 min-h-[44px] px-3.5 rounded-lg bg-[#FFFFFF] dark:bg-[#262626] border border-black/12 dark:border-white/15 text-xs font-semibold text-[#111111] dark:text-[#F5F5F5] hover:opacity-90 active:scale-[0.99] transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:focus-visible:outline-[#F5F5F5]"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{copied ? 'Đã sao chép' : 'Sao chép tên miền'}</span>
            </button>
          )}

          <a
            href={consoleUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-h-[44px] px-3.5 rounded-lg bg-[#111111] text-[#FFFFFF] dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold hover:opacity-90 active:scale-[0.99] transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:focus-visible:outline-[#F5F5F5]"
          >
            <span>Mở Firebase Console</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </a>
        </div>

        {onUsePasswordAuth && (
          <button
            type="button"
            onClick={onUsePasswordAuth}
            className="mt-2 w-full min-h-[44px] px-3 rounded-lg text-xs font-medium text-[#595959] dark:text-[#B8B8B8] hover:text-[#111111] dark:hover:text-[#F5F5F5] underline underline-offset-4 transition"
          >
            Đăng nhập bằng Tên người dùng / Email
          </button>
        )}
      </div>
    );
  }

  if (error.kind === 'operation-not-allowed') {
    const consoleUrl = buildFirebaseAuthConsoleUrl(firebaseProjectId, 'providers');
    return (
      <div
        role="alert"
        className={`w-full rounded-xl bg-[#EFEFEF] dark:bg-[#1B1B1B] border border-black/15 dark:border-white/15 px-4 py-3.5 text-left ${className}`}
      >
        <p className="text-sm font-medium leading-relaxed text-[#111111] dark:text-[#F5F5F5]">
          {error.message}
        </p>
        <a
          href={consoleUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 w-full min-h-[44px] px-3.5 rounded-lg bg-[#111111] text-[#FFFFFF] dark:bg-[#F5F5F5] dark:text-[#0A0A0A] text-xs font-semibold hover:opacity-90 transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:focus-visible:outline-[#F5F5F5]"
        >
          <span>Mở Firebase Sign-in method</span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
        </a>
      </div>
    );
  }

  return (
    <p
      role="alert"
      className={`w-full text-sm font-medium bg-[#EFEFEF] dark:bg-[#242424] border border-black/15 dark:border-white/15 rounded-xl px-3.5 py-2.5 text-left ${className}`}
    >
      {error.message}
    </p>
  );
};
