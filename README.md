# Joy Messenger

A mobile-first, monochrome real-time messaging web application built with React, TypeScript, Tailwind CSS, Google Cloud Firebase Authentication, Cloud Firestore, and an Express attachment server.

## Features

- **Google Cloud Authentication & Profiles**: Sign in securely with Google (`signInWithPopup`), claim a unique case-insensitive `@username` atomically via `/usernames/{username}` transactions, and isolate private user emails in `/users_private/{uid}` separately from `/profiles/{uid}`.
- **Cloud Firestore Real-Time Messaging**: Live `onSnapshot` subscriptions for conversations, messages, emoji reactions, typing indicators, and read receipts (`Đang gửi`, `Đã gửi`, `Đã xem`, `Gửi thất bại · Thử lại`), backed by hardened `firestore.rules`.
- **Conversations & Discovery**: Empty inbox onboarding, exact `@username` lookup, deduplicated 1-to-1 conversations, saved contacts (`Danh bạ`), drafts (`Bản nháp`), pin/mute/archive (`Đã lưu trữ`), and unread counts.
- **Rich Chat Actions**: Replies with source jump, text editing (`đã chỉnh sửa`), recall for everyone (`Tin nhắn đã được thu hồi`) vs hide for self, emoji reactions, in-chat search, paginated history loading, and block/unblock controls enforced in Firestore rules.
- **Photos, Documents & Private Groups**: Firebase ID-token authenticated uploads (10 MB images, 25 MB documents), full-screen image lightbox, private groups with `owner` / `admin` / `member` roles, history visibility from join time, member removal with `conversationMemberUids` pruning, pinned messages, and owner transfer before leaving.
- **Monochrome Themes & PWA**: Dark (`#0A0A0A`), Light (`#FFFFFF`), and System themes; installable Progressive Web App with manifest, icons, service worker excluding `/api/*`, offline indicator, and update prompt.

## Setup & Startup

### 1. Install Dependencies

```bash
npm install
```

### 2. Google Cloud & Firebase Configuration

Firebase configuration is stored in `firebase-applet-config.json` and Firestore security rules live in `firestore.rules` (validated against `@firebase/eslint-plugin-security-rules` via `eslint.config.mjs`).

Verify rules linting:

```bash
npx eslint firestore.rules
```

### 3. Configure Environment

Copy `.env.example` to `.env` if you want to customize server defaults:

```bash
cp .env.example .env
```

Environment variables:
- `PORT=3000`
- `HOST=0.0.0.0`
- `ATTACHMENTS_DB_PATH=./data/attachments.db`
- `UPLOAD_DIR=./data/uploads`

### 4. Start the Application

Development (Express + Vite middleware on port 3000):

```bash
npm run dev
```

Production build and start:

```bash
npm run build
npm start
```

Run unit tests and typecheck:

```bash
npm test
npm run lint
```

---

## Cách thử Joy Messenger với hai tài khoản Google

1. Mở Joy Messenger trên trình duyệt thứ nhất (ví dụ cửa sổ bình thường) và bấm **Đăng nhập với Google**.
2. Nếu là lần đầu đăng nhập, hoàn tất bước **Hoàn tất hồ sơ Joy** bằng cách chọn `@tên_người_dùng` (ví dụ `minhanh`) và tên hiển thị `Minh Anh`.
3. Mở một trình duyệt khác hoặc hồ sơ trình duyệt riêng biệt, đăng nhập bằng tài khoản Google thứ hai và chọn `@tên_người_dùng` khác (ví dụ `tuananh`).
4. Ở tài khoản `minhanh`, bấm **Bắt đầu trò chuyện**, nhập `@tuananh` để tìm, chọn **Gửi lời chào đầu tiên** và gửi `Chào bạn 👋`.
5. Tài khoản `tuananh` sẽ thấy cuộc trò chuyện xuất hiện ngay lập tức qua Cloud Firestore mà không cần tải lại trang. Mở cuộc trò chuyện để xem trạng thái **Đã xem** cập nhật theo thời gian thực.
