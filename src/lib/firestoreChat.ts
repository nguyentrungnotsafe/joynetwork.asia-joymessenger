import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  buildDirectPairKey,
  canManageGroupMember,
  computeVoiceInboxPreview,
  isAudioMimeType,
  sortConversations,
  validateDisplayName,
  validateUsername,
  type GroupRole,
} from '../shared/validation';
import type {
  AttachmentInfo,
  AuthUser,
  CallEventInfo,
  CallMode,
  CallOutcome,
  ChatMessage,
  ContactItem,
  ConversationMemberInfo,
  ConversationPreview,
  MessageKind,
  ReactionSummary,
  ReplyExcerpt,
  UserSummary,
} from '../types/chat';
import { formatCallInboxPreview } from './callState';
import { db, handleFirestoreError, OperationType } from './firebase';

export class CloudActionError extends Error {
  field?: string;
  code?: string;

  constructor(message: string, field?: string, code?: string) {
    super(message);
    this.field = field;
    this.code = code;
  }
}

function toMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof (val as any).toMillis === 'function') {
    return (val as any).toMillis();
  }
  return Date.now();
}

function toNullableMs(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof (val as any).toMillis === 'function') {
    return (val as any).toMillis();
  }
  return null;
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function emojiToHex(emoji: string): string {
  return Array.from(emoji)
    .map((ch) => (ch.codePointAt(0) ?? 0).toString(16))
    .join('-');
}

function isProfileOnline(showOnlineStatus: boolean, lastSeenAt: number | null): boolean {
  if (!showOnlineStatus || !lastSeenAt) return false;
  return Date.now() - lastSeenAt < 120_000;
}

export function profileDataToAuthUser(data: any): AuthUser {
  const lastSeenAt = toNullableMs(data.lastSeenAt);
  return {
    id: String(data.uid),
    username: String(data.username),
    displayName: String(data.displayName),
    bio: String(data.bio || ''),
    avatarUrl: data.avatarUrl ? String(data.avatarUrl) : null,
    showOnlineStatus: Boolean(data.showOnlineStatus),
    hideNotificationPreviews: Boolean(data.hideNotificationPreviews),
    isOnline: isProfileOnline(Boolean(data.showOnlineStatus), lastSeenAt),
    lastSeenAt,
    createdAt: toMs(data.createdAt),
  };
}

export function profileDataToUserSummary(data: any): UserSummary {
  const lastSeenAt = toNullableMs(data.lastSeenAt);
  const showOnlineStatus = Boolean(data.showOnlineStatus);
  return {
    id: String(data.uid),
    username: String(data.username),
    displayName: String(data.displayName),
    bio: String(data.bio || ''),
    avatarUrl: data.avatarUrl ? String(data.avatarUrl) : null,
    showOnlineStatus,
    isOnline: isProfileOnline(showOnlineStatus, lastSeenAt),
    lastSeenAt,
  };
}

// =========================================================
// PROFILES, USERNAMES & ONBOARDING
// =========================================================

