# Joy Messenger Security Specification

## 1. Access & Data Invariants
1. **Non-Anonymous Auth & Default-Deny**: All protected Firestore operations require `request.auth != null && request.auth.token.firebase.sign_in_provider != 'anonymous'` (supporting Google Sign-In and Email/Username + Password accounts). Unmatched paths are denied by catch-all `match /{document=**} { allow read, write: if false; }`.
2. **PII Isolation**: User email is stored exclusively in `/users_private/{userId}` (`allow read, create, update: if isOwner(userId)`). `/profiles/{userId}`, `/usernames/{username}`, and `/username_hints/{username}` never store plaintext email or phone numbers and prohibit blanket `allow list`. `/username_hints/{username}` only stores PBKDF2+AES-256-GCM ciphertext authenticated by the user's own password.
3. **Username Ownership & Immutability**: `/usernames/{username}` can only be claimed once (`allow create` only when `!exists`, with `uid == request.auth.uid`, coupled atomically via `getAfter(/profiles/{uid})` and `profiles/{uid}` checking `existsAfter(/usernames/{username})`). Exact `get` is permitted for pre-registration uniqueness checks while `allow list: if false` blocks enumeration. Username cannot be reassigned or deleted by another user.
4. **Direct Chat Block Enforcement**: Creating a message in a direct conversation is denied if either participant has a block document (`/profiles/{otherUid}/blocks/{senderUid}` or `/profiles/{senderUid}/blocks/{otherUid}`).
5. **Group RBAC & Membership Removal**:
   - Only `owner` and `admin` (stored in `conversations/{cid}.ownerUid` and `adminUids`) can add members, edit group info/pin, or remove lower-ranked members.
   - Only `owner` can promote/demote admins or transfer ownership.
   - Removed members lose `memberUids` membership and are removed from `conversationMemberUids`, preventing subsequent `get` and `list` access.
   - New group members have `visibleFromSeq = conversation.lastSeq` and are absent from prior messages' `conversationMemberUids`.
6. **Message Integrity & Recall**:
   - Messages require `senderId == request.auth.uid`, valid `seq == getAfter(conversation).data.lastSeq`, and non-empty `body` or valid `attachment`.
   - Only the original sender (`resource.data.senderId == request.auth.uid`) can edit `body` or recall (`deletedForAllAt == request.time`, `body == ''`, `attachment == null`) non-system messages.
7. **Server Timestamps & Bounded Arrays**:
   - `createdAt == request.time` on create and is immutable on update.
   - All UID arrays (`memberUids`, `adminUids`, `conversationMemberUids`) are bounded to `<= 50` elements.
8. **Zero `get()`/`exists()` inside `allow list`**:
   - Every `allow list` expression evaluates only `resource.data` against `request.auth.uid` (no `get()`/`exists()` calls).
9. **Conversation-Scoped Media & Immutable Avatars**:
   - `/avatars/{avatarId}` permits direct `get` for authenticated users (`allow list: if false`), immutable `create` only with `uid == request.auth.uid` and bounded size (`<= 700,000` base64 chars).
   - `/conversations/{cid}/attachments/{aid}` and `/chunks/{chunkId}` enforce `isConversationMember(cid)` on both `get` and `create`, disallow `list` (`allow list: if false`), and cap each chunk well below the 1 MiB document limit (`<= 550,000` chars), including voice audio chunks (`durationMs` and `waveform` bounded).
10. **Authoritative 1:1 Call Signaling & Terminal State Locking**:
   - `/calls/{callId}` is scoped strictly to `participantUids` (2 distinct members of a direct conversation), denies blocked direct conversations, validates all state transitions, prevents multi-device hijack once `calleeDeviceId` is claimed, and locks terminal states (`ended`, `declined`, `missed`, `busy`, `cancelled`, `failed`) except for a single atomic `historyMessageId` marker (`call_<callId>`).
   - `/calls/{callId}/candidates/{candidateId}` requires `senderUid == request.auth.uid`, parent `/calls/{callId}` membership, and non-terminal call status; `allow list` checks only `resource.data.participantUids` without `get()`/`exists()`.

## 2. Adversarial "Dirty Dozen" Payloads Tested
1. Unauthenticated read/write to `/profiles`, `/conversations`, `/messages`, `/calls`.
2. Anonymous token attempting profile creation, message send, or call signaling.
3. Spoofed `senderId` in message creation or `callerUid` in call creation (`!= request.auth.uid`).
4. Claiming another user's `@username` or overwriting an existing `/usernames/{username}`.
5. Reading another user's `/users_private/{otherUid}` or `/profiles/{otherUid}/contacts` / `blocks` / `hiddenMessages`, or eavesdropping on another pair's `/calls/{callId}` or ICE candidates.
6. Listing `/profiles`, `/usernames`, `/calls` without `participantUids`, or `/attachments`.
7. Regular group `member` attempting to promote themselves to `admin`/`owner` or edit group title.
8. Non-sender attempting to edit or recall (`deletedForAllAt`) someone else's message or voice note, or attempting to edit a `call` history card.
9. Blocked user attempting to send a direct message or initiate a `/calls/{callId}` invite (`exists(/profiles/{otherUid}/blocks/{uid})`).
10. Backdated/forged `createdAt`, `updatedAt`, `editedAt`, or `endedAt` (`!= request.time`), or mutating a terminal call back to `'ringing'`/`'connected'`.
11. Unbounded `memberUids` (> 50), unbounded `offerSdp` (> 32 KB), or shadow fields injected into documents.
12. Second device of callee attempting to overwrite an already-claimed `calleeDeviceId` on `/calls/{callId}`.

