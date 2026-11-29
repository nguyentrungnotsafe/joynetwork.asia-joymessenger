import React, { useEffect, useRef, useState } from 'react';
import { fetchAuthenticatedBlobUrl } from '../../lib/api';
import { isFirestoreMediaUrl } from '../../lib/cloudMedia';

interface AuthImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: string;
  onFinalError?: () => void;
}

export const AuthImage: React.FC<AuthImageProps> = ({
  src,
  onFinalError,
  onError,
  ...rest
}) => {
  const isProtectedSrc = src.startsWith('/api/attachments/') || isFirestoreMediaUrl(src);
  const [resolvedSrc, setResolvedSrc] = useState<string>(isProtectedSrc ? '' : src);
  const [failed, setFailed] = useState(false);
  const createdBlobRef = useRef<string | null>(null);
  const onFinalErrorRef = useRef(onFinalError);

  useEffect(() => {
    onFinalErrorRef.current = onFinalError;
  }, [onFinalError]);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);

    if (isProtectedSrc) {
      setResolvedSrc('');
      fetchAuthenticatedBlobUrl(src)
        .then((blobUrl) => {
          if (cancelled) {
            URL.revokeObjectURL(blobUrl);
            return;
          }
          if (createdBlobRef.current) URL.revokeObjectURL(createdBlobRef.current);
          createdBlobRef.current = blobUrl;
          setResolvedSrc(blobUrl);
        })
        .catch(() => {
          if (!cancelled) {
            setFailed(true);
            onFinalErrorRef.current?.();
          }
        });
    } else {
      setResolvedSrc(src);
    }

    return () => {
      cancelled = true;
      if (createdBlobRef.current) {
        URL.revokeObjectURL(createdBlobRef.current);
        createdBlobRef.current = null;
      }
    };
  }, [src, isProtectedSrc]);

  if (failed) {
    return (
      <div
        className={`${rest.className || ''} flex items-center justify-center bg-black/10 dark:bg-white/10 text-xs text-[#595959] dark:text-[#B8B8B8] px-3 py-4 text-center`}
      >
        Không tải được ảnh
      </div>
    );
  }

  if (!resolvedSrc) {
    return (
      <div
        className={`${rest.className || ''} animate-pulse bg-black/10 dark:bg-white/10`}
        aria-hidden="true"
      />
    );
  }

  return (
    <img
      src={resolvedSrc}
      onError={(e) => {
        setFailed(true);
        onError?.(e);
        onFinalErrorRef.current?.();
      }}
      referrerPolicy="no-referrer"
      {...rest}
    />
  );
};
