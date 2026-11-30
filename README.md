# Joy Messenger

A mobile-first, monochrome real-time messaging web application built with React, TypeScript, Tailwind CSS, Google Cloud Firebase Authentication, Cloud Firestore, and an Express attachment server.

## Features

- **Google Cloud Authentication & Profiles**: Sign in or register using **Username + Password**, **Email + Password**, or **Google Sign-In** (`signInWithPopup`), claim a unique case-insensitive `@username` atomically via `/usernames/{username}` transactions, isolate private user emails in `/users_private/{uid}`, and keep `@username` login hints encrypted via PBKDF2+AES-GCM in `/username_hints/{username}`.
- **Cloud Firestore Real-Time Messaging**: Live `onSnapshot` subscriptions for conversations, messages, emoji reactions, typing indicators, and read receipts (`Đang gửi`, `Đã gửi`, `Đã xem`, `Gửi thất bại · Thử lại`), backed by hardened `firestore.rules`.
- **Conversations & Discovery**: Empty inbox onboarding, exact `@username` lookup, deduplicated 1-to-1 conversations, saved contacts (`Danh bạ`), drafts (`Bản nháp`), pin/mute/archive (`Đã lưu trữ`), and unread counts.
- **Rich Chat Actions**: Replies with source jump, text editing (`đã chỉnh sửa`), recall for everyone (`Tin nhắn đã được thu hồi`) vs hide for self, emoji reactions, in-chat search, paginated history loading, and block/unblock controls enforced in Firestore rules.
- **Photos, Documents & Private Groups**: Firebase ID-token authenticated uploads (10 MB images, 25 MB documents), full-screen image lightbox, private groups with `owner` / `admin` / `member` roles, history visibility from join time, member removal with `conversationMemberUids` pruning, pinned messages, and owner transfer before leaving.
- **1:1 Voice & Video Calls (WebRTC + Firestore Signaling)**: Direct-chat **Gọi thoại** and **Gọi video** buttons, responsive narrow-screen header menu, full call states (`Đang gọi…`, `Đang đổ chuông…`, `Đang kết nối…`, live timer, `Đang kết nối lại…`), audio-only answer option on incoming video calls, minimized call bar across conversations, real camera hardware release when toggled off, front/rear camera switching, speaker/output device selector where supported, 30s missed-call timeout, collision/busy handling, multi-device ring dismissal, and single deduplicated call history cards with **Gọi lại**.
- **Recorded Voice Messages**: Tap-based (plus optional press-and-hold slide-left cancel / slide-up lock) voice recorder for both direct chats and private groups, first-use Vietnamese mic permission explanation, live timer up to 5 minutes, preview player with discard/rerecord/send, single-active-playback voice bubbles (`1×` / `1.5×` / `2×`), and interruption protection when a call arrives.
- **Monochrome Themes & PWA**: Dark (`#0A0A0A`), Light (`#FFFFFF`), and System themes; installable Progressive Web App with relative subpath support (`base: './'`) for GitHub Pages and standalone servers.

## Setup & Startup

### 1. Install Dependencies

```bash
bun install
```

### 2. Google Cloud & Firebase Configuration

Firebase configuration is stored in `firebase-applet-config.json` and Firestore security rules live in `firestore.rules` (validated against `@firebase/eslint-plugin-security-rules` via `eslint.config.mjs`).

Verify rules linting:

```bash
npx eslint firestore.rules
```

To use **Username/Password** or **Email/Password** login & registration, ensure the **Email/Password** provider is enabled in Firebase Console:
- Open `Firebase Console → Authentication → Sign-in method → Email/Password` and turn it **On**.
- If deploying to GitHub Pages (e.g. `https://<username>.github.io`), add `<username>.github.io` under `Authentication → Settings → Authorized domains`.

### 3. Deploying to GitHub Pages

