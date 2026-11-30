export type GroupRole = 'owner' | 'admin' | 'member';
export type MessageDeliveryStatus = 'sending' | 'sent' | 'read' | 'failed';

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export function validateUsername(raw: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = normalizeUsername(raw);
  if (!normalized) {
    return { valid: false, normalized, error: 'Vui lòng nhập tên người dùng.' };
  }
  if (normalized.length < 3 || normalized.length > 24) {
    return {
      valid: false,
      normalized,
      error: 'Tên người dùng cần dài từ 3 đến 24 ký tự.',
    };
  }
  if (!/^[a-z0-9_]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Chỉ dùng chữ cái không dấu a–z, số 0–9 hoặc dấu gạch dưới (_).',
    };
  }
  return { valid: true, normalized };
}

export function validatePassword(password: string): { valid: boolean; error?: string } {
  if (!password) {
    return { valid: false, error: 'Vui lòng nhập mật khẩu.' };
  }
  if (password.length < 8) {
    return { valid: false, error: 'Mật khẩu cần ít nhất 8 ký tự.' };
  }
  if (password.length > 256) {
    return { valid: false, error: 'Mật khẩu quá dài (tối đa 256 ký tự).' };
  }
  return { valid: true };
}

export function validateDisplayName(raw: string): { valid: boolean; cleaned: string; error?: string } {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (cleaned.length > 48) {
    return { valid: false, cleaned, error: 'Tên hiển thị tối đa 48 ký tự.' };
  }
  return { valid: true, cleaned };
}

export const RESERVED_AUTH_EMAIL_DOMAIN = 'auth.joymessenger.app';

export function looksLikeEmail(raw: string): boolean {
  const trimmed = raw.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return false;
  const domain = trimmed.slice(atIdx + 1);
  return domain.includes('.') && !trimmed.includes(' ');
}

export function validateEmail(raw: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized, error: 'Vui lòng nhập email.' };
  }
  if (normalized.length > 254) {
    return { valid: false, normalized, error: 'Email quá dài (tối đa 254 ký tự).' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized)) {
    return { valid: false, normalized, error: 'Email chưa đúng định dạng.' };
  }
  const domain = normalized.split('@')[1] || '';
  if (domain === RESERVED_AUTH_EMAIL_DOMAIN || domain.endsWith(`.${RESERVED_AUTH_EMAIL_DOMAIN}`)) {
    return { valid: false, normalized, error: 'Email này thuộc tên miền nội bộ, vui lòng dùng email khác.' };
  }
  return { valid: true, normalized };
}


export function buildDirectPairKey(userIdA: string, userIdB: string): string {
  return userIdA < userIdB ? `${userIdA}:${userIdB}` : `${userIdB}:${userIdA}`;
}

export function formatMessageDateDivider(timestampMs: number, nowMs = Date.now()): string {
  const msgDate = new Date(timestampMs);
  const nowDate = new Date(nowMs);

  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(nowDate) - startOfDay(msgDate)) / 86_400_000);

  if (diffDays === 0) return 'Hôm nay';
  if (diffDays === 1) return 'Hôm qua';

  const day = String(msgDate.getDate()).padStart(2, '0');
  const month = String(msgDate.getMonth() + 1).padStart(2, '0');
  const sameYear = msgDate.getFullYear() === nowDate.getFullYear();
  return sameYear ? `${day}/${month}` : `${day}/${month}/${msgDate.getFullYear()}`;
}

