import { doc, getDoc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import {
  inferMimeType,
  isImageMimeType,
  isSupportedUploadMimeType,
  isVideoMimeType,
} from '../shared/validation';
import type { AttachmentInfo } from '../types/chat';
import { auth, db } from './firebase';
import {
  base64ToUint8,
  isFirestoreMediaUrl,
  parseFirestoreAttachmentUrl,
  uint8ToBase64,
} from './mediaEncoding';

export { base64ToUint8, isFirestoreMediaUrl, uint8ToBase64 };

export const FIRESTORE_MAX_ATTACHMENT_BYTES = 12 * 1024 * 1024; // 12 MB (~35 chunks <= 50 max)
const CHUNK_RAW_BYTES = 360 * 1024; // ~480 KB base64 per doc (well under 1 MiB limit)
const CHUNKS_PER_BATCH = 8;

const resolvedBlobCache = new Map<
  string,
  Promise<{ blob: Blob; filename: string; mimeType: string }>
>();

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function readImageDimensions(
  blob: Blob
): Promise<{ width: number | null; height: number | null }> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return { width: null, height: null };
  }
  const objUrl = URL.createObjectURL(blob);
  try {
    return await new Promise((resolve) => {
      const img = new Image();
      const timeout = setTimeout(() => resolve({ width: null, height: null }), 4000);
      img.onload = () => {
        clearTimeout(timeout);
        resolve({
          width: img.naturalWidth || null,
          height: img.naturalHeight || null,
        });
      };
      img.onerror = () => {
        clearTimeout(timeout);
        resolve({ width: null, height: null });
      };
      img.src = objUrl;
    });
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

async function readVideoDimensions(
  blob: Blob
): Promise<{ width: number | null; height: number | null }> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { width: null, height: null };
  }
  const objUrl = URL.createObjectURL(blob);
  try {
    return await new Promise((resolve) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      const timeout = setTimeout(() => resolve({ width: null, height: null }), 4000);
      video.onloadedmetadata = () => {
        clearTimeout(timeout);
        resolve({
          width: video.videoWidth || null,
          height: video.videoHeight || null,
        });
      };
      video.onerror = () => {
        clearTimeout(timeout);
        resolve({ width: null, height: null });
      };
      video.src = objUrl;
    });
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

async function optimizeImageBlob(
  file: File,
  mimeType: string,
  options: { maxDimension: number; targetMaxBytes: number; initialQuality: number }
): Promise<{ blob: Blob; mimeType: string; width: number | null; height: number | null }> {
  const dims = await readImageDimensions(file);

  // Preserve animated GIFs or already-compact images
  if (
    mimeType === 'image/gif' ||
    typeof document === 'undefined' ||
    (file.size <= options.targetMaxBytes &&
      (!dims.width || dims.width <= options.maxDimension) &&
      (!dims.height || dims.height <= options.maxDimension))
  ) {
    return { blob: file, mimeType, width: dims.width, height: dims.height };
  }

  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = objUrl;
    });

    const srcW = img.naturalWidth || 1;
    const srcH = img.naturalHeight || 1;
    const scale = Math.min(1, options.maxDimension / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, mimeType, width: dims.width, height: dims.height };
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const outMime = mimeType === 'image/png' && file.size <= 300_000 ? 'image/png' : 'image/webp';
    let quality = options.initialQuality;
    let outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outMime, quality)
    );

    // Fallback to JPEG if browser lacks WebP encoding
    let finalMime = outMime;
    if (!outBlob || (outMime === 'image/webp' && outBlob.type !== 'image/webp')) {
      finalMime = 'image/jpeg';
      outBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, finalMime, quality)
      );
    }

    while (outBlob && outBlob.size > options.targetMaxBytes && quality > 0.45) {
      quality = Math.max(0.45, quality - 0.14);
      outBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, finalMime, quality)
      );
    }

    if (outBlob && (outBlob.size < file.size || scale < 1)) {
      return {
        blob: outBlob,
        mimeType: outBlob.type || finalMime,
        width: targetW,
        height: targetH,
      };
    }

    return { blob: file, mimeType, width: dims.width, height: dims.height };
  } catch {
    return { blob: file, mimeType, width: dims.width, height: dims.height };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

export async function uploadAvatarToFirestore(
  file: File,
  onProgress?: (percent: number) => void
): Promise<AttachmentInfo> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Vui lòng đăng nhập để tải ảnh lên.');
  }

  const mimeType = inferMimeType(file);
  if (!isSupportedUploadMimeType(mimeType, 'avatar')) {
    throw new Error('Ảnh đại diện chỉ hỗ trợ định dạng JPG, PNG, WebP hoặc GIF.');
  }

  if (file.size === 0) {
    throw new Error('Tệp rỗng (0 byte) không thể tải lên.');
  }

  onProgress?.(20);
  const optimized = await optimizeImageBlob(file, mimeType, {
    maxDimension: 360,
    targetMaxBytes: 320 * 1024,
    initialQuality: 0.84,
  });

  if (optimized.blob.size === 0) {
    throw new Error('Tệp rỗng (0 byte) không thể tải lên.');
  }
  if (optimized.blob.size > 480 * 1024) {
    throw new Error('Ảnh đại diện quá lớn. Vui lòng chọn ảnh nhỏ hơn.');
  }

  onProgress?.(55);
  const bytes = new Uint8Array(await optimized.blob.arrayBuffer());
  const dataBase64 = uint8ToBase64(bytes);
  if (dataBase64.length > 680_000) {
    throw new Error('Ảnh đại diện quá lớn. Vui lòng chọn ảnh nhỏ hơn.');
  }

  const avatarId = generateId();
  await setDoc(doc(db, 'avatars', avatarId), {
    uid: user.uid,
    mimeType: optimized.mimeType,
    sizeBytes: optimized.blob.size,
    width: optimized.width,
    height: optimized.height,
    dataBase64,
    createdAt: serverTimestamp(),
  });

  const url = `fsavatar://${avatarId}`;
  resolvedBlobCache.set(
    url,
    Promise.resolve({
      blob: optimized.blob,
      filename: file.name.slice(0, 180) || 'avatar.webp',
      mimeType: optimized.mimeType,
    })
  );

  onProgress?.(100);
  return {
    id: avatarId,
    originalName: file.name.slice(0, 180) || 'avatar',
    mimeType: optimized.mimeType,
    sizeBytes: optimized.blob.size,
    width: optimized.width,
    height: optimized.height,
    url,
    isImage: true,
  };
}