Do **not** point GitHub Pages directly at raw repository source (`index.html` referencing `/src/main.tsx` causes a blank white screen). Instead:
1. Push this repository (including `.github/workflows/static.yml`) to GitHub.
2. In your repository **Settings → Pages → Source**, choose **GitHub Actions**.
3. Alternatively, run `bun run build` locally and publish the contents of `dist/` (configured with `base: './'` for subpath compatibility).

### 4. Configure Environment, STUN/TURN & Optional Audio Transcoding

Copy `.env.example` to `.env` if you want to customize server defaults:

```bash
cp .env.example .env
```

Core environment variables:
- `PORT=3000`
- `HOST=0.0.0.0`
- `ATTACHMENTS_DB_PATH=./data/attachments.db`
- `UPLOAD_DIR=./data/uploads`
- `VITE_API_BASE_URL=` (optional remote API origin when hosting frontend separately on GitHub Pages)

#### Backend STUN/TURN Configuration (`GET /api/rtc/ice-servers`)
Never place permanent TURN secrets in `VITE_*` client variables. Configure ICE/TURN only on the Express backend via environment variables:
- `STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302`
- **Option A — Short-lived HMAC credentials (`coturn` `--use-auth-secret`)**:
  - `TURN_URLS=turn:turn.yourdomain.com:3478?transport=udp,turns:turn.yourdomain.com:5349?transport=tcp`
  - `TURN_AUTH_SECRET=<long-random-shared-secret>`
  - `TURN_CREDENTIAL_TTL_SECONDS=600` (default `600` seconds)
  - How it works: `GET /api/rtc/ice-servers` verifies the caller's Firebase ID token and generates ephemeral RFC-style HMAC-SHA1 `username` (`<expiryUnix>:<uid>`) and `credential` tokens without ever exposing `TURN_AUTH_SECRET` to clients.
- **Option B — Pre-configured or managed TURN (`Metered` / `Twilio` / static `coturn`)**:
  - `TURN_STATIC_USERNAME=<username>`
  - `TURN_STATIC_CREDENTIAL=<password>`
  - Or run your own `coturn` server on a VPS with `use-auth-secret`, `static-auth-secret=<TURN_AUTH_SECRET>`, `realm=turn.yourdomain.com`, and TLS certificates on port `5349` (`turns:`).

#### Optional Cross-Browser Voice Transcoding (`ffmpeg`)
- Chrome/Android commonly record `audio/webm;codecs=opus`, whereas iOS Safari prefers MP4/AAC (`audio/mp4`).
- If `ffmpeg` is installed in the backend container/host `PATH`, `server.ts` automatically transcodes uploaded `.webm`/`.ogg` voice messages into `audio/mp4` (`.m4a`, AAC `64k`) so iPhone/Safari users can play voice notes recorded on Android/Chrome smoothly. Without `ffmpeg`, audio files are still uploaded and streamed with HTTP `Range` (`206 Partial Content`) support.

#### Mobile HTTPS Requirement
Browsers block `navigator.mediaDevices.getUserMedia` and `MediaRecorder` on non-localhost insecure HTTP URLs. When testing across two phones on your local network or internet, always serve the app over **HTTPS** (reverse proxy, tunnel, or production HTTPS domain).

### 5. Start the Application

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

## Cách thử Joy Messenger với hai tài khoản

1. Mở Joy Messenger trên trình duyệt thứ nhất (ví dụ cửa sổ bình thường), chọn **Tạo tài khoản** (theo **Tên người dùng**, **Email**, hoặc **Tiếp tục với Google**) để tạo tài khoản `minhanh`.
2. Mở một trình duyệt khác hoặc hồ sơ trình duyệt riêng biệt, tạo tài khoản thứ hai với `@tên_người_dùng` khác (ví dụ `trung`).
3. Ở tài khoản `minhanh`, bấm **Bắt đầu trò chuyện**, nhập `@trung` để tìm, chọn **Gửi lời chào đầu tiên** và gửi `Chào bạn 👋`.
4. Tài khoản `trung` sẽ thấy cuộc trò chuyện xuất hiện ngay lập tức qua Cloud Firestore mà không cần tải lại trang. Mở cuộc trò chuyện để xem trạng thái **Đã xem** cập nhật theo thời gian thực.

