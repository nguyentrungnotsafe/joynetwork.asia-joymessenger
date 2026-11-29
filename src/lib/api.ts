import { auth } from './firebase';
import {
  isFirestoreMediaUrl,
  resolveFirestoreMediaBlob,
  uploadAttachmentToFirestore,
  uploadAvatarToFirestore,
} from './cloudMedia';
import type { AttachmentInfo } from '../types/chat';

export async function getFirebaseIdToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export class ApiError extends Error {
  status: number;
  field?: string;
  code?: string;

  constructor(message: string, status: number, field?: string, code?: string) {
    super(message);
    this.status = status;
    this.field = field;
    this.code = code;
  }
}

const API_BASE = ((import.meta as any).env?.VITE_API_BASE_URL || '').replace(/\/+$/, '');
let staticUploadFallbackMode = false;

function resolveApiUrl(url: string): string {
  if (!API_BASE || url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  return `${API_BASE}${url.startsWith('/') ? '' : '/'}${url}`;
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'JoyMessenger');
  const token = await getFirebaseIdToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(resolveApiUrl(url), {
    ...options,
    headers,
  });

  const text = await res.text();
  let data: any = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = {};
    }
  }

  if (!res.ok) {
    throw new ApiError(
      data?.error || 'Không thể kết nối đến máy chủ.',
      res.status,
      data?.field,
      data?.code
    );
  }

  return data as T;
}

export async function fetchAuthenticatedBlobUrl(url: string): Promise<string> {
  if (isFirestoreMediaUrl(url)) {
    const resolved = await resolveFirestoreMediaBlob(url);
    return URL.createObjectURL(resolved.blob);
  }

  const headers = new Headers({ 'X-Requested-With': 'JoyMessenger' });
  const token = await getFirebaseIdToken();
  if (token && url.startsWith('/')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(resolveApiUrl(url), { headers });
  if (!res.ok) {
    throw new ApiError('Không thể tải tệp đính kèm.', res.status);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function downloadAuthenticatedFile(url: string, filename: string): Promise<void> {
  let blobUrl = '';
  let downloadName = filename || 'file';

  if (isFirestoreMediaUrl(url)) {
    const resolved = await resolveFirestoreMediaBlob(url);
    blobUrl = URL.createObjectURL(resolved.blob);
    downloadName = filename || resolved.filename || 'file';
  } else {
    const downloadUrl = url.startsWith('/api/attachments/')
      ? `${url}${url.includes('?') ? '&' : '?'}download=1`
      : url;
    blobUrl = await fetchAuthenticatedBlobUrl(downloadUrl);
  }

  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = downloadName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
}

async function uploadViaFirestore(
  file: File,
  scope: 'message' | 'avatar' | 'group_avatar',
  onProgress?: (percent: number) => void,
  conversationId?: string
): Promise<AttachmentInfo> {
  try {
    if (scope === 'avatar' || scope === 'group_avatar') {
      return await uploadAvatarToFirestore(file, onProgress);
    }
    if (!conversationId) {
      throw new ApiError('Thiếu thông tin cuộc trò chuyện để tải tệp lên.', 400);
    }
    return await uploadAttachmentToFirestore(file, conversationId, onProgress);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      err instanceof Error && err.message ? err.message : 'Chưa tải được tệp lên. Thử lại',
      0
    );
  }
}

export async function uploadFileWithProgress(
  file: File,
  scope: 'message' | 'avatar' | 'group_avatar',
  onProgress?: (percent: number) => void,
  options?: { conversationId?: string }
): Promise<AttachmentInfo> {
  const canFallbackToFirestore =
    scope === 'avatar' || scope === 'group_avatar' || Boolean(options?.conversationId);

  if (!API_BASE && staticUploadFallbackMode && canFallbackToFirestore) {
    return uploadViaFirestore(file, scope, onProgress, options?.conversationId);
  }

  const token = await getFirebaseIdToken();
  try {
    return await new Promise<AttachmentInfo>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', resolveApiUrl('/api/uploads'), true);
      xhr.setRequestHeader('X-Requested-With', 'JoyMessenger');
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.round((ev.loaded / ev.total) * 100));
        }
      };

      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300 && data.attachment) {
            resolve(data.attachment as AttachmentInfo);
          } else {
            reject(new ApiError(data?.error || 'Chưa tải được tệp lên. Thử lại', xhr.status));
          }
        } catch {
          reject(
            new ApiError(
              xhr.status === 404 || xhr.status === 405
                ? 'STATIC_HOST_NO_API'
                : 'Chưa tải được tệp lên. Thử lại',
              xhr.status
            )
          );
        }
      };

      xhr.onerror = () => {
        reject(new ApiError('NETWORK_UPLOAD_ERROR', 0));
      };

      const formData = new FormData();
      formData.append('scope', scope);
      formData.append('file', file);
      xhr.send(formData);
    });
  } catch (err) {
    const isStaticMissingApi =
      err instanceof ApiError &&
      (err.status === 404 ||
        err.status === 405 ||
        err.message === 'STATIC_HOST_NO_API' ||
        (!API_BASE && err.message === 'NETWORK_UPLOAD_ERROR'));

    if (isStaticMissingApi && canFallbackToFirestore) {
      if (!API_BASE) {
        staticUploadFallbackMode = true;
      }
      return uploadViaFirestore(file, scope, onProgress, options?.conversationId);
    }

    if (err instanceof ApiError && err.message === 'STATIC_HOST_NO_API') {
      throw new ApiError('Chức năng tải tệp lên yêu cầu máy chủ API hoạt động.', err.status);
    }
    if (err instanceof ApiError && err.message === 'NETWORK_UPLOAD_ERROR') {
      throw new ApiError('Chưa tải được tệp lên. Thử lại', 0);
    }
    throw err;
  }
}