export async function uploadAttachmentToFirestore(
  file: File,
  conversationId: string,
  onProgress?: (percent: number) => void,
  voiceMeta?: { durationMs?: number | null; waveform?: number[] | null }
): Promise<AttachmentInfo> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Vui lòng đăng nhập để tải tệp lên.');
  }

  const rawMime = inferMimeType(file);
  if (!isSupportedUploadMimeType(rawMime, 'message')) {
    throw new Error('Định dạng tệp chưa được hỗ trợ.');
  }

  if (file.size === 0) {
    throw new Error('Tệp rỗng (0 byte) không thể tải lên.');
  }

  const isImg = isImageMimeType(rawMime);
  const isVid = isVideoMimeType(rawMime);

  onProgress?.(10);

  let uploadBlob: Blob = file;
  let finalMime = rawMime;
  let width: number | null = null;
  let height: number | null = null;

  if (isImg) {
    const optimized = await optimizeImageBlob(file, rawMime, {
      maxDimension: 1600,
      targetMaxBytes: 900 * 1024,
      initialQuality: 0.85,
    });
    uploadBlob = optimized.blob;
    finalMime = optimized.mimeType;
    width = optimized.width;
    height = optimized.height;
  } else if (isVid) {
    const vDims = await readVideoDimensions(file);
    width = vDims.width;
    height = vDims.height;
  }

  if (uploadBlob.size === 0) {
    throw new Error('Tệp rỗng (0 byte) không thể tải lên.');
  }
  if (uploadBlob.size > FIRESTORE_MAX_ATTACHMENT_BYTES) {
    throw new Error(
      isVid
        ? 'Video vượt quá giới hạn 12 MB khi dùng lưu trữ đám mây tĩnh.'
        : isImg
          ? 'Ảnh vượt quá giới hạn 12 MB.'
          : 'Tệp vượt quá giới hạn 12 MB khi dùng lưu trữ đám mây tĩnh.'
    );
  }

  onProgress?.(20);
  const convSnap = await getDoc(doc(db, 'conversations', conversationId));
  if (!convSnap.exists()) {
    throw new Error('Bạn không còn quyền truy cập cuộc trò chuyện này.');
  }
  const convData = convSnap.data();
  const memberUids: string[] = Array.isArray(convData.memberUids) ? convData.memberUids : [];
  if (!memberUids.includes(user.uid)) {
    throw new Error('Bạn không còn quyền truy cập cuộc trò chuyện này.');
  }

  const allBytes = new Uint8Array(await uploadBlob.arrayBuffer());
  const chunks: string[] = [];
  for (let offset = 0; offset < allBytes.length; offset += CHUNK_RAW_BYTES) {
    const slice = allBytes.subarray(offset, Math.min(offset + CHUNK_RAW_BYTES, allBytes.length));
    chunks.push(uint8ToBase64(slice));
  }
  if (chunks.length === 0 || chunks.length > 50) {
    throw new Error('Tệp quá lớn để chia gói tải lên.');
  }

  const cleanDurationMs =
    typeof voiceMeta?.durationMs === 'number' && Number.isFinite(voiceMeta.durationMs)
      ? Math.max(0, Math.min(310_000, Math.round(voiceMeta.durationMs)))
      : null;
  const cleanWaveform =
    Array.isArray(voiceMeta?.waveform) && voiceMeta.waveform.length > 0
      ? voiceMeta.waveform
          .slice(0, 64)
          .map((v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0))))
      : null;

  const attachmentId = generateId();
  const safeName = (file.name || 'attachment').slice(0, 180);
  const attRef = doc(db, 'conversations', conversationId, 'attachments', attachmentId);

  let uploadedChunks = 0;
  for (let start = 0; start < chunks.length; start += CHUNKS_PER_BATCH) {
    const batch = writeBatch(db);
    if (start === 0) {
      batch.set(attRef, {
        conversationId,
        uploaderUid: user.uid,
        originalName: safeName,
        mimeType: finalMime,
        sizeBytes: uploadBlob.size,
        chunkCount: chunks.length,
        width,
        height,
        durationMs: cleanDurationMs,
        waveform: cleanWaveform,
        conversationMemberUids: memberUids,
        createdAt: serverTimestamp(),
      });
    }

    const end = Math.min(start + CHUNKS_PER_BATCH, chunks.length);
    for (let idx = start; idx < end; idx++) {
      batch.set(
        doc(db, 'conversations', conversationId, 'attachments', attachmentId, 'chunks', String(idx)),
        {
          conversationId,
          attachmentId,
          uploaderUid: user.uid,
          index: idx,
          data: chunks[idx],
          conversationMemberUids: memberUids,
          createdAt: serverTimestamp(),
        }
      );
    }

    await batch.commit();
    uploadedChunks = end;
    onProgress?.(Math.min(98, 25 + Math.round((uploadedChunks / chunks.length) * 73)));
  }

  const url = `fsatt://${conversationId}/${attachmentId}`;
  resolvedBlobCache.set(
    url,
    Promise.resolve({
      blob: uploadBlob,
      filename: safeName,
      mimeType: finalMime,
    })
  );

  onProgress?.(100);
  return {
    id: attachmentId,
    originalName: safeName,
    mimeType: finalMime,
    sizeBytes: uploadBlob.size,
    width,
    height,
    url,
    isImage: isImg,
    ...(cleanDurationMs !== null ? { durationMs: cleanDurationMs } : {}),
    ...(cleanWaveform ? { waveform: cleanWaveform } : {}),
  };
}