export function formatMessageClock(timestampMs: number): string {
  const d = new Date(timestampMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatRelativeInboxTime(timestampMs: number, nowMs = Date.now()): string {
  const msgDate = new Date(timestampMs);
  const nowDate = new Date(nowMs);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(nowDate) - startOfDay(msgDate)) / 86_400_000);

  if (diffDays === 0) {
    return formatMessageClock(timestampMs);
  }
  if (diffDays === 1) {
    return 'Hôm qua';
  }
  const day = String(msgDate.getDate()).padStart(2, '0');
  const month = String(msgDate.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}`;
}

export interface SortableConversation {
  id: string;
  isPinned: boolean;
  pinnedAt: number | null;
  lastMessageAt: number;
  createdAt: number;
}

export function sortConversations<T extends SortableConversation>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }
    if (a.isPinned && b.isPinned) {
      const pa = a.pinnedAt ?? 0;
      const pb = b.pinnedAt ?? 0;
      if (pa !== pb) return pb - pa;
    }
    const ta = a.lastMessageAt || a.createdAt;
    const tb = b.lastMessageAt || b.createdAt;
    return tb - ta;
  });
}

export interface SequenceMessage {
  id: string;
  clientMessageId: string;
  seq: number;
  createdAt: number;
}

export function mergePaginatedMessages<T extends SequenceMessage>(existing: T[], incoming: T[]): T[] {
  const byId = new Map<string, T>();
  const byClientId = new Map<string, string>();

  for (const m of existing) {
    byId.set(m.id, m);
    if (m.clientMessageId) {
      byClientId.set(m.clientMessageId, m.id);
    }
  }

  for (const m of incoming) {
    const prevId = m.clientMessageId ? byClientId.get(m.clientMessageId) : undefined;
    if (prevId && prevId !== m.id) {
      byId.delete(prevId);
    }
    byId.set(m.id, m);
    if (m.clientMessageId) {
      byClientId.set(m.clientMessageId, m.id);
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const seqA = a.seq > 0 ? a.seq : Number.MAX_SAFE_INTEGER;
    const seqB = b.seq > 0 ? b.seq : Number.MAX_SAFE_INTEGER;
    if (seqA !== seqB) return seqA - seqB;
    return a.createdAt - b.createdAt;
  });
}

export function computeMessageStatus(params: {
  isOutgoing: boolean;
  conversationType: 'direct' | 'group';
  seq: number;
  pendingState?: 'sending' | 'failed';
  otherLastReadSeq?: number;
}): MessageDeliveryStatus | null {
  if (!params.isOutgoing) return null;
  if (params.pendingState === 'failed') return 'failed';
  if (params.pendingState === 'sending' || params.seq <= 0) return 'sending';
  if (
    params.conversationType === 'direct' &&
    typeof params.otherLastReadSeq === 'number' &&
    params.otherLastReadSeq >= params.seq
  ) {
    return 'read';
  }
  return 'sent';
}

export function canManageGroupMember(
  actorRole: GroupRole,
  targetRole: GroupRole,
  action: 'add' | 'remove' | 'promote' | 'demote' | 'transfer_owner' | 'edit_info' | 'pin'
): boolean {
  if (action === 'transfer_owner') {
    return actorRole === 'owner' && targetRole !== 'owner';
  }
  if (action === 'promote' || action === 'demote') {
    return actorRole === 'owner' && targetRole !== 'owner';
  }
  if (action === 'add' || action === 'edit_info' || action === 'pin') {
    return actorRole === 'owner' || actorRole === 'admin';
  }
  if (action === 'remove') {
    if (actorRole === 'owner') return targetRole !== 'owner';
    if (actorRole === 'admin') return targetRole === 'member';
    return false;
  }
  return false;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return Array.from(parts[0])[0]?.toUpperCase() ?? '?';
  const first = Array.from(parts[0])[0] ?? '';
  const last = Array.from(parts[parts.length - 1])[0] ?? '';
  return (first + last).toUpperCase();
}

const EXTENSION_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  wav: 'audio/wav',
  weba: 'audio/webm',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export const SUPPORTED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
export const SUPPORTED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/ogg',
]);
export const SUPPORTED_AUDIO_MIMES = new Set([
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/wav',
  'audio/wave',
]);
export const SUPPORTED_DOC_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/x-zip-compressed',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

export function inferMimeType(file: { name: string; type?: string }): string {
  const rawType = (file.type || '').trim().toLowerCase().split(';')[0];
  if (rawType && rawType !== 'application/octet-stream') {
    if (rawType === 'image/jpg') return 'image/jpeg';
    if (rawType === 'audio/x-m4a' || rawType === 'audio/m4a') return 'audio/mp4';
    return rawType;
  }
  const ext = file.name.trim().toLowerCase().split('.').pop() || '';
  return EXTENSION_TO_MIME[ext] || rawType || 'application/octet-stream';
}

export function isImageMimeType(mimeType: string): boolean {
  return SUPPORTED_IMAGE_MIMES.has(mimeType.toLowerCase().split(';')[0]);
}

export function isVideoMimeType(mimeType: string): boolean {
  return SUPPORTED_VIDEO_MIMES.has(mimeType.toLowerCase().split(';')[0]);
}

export function isAudioMimeType(mimeType: string): boolean {
  return SUPPORTED_AUDIO_MIMES.has(mimeType.toLowerCase().split(';')[0]);
}

export function isSupportedUploadMimeType(
  mimeType: string,
  scope: 'message' | 'avatar' | 'group_avatar'
): boolean {
  const lower = mimeType.toLowerCase().split(';')[0];
  if (scope === 'avatar' || scope === 'group_avatar') {
    return SUPPORTED_IMAGE_MIMES.has(lower);
  }
  return (
    SUPPORTED_IMAGE_MIMES.has(lower) ||
    SUPPORTED_VIDEO_MIMES.has(lower) ||
    SUPPORTED_AUDIO_MIMES.has(lower) ||
    SUPPORTED_DOC_MIMES.has(lower)
  );
}

export function formatDurationSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatVoiceDurationMs(durationMs: number): string {
  const safeMs = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
  return formatDurationSeconds(Math.round(safeMs / 1000));
}

export function computeVoiceInboxPreview(durationMs?: number | null): string {
  if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0) {
    return `Tin nhắn thoại · ${formatVoiceDurationMs(durationMs)}`;
  }
  return 'Tin nhắn thoại';
}