export async function getMyProfile(uid: string): Promise<AuthUser | null> {
  const path = `profiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'profiles', uid));
    if (!snap.exists()) return null;
    return profileDataToAuthUser(snap.data());
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export function subscribeMyProfile(
  uid: string,
  onProfile: (user: AuthUser | null) => void
): Unsubscribe {
  const path = `profiles/${uid}`;
  return onSnapshot(
    doc(db, 'profiles', uid),
    (snap) => {
      if (!snap.exists()) {
        onProfile(null);
      } else {
        onProfile(profileDataToAuthUser(snap.data()));
      }
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, path);
    }
  );
}

export async function isUsernameAvailable(rawUsername: string): Promise<boolean> {
  const uCheck = validateUsername(rawUsername);
  if (!uCheck.valid) return false;
  const path = `usernames/${uCheck.normalized}`;
  try {
    const snap = await getDoc(doc(db, 'usernames', uCheck.normalized));
    return !snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function getUsernameAuthHint(
  rawUsername: string
): Promise<{ encryptedEmail: string; iv: string } | null> {
  const uCheck = validateUsername(rawUsername);
  if (!uCheck.valid) return null;
  const path = `username_hints/${uCheck.normalized}`;
  try {
    const snap = await getDoc(doc(db, 'username_hints', uCheck.normalized));
    if (!snap.exists()) return null;
    const data = snap.data();
    if (typeof data.encryptedEmail === 'string' && typeof data.iv === 'string') {
      return { encryptedEmail: data.encryptedEmail, iv: data.iv };
    }
    return null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function upsertUsernameAuthHint(params: {
  uid: string;
  username: string;
  encryptedEmail: string;
  iv: string;
}): Promise<void> {
  const uCheck = validateUsername(params.username);
  if (!uCheck.valid) return;
  const hintRef = doc(db, 'username_hints', uCheck.normalized);
  const path = `username_hints/${uCheck.normalized}`;
  try {
    const existingSnap = await getDoc(hintRef);
    const nowTs = serverTimestamp();
    if (existingSnap.exists()) {
      await updateDoc(hintRef, {
        encryptedEmail: params.encryptedEmail,
        iv: params.iv,
        updatedAt: nowTs,
      });
    } else {
      await setDoc(hintRef, {
        uid: params.uid,
        encryptedEmail: params.encryptedEmail,
        iv: params.iv,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function claimUsernameAndCreateProfile(params: {
  firebaseUser: FirebaseUser;
  rawUsername: string;
  rawDisplayName: string;
  contactEmail?: string;
  authEmailHint?: { encryptedEmail: string; iv: string } | null;
}): Promise<AuthUser> {
  const { firebaseUser, rawUsername, rawDisplayName, contactEmail, authEmailHint } = params;
  const uCheck = validateUsername(rawUsername);
  if (!uCheck.valid) {
    throw new CloudActionError(uCheck.error || 'Tên người dùng không hợp lệ.', 'username');
  }
  const dCheck = validateDisplayName(rawDisplayName);
  if (!dCheck.valid) {
    throw new CloudActionError(dCheck.error || 'Tên hiển thị không hợp lệ.', 'displayName');
  }

  const username = uCheck.normalized;
  const displayName =
    dCheck.cleaned ||
    (firebaseUser.displayName ? firebaseUser.displayName.trim().slice(0, 48) : '') ||
    username;
  const uid = firebaseUser.uid;
  const avatarUrl =
    firebaseUser.photoURL && firebaseUser.photoURL.length <= 512 ? firebaseUser.photoURL : null;

  const profileRef = doc(db, 'profiles', uid);
  const usernameRef = doc(db, 'usernames', username);
  const privateRef = doc(db, 'users_private', uid);
  const hintRef = doc(db, 'username_hints', username);

  const safeEmail =
    contactEmail !== undefined
      ? contactEmail.trim().toLowerCase().slice(0, 254)
      : (firebaseUser.email || '').slice(0, 254);

  try {
    await runTransaction(db, async (tx) => {
      const [existingUsername, existingProfile] = await Promise.all([
        tx.get(usernameRef),
        tx.get(profileRef),
      ]);

      if (existingProfile.exists()) {
        return;
      }
      if (existingUsername.exists()) {
        throw new CloudActionError('Tên người dùng này đã có người sử dụng.', 'username');
      }

      const nowTs = serverTimestamp();
      tx.set(usernameRef, {
        uid,
        createdAt: nowTs,
      });

      tx.set(profileRef, {
        uid,
        username,
        displayName,
        bio: '',
        avatarUrl,
        showOnlineStatus: false,
        hideNotificationPreviews: false,
        lastSeenAt: null,
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      tx.set(privateRef, {
        uid,
        email: safeEmail,
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      if (authEmailHint) {
        tx.set(hintRef, {
          uid,
          encryptedEmail: authEmailHint.encryptedEmail,
          iv: authEmailHint.iv,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }
    });
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `profiles/${uid}`);
  }

  const created = await getMyProfile(uid);
  if (!created) {
    throw new CloudActionError('Không thể khởi tạo hồ sơ lúc này.');
  }
  return created;
}

export async function updateMyProfile(
  uid: string,
  patch: Partial<{
    displayName: string;
    bio: string;
    avatarUrl: string | null;
    showOnlineStatus: boolean;
    hideNotificationPreviews: boolean;
    touchLastSeen: boolean;
  }>
): Promise<AuthUser> {
  const path = `profiles/${uid}`;
  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (patch.displayName !== undefined) {
    const dCheck = validateDisplayName(patch.displayName);
    if (!dCheck.valid || !dCheck.cleaned) {
      throw new CloudActionError(dCheck.error || 'Tên hiển thị cần từ 1 đến 48 ký tự.');
    }
    updatePayload.displayName = dCheck.cleaned;
  }
  if (patch.bio !== undefined) {
    updatePayload.bio = patch.bio.trim().slice(0, 160);
  }
  if (patch.avatarUrl !== undefined) {
    updatePayload.avatarUrl = patch.avatarUrl ? patch.avatarUrl.slice(0, 512) : null;
  }
  if (patch.showOnlineStatus !== undefined) {
    updatePayload.showOnlineStatus = Boolean(patch.showOnlineStatus);
    updatePayload.lastSeenAt = patch.showOnlineStatus ? serverTimestamp() : null;
  }
  if (patch.hideNotificationPreviews !== undefined) {
    updatePayload.hideNotificationPreviews = Boolean(patch.hideNotificationPreviews);
  }
  if (patch.touchLastSeen) {
    updatePayload.lastSeenAt = serverTimestamp();
  }

  try {
    await updateDoc(doc(db, 'profiles', uid), updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  const updated = await getMyProfile(uid);
  if (!updated) {
    throw new CloudActionError('Không tìm thấy hồ sơ.');
  }
  return updated;
}

export async function lookupUserByUsername(
  rawUsername: string,
  myUid: string
): Promise<{ user: UserSummary; isSelf: boolean }> {
  const uCheck = validateUsername(rawUsername);
  if (!uCheck.valid) {
    throw new CloudActionError('Không tìm thấy người dùng này.');
  }
  const norm = uCheck.normalized;
  const usernamePath = `usernames/${norm}`;
  let targetUid = '';

  try {
    const claimSnap = await getDoc(doc(db, 'usernames', norm));
    if (!claimSnap.exists()) {
      throw new CloudActionError('Không tìm thấy người dùng này.');
    }
    targetUid = String(claimSnap.data().uid);
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.GET, usernamePath);
  }

  const profilePath = `profiles/${targetUid}`;
  try {
    const profileSnap = await getDoc(doc(db, 'profiles', targetUid));
    if (!profileSnap.exists()) {
      throw new CloudActionError('Không tìm thấy người dùng này.');
    }
    return {
      user: profileDataToUserSummary(profileSnap.data()),
      isSelf: targetUid === myUid,
    };
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.GET, profilePath);
  }
}

// =========================================================
// CONTACTS, BLOCKS, HIDDEN MESSAGES
// =========================================================

export function subscribeContacts(
  myUid: string,
  onChange: (contacts: ContactItem[]) => void
): Unsubscribe {
  const path = `profiles/${myUid}/contacts`;
  return onSnapshot(
    collection(db, 'profiles', myUid, 'contacts'),
    async (snap) => {
      const items: ContactItem[] = [];
      await Promise.all(
        snap.docs.map(async (d) => {
          const data = d.data();
          const contactUid = String(data.contactUid || d.id);
          try {
            const profSnap = await getDoc(doc(db, 'profiles', contactUid));
            if (profSnap.exists()) {
              const p = profSnap.data();
              items.push({
                userId: contactUid,
                username: String(p.username),
                displayName: String(p.displayName),
                bio: String(p.bio || ''),
                avatarUrl: p.avatarUrl ? String(p.avatarUrl) : null,
                createdAt: toMs(data.createdAt),
              });
            }
          } catch (err) {
            handleFirestoreError(err, OperationType.GET, `profiles/${contactUid}`);
          }
        })
      );
      items.sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi'));
      onChange(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function addContact(
  myUid: string,
  params: { userId?: string; username?: string }
): Promise<void> {
  let targetUid = params.userId ? String(params.userId) : '';
  if (!targetUid && params.username) {
    const lookup = await lookupUserByUsername(params.username, myUid);
    targetUid = lookup.user.id;
  }
  if (!targetUid) {
    throw new CloudActionError('Không tìm thấy người dùng này.');
  }
  if (targetUid === myUid) {
    throw new CloudActionError('Không thể tự thêm chính mình vào danh bạ.');
  }

  const path = `profiles/${myUid}/contacts/${targetUid}`;
  try {
    await setDoc(doc(db, 'profiles', myUid, 'contacts', targetUid), {
      contactUid: targetUid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function removeContact(myUid: string, targetUid: string): Promise<void> {
  const path = `profiles/${myUid}/contacts/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'profiles', myUid, 'contacts', targetUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeBlockedUsers(
  myUid: string,
  onChange: (users: UserSummary[], blockedUidSet: Set<string>) => void
): Unsubscribe {
  const path = `profiles/${myUid}/blocks`;
  return onSnapshot(
    collection(db, 'profiles', myUid, 'blocks'),
    async (snap) => {
      const uids = snap.docs.map((d) => String(d.data().blockedUid || d.id));
      const set = new Set(uids);
      const users: UserSummary[] = [];
      await Promise.all(
        uids.map(async (uid) => {
          try {
            const p = await getDoc(doc(db, 'profiles', uid));
            if (p.exists()) users.push(profileDataToUserSummary(p.data()));
          } catch (err) {
            handleFirestoreError(err, OperationType.GET, `profiles/${uid}`);
          }
        })
      );
      onChange(users, set);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function blockUser(myUid: string, targetUid: string): Promise<void> {
  if (!targetUid || targetUid === myUid) {
    throw new CloudActionError('Tài khoản không hợp lệ.');
  }
  const path = `profiles/${myUid}/blocks/${targetUid}`;
  try {
    await setDoc(doc(db, 'profiles', myUid, 'blocks', targetUid), {
      blockedUid: targetUid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function unblockUser(myUid: string, targetUid: string): Promise<void> {
  const path = `profiles/${myUid}/blocks/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'profiles', myUid, 'blocks', targetUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeHiddenMessageIds(
  myUid: string,
  onChange: (hiddenSet: Set<string>) => void
): Unsubscribe {
  const path = `profiles/${myUid}/hiddenMessages`;
  return onSnapshot(
    collection(db, 'profiles', myUid, 'hiddenMessages'),
    (snap) => {
      onChange(new Set(snap.docs.map((d) => d.id)));
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

// =========================================================
// CONVERSATIONS & MEMBERS
// =========================================================

export function subscribeConversations(
  myUid: string,
  onChange: (conversations: ConversationPreview[], memberVisibleFromMap: Record<string, number>) => void
): Unsubscribe {
  const convQuery = query(
    collection(db, 'conversations'),
    where('memberUids', 'array-contains', myUid)
  );

  let latestConvDocs: Array<{ id: string; data: any }> = [];
  const membersByConv = new Map<string, Map<string, any>>();
  const memberUnsubs = new Map<string, Unsubscribe>();
  const profileCache = new Map<string, UserSummary>();
  const profileUnsubs = new Map<string, Unsubscribe>();
  const blockedByOtherCache = new Map<string, boolean>();
  const blockUnsubs = new Map<string, Unsubscribe>();
  let myBlockedSet = new Set<string>();

  const emitPreviews = () => {
    const visibleFromMap: Record<string, number> = {};
    const previews: ConversationPreview[] = [];

    for (const { id: cid, data: conv } of latestConvDocs) {
      const memberMap = membersByConv.get(cid);
      const myMember = memberMap?.get(myUid);
      if (!myMember) continue;

      visibleFromMap[cid] = Number(myMember.visibleFromSeq || 0);
      const isDirect = conv.type === 'direct';
      const memberUids: string[] = Array.isArray(conv.memberUids) ? conv.memberUids : [];
      const otherUid = isDirect
        ? memberUids.find((u) => u !== myUid) ?? null
        : null;
      const otherProfile = otherUid ? profileCache.get(otherUid) : undefined;
      const otherMember = otherUid ? memberMap?.get(otherUid) : undefined;

      const lastSeq = Number(conv.lastSeq || 0);
      const myLastReadSeq = Number(myMember.lastReadSeq || 0);
      const unreadCount =
        lastSeq > myLastReadSeq &&
        lastSeq > Number(myMember.visibleFromSeq || 0) &&
        conv.lastMessageSenderId !== myUid
          ? Math.max(1, lastSeq - myLastReadSeq)
          : 0;

      const lastMessage =
        conv.lastMessageId && lastSeq > Number(myMember.visibleFromSeq || 0)
          ? {
              id: String(conv.lastMessageId),
              senderId: String(conv.lastMessageSenderId || ''),
              senderName: String(conv.lastMessageSenderName || ''),
              kind: (conv.lastMessageKind || 'text') as MessageKind,
              body: String(conv.lastMessageBody || ''),
              deletedForAll: Boolean(conv.lastMessageDeleted),
              createdAt: toMs(conv.lastMessageAt),
              seq: lastSeq,
            }
          : null;

      previews.push({
        id: cid,
        type: conv.type,
        title: isDirect
          ? otherProfile?.displayName || 'Người dùng Joy'
          : String(conv.title || 'Nhóm riêng tư'),
        username: isDirect ? otherProfile?.username ?? null : null,
        avatarUrl: isDirect
          ? otherProfile?.avatarUrl ?? null
          : conv.avatarUrl
            ? String(conv.avatarUrl)
            : null,
        description: isDirect ? otherProfile?.bio || '' : String(conv.description || ''),
        otherUserId: otherUid,
        otherLastReadSeq: Number(otherMember?.lastReadSeq || 0),
        otherIsOnline: Boolean(otherProfile?.isOnline),
        otherLastSeenAt: otherProfile?.lastSeenAt ?? null,
        blockedByMe: otherUid ? myBlockedSet.has(otherUid) : false,
        blockedMe: otherUid ? Boolean(blockedByOtherCache.get(otherUid)) : false,
        myRole: (myMember.role || 'member') as GroupRole,
        memberCount: memberUids.length,
        unreadCount,
        isPinned: Boolean(myMember.isPinned),
        pinnedAt: toNullableMs(myMember.pinnedAt),
        isMuted: Boolean(myMember.isMuted),
        isArchived: Boolean(myMember.isArchived),
        draftText: String(myMember.draftText || ''),
        draftReplyToId: myMember.draftReplyToId ? String(myMember.draftReplyToId) : null,
        pinnedMessage: conv.pinnedMessage ? (conv.pinnedMessage as ReplyExcerpt) : null,
        lastMessage,
        lastMessageAt: toMs(conv.lastMessageAt || conv.createdAt),
        createdAt: toMs(conv.createdAt),
      });
    }

    onChange(sortConversations(previews), visibleFromMap);
  };

  const ensureProfileListener = (uid: string) => {
    if (profileUnsubs.has(uid)) return;
    const unsub = onSnapshot(
      doc(db, 'profiles', uid),
      (snap) => {
        if (snap.exists()) {
          profileCache.set(uid, profileDataToUserSummary(snap.data()));
          emitPreviews();
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `profiles/${uid}`);
      }
    );
    profileUnsubs.set(uid, unsub);
  };

  const ensureBlockByOtherListener = (otherUid: string) => {
    if (blockUnsubs.has(otherUid)) return;
    const unsub = onSnapshot(
      doc(db, 'profiles', otherUid, 'blocks', myUid),
      (snap) => {
        blockedByOtherCache.set(otherUid, snap.exists());
        emitPreviews();
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `profiles/${otherUid}/blocks/${myUid}`);
      }
    );
    blockUnsubs.set(otherUid, unsub);
  };

  const myBlocksUnsub = onSnapshot(
    collection(db, 'profiles', myUid, 'blocks'),
    (snap) => {
      myBlockedSet = new Set(snap.docs.map((d) => String(d.data().blockedUid || d.id)));
      emitPreviews();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `profiles/${myUid}/blocks`);
    }
  );

  const convUnsub = onSnapshot(
    convQuery,
    (snap) => {
      latestConvDocs = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
      const activeIds = new Set(latestConvDocs.map((c) => c.id));

      for (const [cid, unsub] of memberUnsubs.entries()) {
        if (!activeIds.has(cid)) {
          unsub();
          memberUnsubs.delete(cid);
          membersByConv.delete(cid);
        }
      }

      for (const { id: cid, data: conv } of latestConvDocs) {
        if (conv.type === 'direct' && Array.isArray(conv.memberUids)) {
          const otherUid = conv.memberUids.find((u: string) => u !== myUid);
          if (otherUid) {
            ensureProfileListener(otherUid);
            ensureBlockByOtherListener(otherUid);
          }
        }

        if (!memberUnsubs.has(cid)) {
          const mQuery = query(
            collection(db, 'conversations', cid, 'members'),
            where('conversationMemberUids', 'array-contains', myUid)
          );
          const unsub = onSnapshot(
            mQuery,
            (mSnap) => {
              const mMap = new Map<string, any>();
              for (const md of mSnap.docs) {
                mMap.set(md.id, md.data());
              }
              membersByConv.set(cid, mMap);
              emitPreviews();
            },
            (err) => {
              handleFirestoreError(err, OperationType.LIST, `conversations/${cid}/members`);
            }
          );
          memberUnsubs.set(cid, unsub);
        }
      }

      emitPreviews();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'conversations');
    }
  );

  return () => {
    convUnsub();
    myBlocksUnsub();
    for (const unsub of memberUnsubs.values()) unsub();
    for (const unsub of profileUnsubs.values()) unsub();
    for (const unsub of blockUnsubs.values()) unsub();
    memberUnsubs.clear();
    profileUnsubs.clear();
    blockUnsubs.clear();
  };
}

export function subscribeTypingIndicators(
  conversationId: string,
  myUid: string,
  onChange: (typingByUid: Record<string, string>) => void
): Unsubscribe {
  const mQuery = query(
    collection(db, 'conversations', conversationId, 'members'),
    where('conversationMemberUids', 'array-contains', myUid)
  );
  const nameCache = new Map<string, string>();
  let lastDocs: Array<{ id: string; data: any }> = [];

  const computeAndEmit = () => {
    const now = Date.now();
    const active: Record<string, string> = {};
    for (const { id, data } of lastDocs) {
      if (id === myUid) continue;
      const typingMs = toNullableMs(data.typingAt);
      if (typingMs && now - typingMs < 6000) {
        active[id] = nameCache.get(id) || 'Ai đó';
      }
    }
    onChange(active);
  };

  const timer = window.setInterval(computeAndEmit, 2500);
  const unsub = onSnapshot(
    mQuery,
    async (snap) => {
      lastDocs = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
      await Promise.all(
        lastDocs.map(async ({ id }) => {
          if (id !== myUid && !nameCache.has(id)) {
            try {
              const p = await getDoc(doc(db, 'profiles', id));
              if (p.exists()) {
                const pd = p.data();
                nameCache.set(id, String(pd.displayName || '@' + pd.username));
              }
            } catch {
              // ignore profile fallback
            }
          }
        })
      );
      computeAndEmit();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `conversations/${conversationId}/members`);
    }
  );

  return () => {
    window.clearInterval(timer);
    unsub();
  };
}

export async function getOrCreateDirectConversation(
  myUid: string,
  targetUserId: string
): Promise<string> {
  if (!targetUserId || targetUserId === myUid) {
    throw new CloudActionError('Không thể tạo cuộc trò chuyện này.');
  }
  const [uidA, uidB] = myUid < targetUserId ? [myUid, targetUserId] : [targetUserId, myUid];
  const convId = `direct_${uidA}_${uidB}`;
  const directPairKey = buildDirectPairKey(uidA, uidB);
  const convRef = doc(db, 'conversations', convId);

  try {
    await runTransaction(db, async (tx) => {
      const existing = await tx.get(convRef);
      if (existing.exists()) return;

      const targetProfile = await tx.get(doc(db, 'profiles', targetUserId));
      if (!targetProfile.exists()) {
        throw new CloudActionError('Không tìm thấy người dùng này.');
      }

      const nowTs = serverTimestamp();
      const memberUids = [uidA, uidB];
      tx.set(convRef, {
        type: 'direct',
        directPairKey,
        title: null,
        description: '',
        avatarUrl: null,
        ownerUid: null,
        memberUids,
        adminUids: [],
        lastSeq: 0,
        lastMessageId: null,
        lastMessageSenderId: null,
        lastMessageSenderName: null,
        lastMessageKind: null,
        lastMessageBody: null,
        lastMessageDeleted: false,
        lastMessageAt: nowTs,
        pinnedMessageId: null,
        pinnedMessage: null,
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      for (const uid of memberUids) {
        tx.set(doc(db, 'conversations', convId, 'members', uid), {
          uid,
          role: 'member',
          visibleFromSeq: 0,
          lastReadSeq: 0,
          lastReadAt: null,
          isPinned: false,
          pinnedAt: null,
          isMuted: false,
          isArchived: false,
          draftText: '',
          draftReplyToId: null,
          typingAt: null,
          conversationMemberUids: memberUids,
          joinedAt: nowTs,
        });
      }
    });
    return convId;
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `conversations/${convId}`);
  }
}

export async function createGroupConversation(params: {
  owner: AuthUser;
  title: string;
  memberIds: string[];
  avatarUrl?: string | null;
}): Promise<string> {
  const cleanedTitle = params.title.trim().replace(/\s+/g, ' ');
  if (!cleanedTitle || cleanedTitle.length > 64) {
    throw new CloudActionError('Tên nhóm cần từ 1 đến 64 ký tự.');
  }

  const uniqueOthers = Array.from(new Set(params.memberIds.filter((id) => id && id !== params.owner.id)));
  const memberUids = [params.owner.id, ...uniqueOthers].slice(0, 50);

  const convId = generateUuid();
  const sysMsgId = generateUuid();
  const nowTs = serverTimestamp();

  const batch = writeBatch(db);
  batch.set(doc(db, 'conversations', convId), {
    type: 'group',
    directPairKey: null,
    title: cleanedTitle,
    description: '',
    avatarUrl: params.avatarUrl || null,
    ownerUid: params.owner.id,
    memberUids,
    adminUids: [],
    lastSeq: 1,
    lastMessageId: sysMsgId,
    lastMessageSenderId: params.owner.id,
    lastMessageSenderName: params.owner.displayName,
    lastMessageKind: 'system',
    lastMessageBody: `${params.owner.displayName} đã tạo nhóm “${cleanedTitle}”`,
    lastMessageDeleted: false,
    lastMessageAt: nowTs,
    pinnedMessageId: null,
    pinnedMessage: null,
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  for (const uid of memberUids) {
    batch.set(doc(db, 'conversations', convId, 'members', uid), {
      uid,
      role: uid === params.owner.id ? 'owner' : 'member',
      visibleFromSeq: 0,
      lastReadSeq: uid === params.owner.id ? 1 : 0,
      lastReadAt: uid === params.owner.id ? nowTs : null,
      isPinned: false,
      pinnedAt: null,
      isMuted: false,
      isArchived: false,
      draftText: '',
      draftReplyToId: null,
      typingAt: null,
      conversationMemberUids: memberUids,
      joinedAt: nowTs,
    });
  }

  batch.set(doc(db, 'conversations', convId, 'messages', sysMsgId), {
    conversationId: convId,
    seq: 1,
    senderId: params.owner.id,
    senderName: params.owner.displayName,
    senderUsername: params.owner.username,
    senderAvatarUrl: params.owner.avatarUrl ?? null,
    clientMessageId: `sys-${sysMsgId}`,
    kind: 'system',
    body: `${params.owner.displayName} đã tạo nhóm “${cleanedTitle}”`,
    replyTo: null,
    attachment: null,
    editedAt: null,
    deletedForAllAt: null,
    conversationMemberUids: memberUids,
    createdAt: nowTs,
  });

  try {
    await batch.commit();
    return convId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `conversations/${convId}`);
  }
}

export async function getConversationMembers(
  conversationId: string,
  myUid: string
): Promise<ConversationMemberInfo[]> {
  const path = `conversations/${conversationId}/members`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'conversations', conversationId, 'members'),
        where('conversationMemberUids', 'array-contains', myUid)
      )
    );
    const list: ConversationMemberInfo[] = [];
    await Promise.all(
      snap.docs.map(async (d) => {
        const md = d.data();
        const uid = String(md.uid || d.id);
        let profile: UserSummary = {
          id: uid,
          username: 'user',
          displayName: 'Người dùng Joy',
          bio: '',
          avatarUrl: null,
          showOnlineStatus: false,
        };
        try {
          const pSnap = await getDoc(doc(db, 'profiles', uid));
          if (pSnap.exists()) {
            profile = profileDataToUserSummary(pSnap.data());
          }
        } catch {
          // ignore fallback
        }
        list.push({
          userId: uid,
          username: profile.username,
          displayName: profile.displayName,
          avatarUrl: profile.avatarUrl,
          role: (md.role || 'member') as GroupRole,
          lastReadSeq: Number(md.lastReadSeq || 0),
          joinedAt: toMs(md.joinedAt),
          isOnline: profile.isOnline,
          lastSeenAt: profile.lastSeenAt,
        });
      })
    );

    const roleOrder: Record<GroupRole, number> = { owner: 0, admin: 1, member: 2 };
    list.sort((a, b) => {
      if (roleOrder[a.role] !== roleOrder[b.role]) return roleOrder[a.role] - roleOrder[b.role];
      return a.displayName.localeCompare(b.displayName, 'vi');
    });
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateConversationMemberSettings(
  conversationId: string,
  myUid: string,
  patch: Partial<{
    isPinned: boolean;
    isMuted: boolean;
    isArchived: boolean;
    draftText: string;
    draftReplyToId: string | null;
  }>
): Promise<void> {
  const path = `conversations/${conversationId}/members/${myUid}`;
  const updatePayload: Record<string, unknown> = {};
  if (patch.isPinned !== undefined) {
    updatePayload.isPinned = Boolean(patch.isPinned);
    updatePayload.pinnedAt = patch.isPinned ? serverTimestamp() : null;
  }
  if (patch.isMuted !== undefined) {
    updatePayload.isMuted = Boolean(patch.isMuted);
  }
  if (patch.isArchived !== undefined) {
    updatePayload.isArchived = Boolean(patch.isArchived);
  }
  if (patch.draftText !== undefined) {
    updatePayload.draftText = patch.draftText.slice(0, 4000);
  }
  if (patch.draftReplyToId !== undefined) {
    updatePayload.draftReplyToId = patch.draftReplyToId;
  }

  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'members', myUid), updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateGroupConversationInfo(
  conversationId: string,
  patch: Partial<{
    title: string;
    description: string;
    avatarUrl: string | null;
    pinnedMessage: ReplyExcerpt | null;
  }>
): Promise<void> {
  const path = `conversations/${conversationId}`;
  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (patch.title !== undefined) {
    const t = patch.title.trim().replace(/\s+/g, ' ');
    if (!t || t.length > 64) {
      throw new CloudActionError('Tên nhóm cần từ 1 đến 64 ký tự.');
    }
    updatePayload.title = t;
  }
  if (patch.description !== undefined) {
    updatePayload.description = patch.description.trim().slice(0, 240);
  }
  if (patch.avatarUrl !== undefined) {
    updatePayload.avatarUrl = patch.avatarUrl ? patch.avatarUrl.slice(0, 512) : null;
  }
  if (patch.pinnedMessage !== undefined) {
    updatePayload.pinnedMessageId = patch.pinnedMessage ? patch.pinnedMessage.id : null;
    updatePayload.pinnedMessage = patch.pinnedMessage;
  }

  try {
    await updateDoc(doc(db, 'conversations', conversationId), updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markConversationRead(
  conversationId: string,
  myUid: string,
  seq: number
): Promise<void> {
  if (seq <= 0) return;
  const path = `conversations/${conversationId}/members/${myUid}`;
  try {
    await runTransaction(db, async (tx) => {
      const mRef = doc(db, 'conversations', conversationId, 'members', myUid);
      const snap = await tx.get(mRef);
      if (!snap.exists()) return;
      const cur = Number(snap.data().lastReadSeq || 0);
      if (seq > cur) {
        tx.update(mRef, {
          lastReadSeq: seq,
          lastReadAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function setTypingSignal(
  conversationId: string,
  myUid: string,
  isTyping: boolean
): Promise<void> {
  const path = `conversations/${conversationId}/members/${myUid}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'members', myUid), {
      typingAt: isTyping ? serverTimestamp() : null,
    });
  } catch {
    // Non-fatal ephemeral signal
  }
}

// =========================================================
// MESSAGES & REACTIONS
// =========================================================

export function subscribeConversationMessages(params: {
  conversationId: string;
  myUid: string;
  visibleFromSeq: number;
  limitCount: number;
  hiddenMessageIds: Set<string>;
  onChange: (messages: ChatMessage[], hasMore: boolean) => void;
  onPermissionDenied?: () => void;
}): Unsubscribe {
  const { conversationId, myUid, visibleFromSeq, limitCount, hiddenMessageIds, onChange } = params;
  const msgQuery = query(
    collection(db, 'conversations', conversationId, 'messages'),
    where('conversationMemberUids', 'array-contains', myUid)
  );
  const reactQuery = query(
    collection(db, 'conversations', conversationId, 'reactions'),
    where('conversationMemberUids', 'array-contains', myUid)
  );

  let rawMsgs: any[] = [];
  let rawReacts: any[] = [];

  const emit = () => {
    const reactMap = new Map<string, Map<string, Set<string>>>();
    for (const r of rawReacts) {
      const mid = String(r.messageId);
      const emoji = String(r.emoji);
      const uid = String(r.uid);
      if (!reactMap.has(mid)) reactMap.set(mid, new Map());
      const byEmoji = reactMap.get(mid)!;
      if (!byEmoji.has(emoji)) byEmoji.set(emoji, new Set());
      byEmoji.get(emoji)!.add(uid);
    }

    const visible = rawMsgs
      .filter((m) => Number(m.seq || 0) > visibleFromSeq && !hiddenMessageIds.has(String(m.id)))
      .sort((a, b) => Number(a.seq) - Number(b.seq));

    const hasMore = visible.length > limitCount;
    const sliced = hasMore ? visible.slice(visible.length - limitCount) : visible;

    const formatted: ChatMessage[] = sliced.map((m) => {
      const byEmoji = reactMap.get(String(m.id));
      const reactions: ReactionSummary[] = [];
      if (byEmoji) {
        for (const [emoji, uidSet] of byEmoji.entries()) {
          reactions.push({
            emoji,
            count: uidSet.size,
            reactedByMe: uidSet.has(myUid),
          });
        }
      }
      const deletedAt = toNullableMs(m.deletedForAllAt);
      return {
        id: String(m.id),
        conversationId,
        seq: Number(m.seq),
        senderId: String(m.senderId),
        senderName: String(m.senderName || 'Người dùng'),
        senderUsername: String(m.senderUsername || 'user'),
        senderAvatarUrl: m.senderAvatarUrl ? String(m.senderAvatarUrl) : null,
        clientMessageId: String(m.clientMessageId || m.id),
        kind: (m.kind || 'text') as MessageKind,
        body: deletedAt ? '' : String(m.body || ''),
        replyTo: m.replyTo ? (m.replyTo as ReplyExcerpt) : null,
        attachment: deletedAt ? null : (m.attachment as AttachmentInfo | null) ?? null,
        callInfo: m.callInfo ? (m.callInfo as CallEventInfo) : null,
        reactions,
        editedAt: toNullableMs(m.editedAt),
        deletedForAllAt: deletedAt,
        createdAt: toMs(m.createdAt),
      };
    });

    onChange(formatted, hasMore);
  };

  const unsubMsgs = onSnapshot(
    msgQuery,
    (snap) => {
      rawMsgs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      emit();
    },
    (err) => {
      if ((err as any)?.code === 'permission-denied') {
        params.onPermissionDenied?.();
        return;
      }
      handleFirestoreError(err, OperationType.LIST, `conversations/${conversationId}/messages`);
    }
  );

  const unsubReacts = onSnapshot(
    reactQuery,
    (snap) => {
      rawReacts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      emit();
    },
    (err) => {
      if ((err as any)?.code === 'permission-denied') return;
      handleFirestoreError(err, OperationType.LIST, `conversations/${conversationId}/reactions`);
    }
  );

  return () => {
    unsubMsgs();
    unsubReacts();
  };
}

export async function sendMessageToFirestore(params: {
  conversationId: string;
  myProfile: AuthUser;
  clientMessageId: string;
  body: string;
  replyTo: ReplyExcerpt | null;
  attachment: AttachmentInfo | null;
}): Promise<string> {
  const { conversationId, myProfile, clientMessageId, attachment } = params;
  const cleanedBody = params.body.trim().slice(0, 4000);
  if (!cleanedBody && !attachment) {
    throw new CloudActionError('Tin nhắn không được để trống.');
  }

  const kind: MessageKind = attachment
    ? attachment.isImage
      ? 'image'
      : isAudioMimeType(attachment.mimeType)
        ? 'voice'
        : 'file'
    : 'text';
  const lastPreviewBody =
    cleanedBody || (kind === 'voice' ? computeVoiceInboxPreview(attachment?.durationMs) : '');
  const msgId = generateUuid();
  const convRef = doc(db, 'conversations', conversationId);
  const msgRef = doc(db, 'conversations', conversationId, 'messages', msgId);
  const myMemberRef = doc(db, 'conversations', conversationId, 'members', myProfile.id);

  try {
    await runTransaction(db, async (tx) => {
      const convSnap = await tx.get(convRef);
      if (!convSnap.exists()) {
        throw new CloudActionError('Bạn không còn quyền truy cập cuộc trò chuyện này.');
      }
      const conv = convSnap.data();
      const memberUids: string[] = Array.isArray(conv.memberUids) ? conv.memberUids : [];
      if (!memberUids.includes(myProfile.id)) {
        throw new CloudActionError('Bạn không còn quyền truy cập cuộc trò chuyện này.');
      }

      if (conv.type === 'direct') {
        const otherUid = memberUids.find((u) => u !== myProfile.id);
        if (otherUid) {
          const [blockedByMeSnap, blockedByOtherSnap] = await Promise.all([
            tx.get(doc(db, 'profiles', myProfile.id, 'blocks', otherUid)),
            tx.get(doc(db, 'profiles', otherUid, 'blocks', myProfile.id)),
          ]);
          if (blockedByMeSnap.exists()) {
            throw new CloudActionError('Bạn đã chặn tài khoản này.');
          }
          if (blockedByOtherSnap.exists()) {
            throw new CloudActionError('Bạn không thể gửi tin nhắn trực tiếp tới tài khoản này.');
          }
        }
      }

      const myMemberSnap = await tx.get(myMemberRef);
      const newSeq = Number(conv.lastSeq || 0) + 1;
      const nowTs = serverTimestamp();

      tx.set(msgRef, {
        conversationId,
        seq: newSeq,
        senderId: myProfile.id,
        senderName: myProfile.displayName.slice(0, 64),
        senderUsername: myProfile.username.slice(0, 24),
        senderAvatarUrl: myProfile.avatarUrl ?? null,
        clientMessageId: clientMessageId.slice(0, 128),
        kind,
        body: cleanedBody,
        replyTo: params.replyTo
          ? {
              id: params.replyTo.id,
              senderId: params.replyTo.senderId,
              senderName: params.replyTo.senderName,
              kind: params.replyTo.kind,
              body: params.replyTo.body.slice(0, 300),
              deletedForAll: Boolean(params.replyTo.deletedForAll),
            }
          : null,
        attachment: attachment ? { ...attachment } : null,
        editedAt: null,
        deletedForAllAt: null,
        conversationMemberUids: memberUids,
        createdAt: nowTs,
      });

      tx.update(convRef, {
        lastSeq: newSeq,
        lastMessageId: msgId,
        lastMessageSenderId: myProfile.id,
        lastMessageSenderName: myProfile.displayName.slice(0, 64),
        lastMessageKind: kind,
        lastMessageBody: lastPreviewBody,
        lastMessageDeleted: false,
        lastMessageAt: nowTs,
        updatedAt: nowTs,
      });

      if (myMemberSnap.exists()) {
        const curRead = Number(myMemberSnap.data().lastReadSeq || 0);
        tx.update(myMemberRef, {
          lastReadSeq: Math.max(curRead, newSeq),
          lastReadAt: nowTs,
          typingAt: null,
        });
      }
    });
    return msgId;
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `conversations/${conversationId}/messages/${msgId}`);
  }
}

export async function recordCallHistoryEventInFirestore(params: {
  conversationId: string;
  myProfile: AuthUser;
  callId: string;
  mode: CallMode;
  outcome: CallOutcome;
  durationSec: number;
  callerUid: string;
  calleeUid: string;
}): Promise<void> {
  const { conversationId, myProfile, callId, mode, outcome, callerUid, calleeUid } = params;
  const safeDuration = Math.max(0, Math.min(86400, Math.round(params.durationSec || 0)));
  const msgId = `call_${callId}`;
  const convRef = doc(db, 'conversations', conversationId);
  const msgRef = doc(db, 'conversations', conversationId, 'messages', msgId);
  const callRef = doc(db, 'calls', callId);
  const myMemberRef = doc(db, 'conversations', conversationId, 'members', myProfile.id);

  try {
    await runTransaction(db, async (tx) => {
      const [convSnap, callSnap, existingMsgSnap, myMemberSnap] = await Promise.all([
        tx.get(convRef),
        tx.get(callRef),
        tx.get(msgRef),
        tx.get(myMemberRef),
      ]);

      if (!convSnap.exists() || !callSnap.exists()) return;
      if (existingMsgSnap.exists()) return;

      const callData = callSnap.data();
      if (callData.historyMessageId) return;

      const conv = convSnap.data();
      const memberUids: string[] = Array.isArray(conv.memberUids) ? conv.memberUids : [];
      if (!memberUids.includes(myProfile.id)) return;

      const newSeq = Number(conv.lastSeq || 0) + 1;
      const nowTs = serverTimestamp();
      const previewText = formatCallInboxPreview({
        mode,
        outcome,
        isCaller: callerUid === myProfile.id,
      });

      tx.set(msgRef, {
        conversationId,
        seq: newSeq,
        senderId: myProfile.id,
        senderName: myProfile.displayName.slice(0, 64),
        senderUsername: myProfile.username.slice(0, 24),
        senderAvatarUrl: myProfile.avatarUrl ?? null,
        clientMessageId: msgId.slice(0, 128),
        kind: 'call',
        body: '',
        replyTo: null,
        attachment: null,
        callInfo: {
          callId,
          mode,
          outcome,
          durationSec: safeDuration,
          callerUid,
          calleeUid,
        },
        editedAt: null,
        deletedForAllAt: null,
        conversationMemberUids: memberUids,
        createdAt: nowTs,
      });

      tx.update(convRef, {
        lastSeq: newSeq,
        lastMessageId: msgId,
        lastMessageSenderId: myProfile.id,
        lastMessageSenderName: myProfile.displayName.slice(0, 64),
        lastMessageKind: 'call',
        lastMessageBody: previewText,
        lastMessageDeleted: false,
        lastMessageAt: nowTs,
        updatedAt: nowTs,
      });

      tx.update(callRef, {
        historyMessageId: msgId,
        updatedAt: nowTs,
      });

      if (myMemberSnap.exists()) {
        const curRead = Number(myMemberSnap.data().lastReadSeq || 0);
        tx.update(myMemberRef, {
          lastReadSeq: Math.max(curRead, newSeq),
          lastReadAt: nowTs,
        });
      }
    });
  } catch {
    // Idempotent: if peer logged the event slightly earlier, do not surface duplicate error
  }
}

export async function editMessageInFirestore(
  conversationId: string,
  messageId: string,
  newBody: string
): Promise<void> {
  const cleaned = newBody.trim().slice(0, 4000);
  if (!cleaned) {
    throw new CloudActionError('Nội dung tin nhắn không được để trống.');
  }

  const convRef = doc(db, 'conversations', conversationId);
  const msgRef = doc(db, 'conversations', conversationId, 'messages', messageId);

  try {
    await runTransaction(db, async (tx) => {
      const [convSnap, msgSnap] = await Promise.all([tx.get(convRef), tx.get(msgRef)]);
      if (!convSnap.exists() || !msgSnap.exists()) {
        throw new CloudActionError('Không tìm thấy tin nhắn.');
      }
      const conv = convSnap.data();
      const nowTs = serverTimestamp();

      tx.update(msgRef, {
        body: cleaned,
        editedAt: nowTs,
      });

      if (conv.lastMessageId === messageId) {
        tx.update(convRef, {
          lastMessageBody: cleaned,
          updatedAt: nowTs,
        });
      }
    });
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `conversations/${conversationId}/messages/${messageId}`);
  }
}

export async function recallMessageForAllInFirestore(
  conversationId: string,
  messageId: string
): Promise<void> {
  const convRef = doc(db, 'conversations', conversationId);
  const msgRef = doc(db, 'conversations', conversationId, 'messages', messageId);

  try {
    await runTransaction(db, async (tx) => {
      const [convSnap, msgSnap] = await Promise.all([tx.get(convRef), tx.get(msgRef)]);
      if (!convSnap.exists() || !msgSnap.exists()) {
        throw new CloudActionError('Không tìm thấy tin nhắn.');
      }
      const conv = convSnap.data();
      const nowTs = serverTimestamp();

      tx.update(msgRef, {
        body: '',
        attachment: null,
        deletedForAllAt: nowTs,
      });

      if (conv.lastMessageId === messageId || conv.pinnedMessageId === messageId) {
        const convPatch: Record<string, unknown> = { updatedAt: nowTs };
        if (conv.lastMessageId === messageId) {
          convPatch.lastMessageBody = '';
          convPatch.lastMessageDeleted = true;
        }
        if (conv.pinnedMessageId === messageId) {
          convPatch.pinnedMessageId = null;
          convPatch.pinnedMessage = null;
        }
        tx.update(convRef, convPatch);
      }
    });
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `conversations/${conversationId}/messages/${messageId}`);
  }
}

export async function hideMessageForSelf(myUid: string, messageId: string): Promise<void> {
  const path = `profiles/${myUid}/hiddenMessages/${messageId}`;
  try {
    await setDoc(doc(db, 'profiles', myUid, 'hiddenMessages', messageId), {
      messageId,
      hiddenAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function toggleMessageReaction(
  conversationId: string,
  messageId: string,
  myUid: string,
  emoji: string
): Promise<void> {
  const trimmed = emoji.trim();
  if (!trimmed || Array.from(trimmed).length > 4) {
    throw new CloudActionError('Biểu cảm không hợp lệ.');
  }
  const reactionId = `${messageId}_${myUid}_${emojiToHex(trimmed)}`;
  const reactionRef = doc(db, 'conversations', conversationId, 'reactions', reactionId);

  try {
    const existing = await getDoc(reactionRef);
    if (existing.exists()) {
      await deleteDoc(reactionRef);
    } else {
      const convSnap = await getDoc(doc(db, 'conversations', conversationId));
      if (!convSnap.exists()) return;
      const memberUids = Array.isArray(convSnap.data().memberUids)
        ? convSnap.data().memberUids
        : [myUid];
      await setDoc(reactionRef, {
        conversationId,
        messageId,
        uid: myUid,
        emoji: trimmed,
        conversationMemberUids: memberUids,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.WRITE,
      `conversations/${conversationId}/reactions/${reactionId}`
    );
  }
}

// =========================================================
// GROUP MEMBERSHIP & ROLES
// =========================================================

export async function addGroupMember(params: {
  conversationId: string;
  actor: AuthUser;
  usernameOrId: { username?: string; userId?: string };
}): Promise<void> {
  let targetUser: UserSummary;
  if (params.usernameOrId.username) {
    const res = await lookupUserByUsername(params.usernameOrId.username, params.actor.id);
    targetUser = res.user;
  } else if (params.usernameOrId.userId) {
    const pSnap = await getDoc(doc(db, 'profiles', params.usernameOrId.userId));
    if (!pSnap.exists()) throw new CloudActionError('Không tìm thấy người dùng này.');
    targetUser = profileDataToUserSummary(pSnap.data());
  } else {
    throw new CloudActionError('Không tìm thấy người dùng này.');
  }

  const convRef = doc(db, 'conversations', params.conversationId);
  const sysMsgId = generateUuid();
  const nowTs = serverTimestamp();

  try {
    const convSnap = await getDoc(convRef);
    if (!convSnap.exists()) throw new CloudActionError('Không tìm thấy nhóm.');
    const conv = convSnap.data();
    const memberUids: string[] = Array.isArray(conv.memberUids) ? conv.memberUids : [];
    const actorRole: GroupRole =
      conv.ownerUid === params.actor.id
        ? 'owner'
        : Array.isArray(conv.adminUids) && conv.adminUids.includes(params.actor.id)
          ? 'admin'
          : 'member';

    if (!canManageGroupMember(actorRole, 'member', 'add')) {
      throw new CloudActionError('Bạn không có quyền thêm thành viên.');
    }
    if (memberUids.includes(targetUser.id)) {
      throw new CloudActionError('Người dùng đã ở trong nhóm.');
    }
    if (memberUids.length >= 50) {
      throw new CloudActionError('Nhóm tối đa 50 thành viên.');
    }

    const nextMemberUids = [...memberUids, targetUser.id];
    const newSeq = Number(conv.lastSeq || 0) + 1;
    const sysBody = `${params.actor.displayName} đã thêm ${targetUser.displayName}`;

    const batch = writeBatch(db);
    batch.update(convRef, {
      memberUids: nextMemberUids,
      lastSeq: newSeq,
      lastMessageId: sysMsgId,
      lastMessageSenderId: params.actor.id,
      lastMessageSenderName: params.actor.displayName,
      lastMessageKind: 'system',
      lastMessageBody: sysBody,
      lastMessageDeleted: false,
      lastMessageAt: nowTs,
      updatedAt: nowTs,
    });

    for (const existingUid of memberUids) {
      batch.update(doc(db, 'conversations', params.conversationId, 'members', existingUid), {
        conversationMemberUids: nextMemberUids,
      });
    }

    batch.set(doc(db, 'conversations', params.conversationId, 'members', targetUser.id), {
      uid: targetUser.id,
      role: 'member',
      visibleFromSeq: Number(conv.lastSeq || 0),
      lastReadSeq: Number(conv.lastSeq || 0),
      lastReadAt: null,
      isPinned: false,
      pinnedAt: null,
      isMuted: false,
      isArchived: false,
      draftText: '',
      draftReplyToId: null,
      typingAt: null,
      conversationMemberUids: nextMemberUids,
      joinedAt: nowTs,
    });

    batch.set(doc(db, 'conversations', params.conversationId, 'messages', sysMsgId), {
      conversationId: params.conversationId,
      seq: newSeq,
      senderId: params.actor.id,
      senderName: params.actor.displayName,
      senderUsername: params.actor.username,
      senderAvatarUrl: params.actor.avatarUrl ?? null,
      clientMessageId: `sys-${sysMsgId}`,
      kind: 'system',
      body: sysBody,
      replyTo: null,
      attachment: null,
      editedAt: null,
      deletedForAllAt: null,
      conversationMemberUids: nextMemberUids,
      createdAt: nowTs,
    });

    await batch.commit();
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `conversations/${params.conversationId}`);
  }
}

export async function changeGroupMemberRole(params: {
  conversationId: string;
  actor: AuthUser;
  targetUserId: string;
  action: 'promote' | 'demote' | 'transfer_owner';
}): Promise<void> {
  const { conversationId, actor, targetUserId, action } = params;
  const convRef = doc(db, 'conversations', conversationId);
  const sysMsgId = generateUuid();
  const nowTs = serverTimestamp();

  try {
    const [convSnap, targetProfileSnap] = await Promise.all([
      getDoc(convRef),
      getDoc(doc(db, 'profiles', targetUserId)),
    ]);
    if (!convSnap.exists()) throw new CloudActionError('Không tìm thấy nhóm.');
    const conv = convSnap.data();
    const memberUids: string[] = Array.isArray(conv.memberUids) ? conv.memberUids : [];
    const adminUids: string[] = Array.isArray(conv.adminUids) ? conv.adminUids : [];

    if (conv.ownerUid !== actor.id || !memberUids.includes(targetUserId) || targetUserId === actor.id) {
      throw new CloudActionError('Bạn không có quyền thay đổi vai trò thành viên này.');
    }

    const targetName = targetProfileSnap.exists()
      ? String(targetProfileSnap.data().displayName)
      : 'Thành viên';
    let nextOwnerUid = String(conv.ownerUid);
    let nextAdminUids = [...adminUids];
    let sysBody = '';

    const batch = writeBatch(db);
    if (action === 'promote') {
      if (!nextAdminUids.includes(targetUserId)) nextAdminUids.push(targetUserId);
      batch.update(doc(db, 'conversations', conversationId, 'members', targetUserId), {
        role: 'admin',
      });
      sysBody = `${targetName} đã trở thành quản trị viên`;
    } else if (action === 'demote') {
      nextAdminUids = nextAdminUids.filter((u) => u !== targetUserId);
      batch.update(doc(db, 'conversations', conversationId, 'members', targetUserId), {
        role: 'member',
      });
      sysBody = `${targetName} không còn là quản trị viên`;
    } else {
      nextOwnerUid = targetUserId;
      nextAdminUids = Array.from(new Set([...nextAdminUids.filter((u) => u !== targetUserId), actor.id]));
      batch.update(doc(db, 'conversations', conversationId, 'members', targetUserId), {
        role: 'owner',
      });
      batch.update(doc(db, 'conversations', conversationId, 'members', actor.id), {
        role: 'admin',
      });
      sysBody = `${targetName} đã trở thành trưởng nhóm`;
    }

    const newSeq = Number(conv.lastSeq || 0) + 1;
    batch.update(convRef, {
      ownerUid: nextOwnerUid,
      adminUids: nextAdminUids,
      lastSeq: newSeq,
      lastMessageId: sysMsgId,
      lastMessageSenderId: actor.id,
      lastMessageSenderName: actor.displayName,
      lastMessageKind: 'system',
      lastMessageBody: sysBody,
      lastMessageDeleted: false,
      lastMessageAt: nowTs,
      updatedAt: nowTs,
    });

    batch.set(doc(db, 'conversations', conversationId, 'messages', sysMsgId), {
      conversationId,
      seq: newSeq,
      senderId: actor.id,
      senderName: actor.displayName,
      senderUsername: actor.username,
      senderAvatarUrl: actor.avatarUrl ?? null,
      clientMessageId: `sys-${sysMsgId}`,
      kind: 'system',
      body: sysBody,
      replyTo: null,
      attachment: null,
      editedAt: null,
      deletedForAllAt: null,
      conversationMemberUids: memberUids,
      createdAt: nowTs,
    });

    await batch.commit();
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `conversations/${conversationId}`);
  }
}

async function pruneRemovedMemberFromMessagesAndReactions(
  conversationId: string,
  removedUid: string
): Promise<void> {
  const [msgsSnap, reactsSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'conversations', conversationId, 'messages'),
        where('conversationMemberUids', 'array-contains', removedUid)
      )
    ),
    getDocs(
      query(
        collection(db, 'conversations', conversationId, 'reactions'),
        where('conversationMemberUids', 'array-contains', removedUid)
      )
    ),
  ]);

  const ops: Array<{ ref: any; nextUids: string[] }> = [];
  for (const d of msgsSnap.docs) {
    const arr: string[] = Array.isArray(d.data().conversationMemberUids)
      ? d.data().conversationMemberUids
      : [];
    const next = arr.filter((u) => u !== removedUid);
    if (next.length > 0 && next.length !== arr.length) {
      ops.push({ ref: d.ref, nextUids: next });
    }
  }
  for (const d of reactsSnap.docs) {
    const arr: string[] = Array.isArray(d.data().conversationMemberUids)
      ? d.data().conversationMemberUids
      : [];
    const next = arr.filter((u) => u !== removedUid);
    if (next.length > 0 && next.length !== arr.length) {
      ops.push({ ref: d.ref, nextUids: next });
    }
  }

  for (let i = 0; i < ops.length; i += 400) {
    const chunk = ops.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.update(item.ref, { conversationMemberUids: item.nextUids });
    }
    await batch.commit();
  }
}

export async function removeGroupMember(params: {
  conversationId: string;
  actor: AuthUser;
  targetUserId: string;
}): Promise<void> {
  const { conversationId, actor, targetUserId } = params;
  const convRef = doc(db, 'conversations', conversationId);
  const sysMsgId = generateUuid();
  const nowTs = serverTimestamp();

  try {
    const [convSnap, targetProfileSnap] = await Promise.all([
      getDoc(convRef),
      getDoc(doc(db, 'profiles', targetUserId)),
    ]);
    if (!convSnap.exists()) throw new CloudActionError('Không tìm thấy nhóm.');
    const conv = convSnap.data();
    const memberUids: string[] = Array.isArray(conv.memberUids) ? conv.memberUids : [];
    const adminUids: string[] = Array.isArray(conv.adminUids) ? conv.adminUids : [];

    const actorRole: GroupRole =
      conv.ownerUid === actor.id ? 'owner' : adminUids.includes(actor.id) ? 'admin' : 'member';
    const targetRole: GroupRole =
      conv.ownerUid === targetUserId
        ? 'owner'
        : adminUids.includes(targetUserId)
          ? 'admin'
          : 'member';

    if (!canManageGroupMember(actorRole, targetRole, 'remove')) {
      throw new CloudActionError('Bạn không có quyền xóa thành viên này.');
    }

    const nextMemberUids = memberUids.filter((u) => u !== targetUserId);
    const nextAdminUids = adminUids.filter((u) => u !== targetUserId);
    const targetName = targetProfileSnap.exists()
      ? String(targetProfileSnap.data().displayName)
      : 'Thành viên';
    const sysBody = `${actor.displayName} đã xóa ${targetName} khỏi nhóm`;
    const newSeq = Number(conv.lastSeq || 0) + 1;

    const batch = writeBatch(db);
    batch.update(convRef, {
      memberUids: nextMemberUids,
      adminUids: nextAdminUids,
      lastSeq: newSeq,
      lastMessageId: sysMsgId,
      lastMessageSenderId: actor.id,
      lastMessageSenderName: actor.displayName,
      lastMessageKind: 'system',
      lastMessageBody: sysBody,
      lastMessageDeleted: false,
      lastMessageAt: nowTs,
      updatedAt: nowTs,
    });

    for (const remainingUid of nextMemberUids) {
      batch.update(doc(db, 'conversations', conversationId, 'members', remainingUid), {
        conversationMemberUids: nextMemberUids,
      });
    }
    batch.delete(doc(db, 'conversations', conversationId, 'members', targetUserId));

    batch.set(doc(db, 'conversations', conversationId, 'messages', sysMsgId), {
      conversationId,
      seq: newSeq,
      senderId: actor.id,
      senderName: actor.displayName,
      senderUsername: actor.username,
      senderAvatarUrl: actor.avatarUrl ?? null,
      clientMessageId: `sys-${sysMsgId}`,
      kind: 'system',
      body: sysBody,
      replyTo: null,
      attachment: null,
      editedAt: null,
      deletedForAllAt: null,
      conversationMemberUids: nextMemberUids,
      createdAt: nowTs,
    });

    await batch.commit();
    await pruneRemovedMemberFromMessagesAndReactions(conversationId, targetUserId);
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `conversations/${conversationId}`);
  }
}