export function resolveFirestoreMediaBlob(
  url: string
): Promise<{ blob: Blob; filename: string; mimeType: string }> {
  const existing = resolvedBlobCache.get(url);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    if (url.startsWith('fsavatar://')) {
      const avatarId = url.slice('fsavatar://'.length).trim();
      const snap = await getDoc(doc(db, 'avatars', avatarId));
      if (!snap.exists()) {
        throw new Error('Không tìm thấy ảnh đại diện.');
      }
      const data = snap.data();
      const mimeType = String(data.mimeType || 'image/webp');
      const bytes = base64ToUint8(String(data.dataBase64 || ''));
      return {
        blob: new Blob([bytes], { type: mimeType }),
        filename: `${avatarId}.webp`,
        mimeType,
      };
    }

    if (url.startsWith('fsatt://')) {
      const parsed = parseFirestoreAttachmentUrl(url);
      if (!parsed) {
        throw new Error('Đường dẫn tệp không hợp lệ.');
      }
      const { conversationId, attachmentId } = parsed;
      const metaSnap = await getDoc(
        doc(db, 'conversations', conversationId, 'attachments', attachmentId)
      );
      if (!metaSnap.exists()) {
        throw new Error('Không tìm thấy tệp đính kèm.');
      }
      const meta = metaSnap.data();
      const chunkCount = Math.max(1, Number(meta.chunkCount || 1));
      const mimeType = String(meta.mimeType || 'application/octet-stream');
      const filename = String(meta.originalName || 'file');

      const chunkSnaps = await Promise.all(
        Array.from({ length: chunkCount }, (_, idx) =>
          getDoc(
            doc(
              db,
              'conversations',
              conversationId,
              'attachments',
              attachmentId,
              'chunks',
              String(idx)
            )
          )
        )
      );

      const parts = chunkSnaps.map((cSnap) => {
        if (!cSnap.exists()) {
          throw new Error('Tệp đính kèm bị thiếu dữ liệu.');
        }
        return base64ToUint8(String(cSnap.data().data || ''));
      });

      return {
        blob: new Blob(parts, { type: mimeType }),
        filename,
        mimeType,
      };
    }

    throw new Error('Định dạng đường dẫn không được hỗ trợ.');
  })().catch((err) => {
    resolvedBlobCache.delete(url);
    throw err;
  });

  resolvedBlobCache.set(url, promise);
  return promise;
}