## Cách thử gọi thoại, gọi video và gửi tin nhắn thoại

1. **Chuẩn bị hai thiết bị HTTPS**: Mở Joy Messenger bằng **HTTPS** trên hai điện thoại (hoặc một điện thoại và một máy tính), đăng nhập hai tài khoản khác nhau (ví dụ `minhanh` và `trung`) và mở cuộc trò chuyện trực tiếp giữa hai người.
2. **Thử gọi thoại**: Trên máy `minhanh`, bấm biểu tượng **Gọi thoại** ở góc trên cuộc trò chuyện (hoặc trong menu cuộc trò chuyện trên màn hình rất hẹp nếu mở **Gọi video**). Kiểm tra trạng thái lần lượt chuyển `Đang gọi…` → `Đang đổ chuông…`. Trên máy `trung`, dù đang xem cuộc trò chuyện khác vẫn hiện màn hình **Cuộc gọi đến** với hai nút **Nhận cuộc gọi** và **Từ chối**.
3. **Thử thu nhỏ & kết thúc**: Khi đã kết nối, thử tắt/bật micro, thu nhỏ cuộc gọi thành thanh gọn phía trên để quay lại đọc tin nhắn, sau đó bấm **Kết thúc** và kiểm tra sự kiện cuộc gọi lưu đúng 1 thẻ trong lịch sử trò chuyện.
4. **Thử tin nhắn thoại**: Khi ô nhập chữ trống, chạm biểu tượng micro **Ghi âm tin nhắn thoại** ở bên phải ô nhập, đọc hộp thoại giải thích quyền micro bằng tiếng Việt ở lần đầu, ghi thử một đoạn ngắn, bấm **Dừng ghi**, nghe lại ở chế độ xem trước rồi bấm **Gửi tin nhắn thoại** (hoặc thử nút xóa / ghi lại). Cả hai tài khoản trong đoạn chat 1-1 lẫn nhóm riêng tư đều có thể phát, tua thanh tiến độ và đổi tốc độ `1×` / `1.5×` / `2×`.
5. **Thử gọi video**: Bấm **Gọi video**, kiểm tra máy nhận có 3 lựa chọn **Nhận bằng video**, **Nghe bằng âm thanh**, và **Từ chối** (quyền camera/micro chỉ được xin sau khi bấm nhận). Thử tắt camera (màn hình bên kia hiện ảnh đại diện + `Camera đã tắt`) và đổi camera trước/sau trên điện thoại.
6. **Kiểm tra giữa Wi-Fi nhà và 4G/5G (TURN)**: Đặt một điện thoại dùng Wi-Fi và một điện thoại dùng dữ liệu di động sau khi cấu hình `TURN_URLS` + `TURN_AUTH_SECRET` ở backend. Có thể thêm `?relayOnly=1` vào URL để ép trình duyệt đi qua máy chủ TURN (`iceTransportPolicy: 'relay'`) nhằm xác nhận kết nối xuyên NAT hoạt động ổn định.
7. **Lưu ý về thông báo khi đóng hẳn trình duyệt**: Khi ứng dụng đang mở (kể cả đang xem cuộc trò chuyện khác), chuông và màn hình cuộc gọi đến hiển thị tức thì qua kết nối thời gian thực. Tuy nhiên, nếu người nhận đã đóng hẳn trình duyệt/tab trên điện thoại, trình duyệt web chưa thể đánh thức chuông cuộc gọi như ứng dụng gốc khi chưa có Web Push server + FCM Push Service Worker riêng; trong trường hợp này người gọi sẽ thấy hết thời gian 30 giây và hệ thống lưu 1 sự kiện **Cuộc gọi nhỡ** trong cuộc trò chuyện.
