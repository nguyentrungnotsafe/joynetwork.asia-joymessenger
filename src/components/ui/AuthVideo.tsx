import React, { useEffect, useRef, useState } from 'react';
import { Download, Film, RotateCcw } from 'lucide-react';
import { downloadAuthenticatedFile, fetchAuthenticatedBlobUrl } from '../../lib/api';
import { isFirestoreMediaUrl } from '../../lib/cloudMedia';
import { formatFileSize } from '../../shared/validation';

interface AuthVideoProps {
  src: string;
  originalName: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  isOutgoing: boolean;
}

export const AuthVideo: React.FC<AuthVideoProps> = ({
  src,
  originalName,
  sizeBytes,
  width,
  height,
  isOutgoing,
}) => {
  const isProtectedSrc = src.startsWith('/api/attachments/') || isFirestoreMediaUrl(src);
  const [resolvedSrc, setResolvedSrc] = useState<string>(isProtectedSrc ? '' : src);
  const [loading, setLoading] = useState<boolean>(isProtectedSrc);
  const [failed, setFailed] = useState<boolean>(false);
  const [downloading, setDownloading] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const createdBlobRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);

    if (isProtectedSrc) {
      setLoading(true);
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
          setLoading(false);
        })
        .catch(() => {
          if (!cancelled) {
            setFailed(true);
            setLoading(false);
          }
        });
    } else {
      setResolvedSrc(src);
      setLoading(false);
    }

    return () => {
      cancelled = true;
      if (createdBlobRef.current) {
        URL.revokeObjectURL(createdBlobRef.current);
        createdBlobRef.current = null;
      }
    };
  }, [src, isProtectedSrc, reloadTick]);

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      await downloadAuthenticatedFile(src, originalName || 'video.mp4');
    } catch {
      // Ignore transient download cancel
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="w-[260px] sm:w-[280px] max-w-full">
      <div
        className="rounded-xl overflow-hidden bg-black/90 border border-black/10 dark:border-white/15 flex items-center justify-center"
        style={{
          aspectRatio: width && height ? `${width} / ${height}` : '16 / 9',
          maxHeight: '300px',
        }}
      >
        {loading ? (
          <div className="flex flex-col items-center gap-1.5 text-white/75 text-xs px-3 py-6">
            <Film className="w-5 h-5 animate-pulse" />
            <span>Đang tải video…</span>
          </div>
        ) : failed || !resolvedSrc ? (
          <button
            type="button"
            onClick={() => setReloadTick((v) => v + 1)}
            className="min-h-[44px] px-3 py-2 flex items-center gap-1.5 text-xs font-medium text-white/90 hover:underline"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Không tải được video · Thử lại</span>
          </button>
        ) : (
          <video
            src={resolvedSrc}
            controls
            playsInline
            preload="metadata"
            onError={() => setFailed(true)}
            className="w-full h-full max-h-[300px] object-contain bg-black"
          />
        )}
      </div>

      <button
        type="button"
        onClick={handleDownload}
        disabled={downloading}
        className={`mt-1.5 w-full min-h-[38px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left border transition-opacity disabled:opacity-60 ${
          isOutgoing
            ? 'bg-white/10 border-white/15 dark:bg-black/10 dark:border-black/15'
            : 'bg-black/5 border-black/10 dark:bg-white/5 dark:border-white/10'
        }`}
      >
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium truncate">{originalName}</p>
          <p className="text-[11px] opacity-75 tabular-nums">
            {formatFileSize(sizeBytes)}
            {downloading ? ' · Đang tải xuống…' : ''}
          </p>
        </div>
        <Download className="w-4 h-4 shrink-0 opacity-80" />
      </button>
    </div>
  );
};
