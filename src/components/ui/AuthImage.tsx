import React, { useEffect, useRef, useState } from 'react';
import { fetchAuthenticatedBlobUrl } from '../../lib/api';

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
  const isPrivateAttachment = src.startsWith('/api/attachments/');
  const [resolvedSrc, setResolvedSrc] = useState<string>(isPrivateAttachment ? '' : src);
  const createdBlobRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (isPrivateAttachment) {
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
          if (!cancelled) onFinalError?.();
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
  }, [src, isPrivateAttachment]);

  if (!resolvedSrc) {
    return <div className={rest.className} aria-hidden="true" />;
  }

  return <img src={resolvedSrc} onError={onError} referrerPolicy="no-referrer" {...rest} />;
};
