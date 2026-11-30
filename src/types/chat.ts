import type { GroupRole, MessageDeliveryStatus } from '../shared/validation';

export type ThemePreference = 'dark' | 'light' | 'system';

export interface UserSummary {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  showOnlineStatus: boolean;
  isOnline?: boolean;
  lastSeenAt?: number | null;
}

export interface AuthUser extends UserSummary {
  hideNotificationPreviews: boolean;
  createdAt: number;
}

export interface AttachmentInfo {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  url: string;
  isImage: boolean;
  durationMs?: number | null;
  waveform?: number[] | null;
}

export type CallMode = 'voice' | 'video';

export type CallOutcome =
  | 'connected'
  | 'missed'
  | 'declined'
  | 'busy'
  | 'cancelled'
  | 'failed';

export interface CallEventInfo {
  callId: string;
  mode: CallMode;
  outcome: CallOutcome;
  durationSec: number;
  callerUid: string;
  calleeUid: string;
}

export type MessageKind = 'text' | 'image' | 'file' | 'voice' | 'call' | 'system';

export interface ReactionSummary {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface ReplyExcerpt {
  id: string;
  senderId: string;
  senderName: string;
  kind: MessageKind;
  body: string;
  deletedForAll: boolean;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  seq: number;
  senderId: string;
  senderName: string;
  senderUsername: string;
  senderAvatarUrl: string | null;
  clientMessageId: string;
  kind: MessageKind;
  body: string;
  replyTo: ReplyExcerpt | null;
  attachment: AttachmentInfo | null;
  callInfo?: CallEventInfo | null;
  reactions: ReactionSummary[];
  editedAt: number | null;
  deletedForAllAt: number | null;
  createdAt: number;
  pendingState?: 'sending' | 'failed';
  localError?: string;
}

export interface ConversationMemberInfo {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: GroupRole;
  lastReadSeq: number;
  joinedAt: number;
  isOnline?: boolean;
  lastSeenAt?: number | null;
}

export interface ConversationPreview {
  id: string;
  type: 'direct' | 'group';
  title: string;
  username: string | null;
  avatarUrl: string | null;
  description: string;
  otherUserId: string | null;
  otherLastReadSeq: number;
  otherIsOnline: boolean;
  otherLastSeenAt: number | null;
  blockedByMe: boolean;
  blockedMe: boolean;
  myRole: GroupRole;
  memberCount: number;
  unreadCount: number;
  isPinned: boolean;
  pinnedAt: number | null;
  isMuted: boolean;
  isArchived: boolean;
  draftText: string;
  draftReplyToId: string | null;
  pinnedMessage: ReplyExcerpt | null;
  lastMessage: {
    id: string;
    senderId: string;
    senderName: string;
    kind: MessageKind;
    body: string;
    deletedForAll: boolean;
    createdAt: number;
    seq: number;
  } | null;
  lastMessageAt: number;
  createdAt: number;
}

export interface ContactItem {
  userId: string;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  createdAt: number;
}

export type MessageStatusType = MessageDeliveryStatus;
