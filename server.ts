import 'dotenv/config';
import crypto from 'crypto';
import Database from 'better-sqlite3';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import { csrfProtection, parseImageDimensions } from './server/security.ts';

const adminApp =
  getApps().length > 0 ? getApps()[0] : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || './data/uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const attDbPath = path.resolve(process.env.ATTACHMENTS_DB_PATH || './data/attachments.db');
fs.mkdirSync(path.dirname(attDbPath), { recursive: true });
const attDb = new Database(attDbPath);
attDb.pragma('journal_mode = WAL');
attDb.exec(`
  CREATE TABLE IF NOT EXISTS cloud_attachments (
    id TEXT PRIMARY KEY,
    uploader_uid TEXT NOT NULL,
    scope TEXT NOT NULL CHECK(scope IN ('message', 'avatar', 'group_avatar')),
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_key TEXT NOT NULL,
    width INTEGER NULL,
    height INTEGER NULL,
    created_at INTEGER NOT NULL
  );
`);

const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/ogg',
]);
const DOC_MIME_TYPES = new Set([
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

const EXT_MIME_FALLBACK: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
};

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_DOC_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB

interface AuthedRequest extends Request {
  auth?: {
    uid: string;
    email?: string;
  };
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  next();
});
app.use('/api', csrfProtection);

async function requireFirebaseAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  const token =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';

  if (!token) {
    res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.auth = { uid: decoded.uid, email: decoded.email };
    next();
  } catch {
    res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.' });
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, cloud: 'firebase' });
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_DOC_BYTES + 1024,
  },
});

app.post(
  '/api/uploads',
  requireFirebaseAuth,
  upload.single('file'),
  (req: AuthedRequest, res: Response) => {
    const userId = req.auth!.uid;
    const file = req.file;
    const scope = String(req.body?.scope || 'message') as 'message' | 'avatar' | 'group_avatar';

    if (!file) {
      res.status(400).json({ error: 'Vui lòng chọn tệp để tải lên.' });
      return;
    }

    if (!['message', 'avatar', 'group_avatar'].includes(scope)) {
      res.status(400).json({ error: 'Loại tệp tải lên không hợp lệ.' });
      return;
    }

    const rawExt = path.extname(file.originalname).toLowerCase();
    const resolvedMime =
      file.mimetype && file.mimetype !== 'application/octet-stream'
        ? file.mimetype === 'image/jpg'
          ? 'image/jpeg'
          : file.mimetype.toLowerCase()
        : EXT_MIME_FALLBACK[rawExt] || file.mimetype;

    const isImage = IMAGE_MIME_TYPES.has(resolvedMime);
    const isVideo = VIDEO_MIME_TYPES.has(resolvedMime);
    const isDoc = DOC_MIME_TYPES.has(resolvedMime);

    if (scope === 'avatar' || scope === 'group_avatar') {
      if (!isImage) {
        res
          .status(400)
          .json({ error: 'Ảnh đại diện chỉ hỗ trợ định dạng JPG, PNG, WebP hoặc GIF.' });
        return;
      }
      if (file.size > MAX_AVATAR_BYTES) {
        res.status(400).json({ error: 'Ảnh đại diện tối đa 5 MB.' });
        return;
      }
    } else {
      if (!isImage && !isVideo && !isDoc) {
        res.status(400).json({ error: 'Định dạng tệp chưa được hỗ trợ.' });
        return;
      }
      if (isImage && file.size > MAX_IMAGE_BYTES) {
        res.status(400).json({ error: 'Ảnh tối đa 10 MB.' });
        return;
      }
      if (isVideo && file.size > MAX_VIDEO_BYTES) {
        res.status(400).json({ error: 'Video tối đa 25 MB.' });
        return;
      }
      if (!isImage && !isVideo && file.size > MAX_DOC_BYTES) {
        res.status(400).json({ error: 'Tài liệu tối đa 25 MB.' });
        return;
      }
    }

    const ext =
      rawExt.replace(/[^a-z0-9.]/g, '').slice(0, 10) || '.bin';
    const id = crypto.randomUUID();
    const storageKey = `${id}${ext}`;
    const resolved = path.resolve(UPLOAD_DIR, storageKey);
    if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Đường dẫn tệp không hợp lệ.' });
      return;
    }

    fs.writeFileSync(resolved, file.buffer);
    const dims = isImage ? parseImageDimensions(file.buffer, resolvedMime) : null;
    const safeOriginalName =
      Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 180) || `file${ext}`;

    attDb
      .prepare(
        `INSERT INTO cloud_attachments (id, uploader_uid, scope, original_name, mime_type, size_bytes, storage_key, width, height, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        userId,
        scope,
        safeOriginalName,
        resolvedMime,
        file.size,
        storageKey,
        dims?.width ?? null,
        dims?.height ?? null,
        Date.now()
      );

    res.status(201).json({
      attachment: {
        id,
        originalName: safeOriginalName,
        mimeType: resolvedMime,
        sizeBytes: file.size,
        width: dims?.width ?? null,
        height: dims?.height ?? null,
        url: `/api/attachments/${id}`,
        isImage,
      },
    });
  }
);

app.get('/api/attachments/:id', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
  const att = attDb
    .prepare('SELECT * FROM cloud_attachments WHERE id = ?')
    .get(req.params.id) as any;

  if (!att) {
    res.status(404).json({ error: 'Không tìm thấy tệp.' });
    return;
  }

  const filePath = path.resolve(UPLOAD_DIR, att.storage_key);
  if (!filePath.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Tệp không tồn tại.' });
    return;
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', att.mime_type);
  const isInlineMedia = IMAGE_MIME_TYPES.has(att.mime_type) || VIDEO_MIME_TYPES.has(att.mime_type);
  const encodedName = encodeURIComponent(att.original_name);
  res.setHeader(
    'Content-Disposition',
    `${isInlineMedia && req.query.download !== '1' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`
  );
  res.sendFile(filePath);
});

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    res.status(400).json({ error: 'Tệp vượt quá dung lượng cho phép.' });
    return;
  }
  res.status(500).json({ error: 'Đã xảy ra lỗi máy chủ.' });
});

const server = http.createServer(app);

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve('dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, HOST, () => {
    console.log(`Joy Messenger listening on http://${HOST}:${PORT}`);
  });
}

startServer();