export async function leaveGroupConversation(params: {
  conversationId: string;
  actor: AuthUser;
  transferToUserId?: string;
}): Promise<void> {
  const { conversationId, actor, transferToUserId } = params;
  const convRef = doc(db, 'conversations', conversationId);
  const nowTs = serverTimestamp();

  try {
    const convSnap = await getDoc(convRef);
    if (!convSnap.exists()) throw new CloudActionError('Không tìm thấy nhóm.');
    const conv = convSnap.data();
    const memberUids: string[] = Array.isArray(conv.memberUids) ? conv.memberUids : [];
    const adminUids: string[] = Array.isArray(conv.adminUids) ? conv.adminUids : [];

    if (conv.type !== 'group' || !memberUids.includes(actor.id)) {
      throw new CloudActionError('Không thể rời cuộc trò chuyện này.');
    }

    if (memberUids.length <= 1) {
      await deleteDoc(convRef);
      return;
    }

    if (conv.ownerUid === actor.id) {
      if (!transferToUserId || transferToUserId === actor.id || !memberUids.includes(transferToUserId)) {
        throw new CloudActionError(
          'Vui lòng chuyển quyền trưởng nhóm cho một thành viên trước khi rời nhóm.',
          undefined,
          'OWNER_TRANSFER_REQUIRED'
        );
      }
      await changeGroupMemberRole({
        conversationId,
        actor,
        targetUserId: transferToUserId,
        action: 'transfer_owner',
      });
    }

    const refreshedSnap = await getDoc(convRef);
    const refreshed = refreshedSnap.data()!;
    const currentMembers: string[] = Array.isArray(refreshed.memberUids)
      ? refreshed.memberUids
      : memberUids;
    const currentAdmins: string[] = Array.isArray(refreshed.adminUids)
      ? refreshed.adminUids
      : adminUids;

    const nextMemberUids = currentMembers.filter((u) => u !== actor.id);
    const nextAdminUids = currentAdmins.filter((u) => u !== actor.id);
    const sysMsgId = generateUuid();
    const newSeq = Number(refreshed.lastSeq || 0) + 1;
    const sysBody = `${actor.displayName} đã rời nhóm`;

    // First remove self from existing messages/reactions while still a member (required by rules)
    await pruneRemovedMemberFromMessagesAndReactions(conversationId, actor.id);

    const batch = writeBatch(db);
    batch.update(convRef, {
      memberUids: nextMemberUids,
      adminUids: nextAdminUids,
      lastSeq: newSeq,
      lastMessageId: sysMsgId,
      lastMessageSenderId: actor.id,
      lastMessageSenderName: actor.displayName,
      lastMessageKind: 'system',
      lastMessageBody: sysBody,
      lastMessageDeleted: false,
      lastMessageAt: nowTs,
      updatedAt: nowTs,
    });

    for (const remainingUid of nextMemberUids) {
      batch.update(doc(db, 'conversations', conversationId, 'members', remainingUid), {
        conversationMemberUids: nextMemberUids,
      });
    }
    batch.delete(doc(db, 'conversations', conversationId, 'members', actor.id));

    batch.set(doc(db, 'conversations', conversationId, 'messages', sysMsgId), {
      conversationId,
      seq: newSeq,
      senderId: actor.id,
      senderName: actor.displayName,
      senderUsername: actor.username,
      senderAvatarUrl: actor.avatarUrl ?? null,
      clientMessageId: `sys-${sysMsgId}`,
      kind: 'system',
      body: sysBody,
      replyTo: null,
      attachment: null,
      editedAt: null,
      deletedForAllAt: null,
      conversationMemberUids: nextMemberUids,
      createdAt: nowTs,
    });

    await batch.commit();
  } catch (err) {
    if (err instanceof CloudActionError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `conversations/${conversationId}`);
  }
}
