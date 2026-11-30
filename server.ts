import 'dotenv/config';
import { execFile } from 'child_process';
import crypto from 'crypto';
import Database from 'better-sqlite3';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { createServer as createViteServer } from 'vite';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import { buildIceServerConfig } from './server/rtcConfig.ts';
import { csrfProtection, parseImageDimensions } from './server/security.ts';

const execFileAsync = promisify(execFile);

const adminApp =
  getApps().length > 0 ? getApps()[0] : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || './data/uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

let ffmpegAvailable: boolean | null = null;
async function checkFfmpegAvailable(): Promise<boolean> {
  if (process.env.VOICE_TRANSCODE_FFMPEG === 'off') return false;
  if (ffmpegAvailable !== null) return ffmpegAvailable;
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
    ffmpegAvailable = true;
  } catch {
    ffmpegAvailable = false;
  }
  return ffmpegAvailable;
}

async function transcodeAudioToM4aIfNeeded(
  inputBuffer: Buffer,
  inputExt: string,
  mimeType: string
): Promise<{ buffer: Buffer; ext: string; mimeType: string } | null> {
  if (mimeType !== 'audio/webm' && mimeType !== 'audio/ogg') {
    return null;
  }
  const hasFfmpeg = await checkFfmpegAvailable();
  if (!hasFfmpeg) return null;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'joy-voice-'));
  const inPath = path.join(tmpDir, `in${inputExt || '.webm'}`);
  const outPath = path.join(tmpDir, 'out.m4a');
  try {
    fs.writeFileSync(inPath, inputBuffer);
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', inPath, '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', outPath],
      { timeout: 15_000 }
    );
    const outBuf = fs.readFileSync(outPath);
    if (outBuf.length > 0) {
      return { buffer: outBuf, ext: '.m4a', mimeType: 'audio/mp4' };
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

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
const AUDIO_MIME_TYPES = new Set([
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
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.wav': 'audio/wav',
  '.weba': 'audio/webm',
};

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB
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

app.get('/api/rtc/ice-servers', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
  const relayOnly = req.query.relayOnly === '1' || req.query.relayOnly === 'true';
  const config = buildIceServerConfig(process.env, req.auth!.uid, { relayOnly });
  res.json(config);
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
  async (req: AuthedRequest, res: Response) => {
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
    const rawMimeBase = (file.mimetype || '').toLowerCase().split(';')[0];
    let resolvedMime =
      rawMimeBase && rawMimeBase !== 'application/octet-stream'
        ? rawMimeBase === 'image/jpg'
          ? 'image/jpeg'
          : rawMimeBase === 'audio/x-m4a' || rawMimeBase === 'audio/m4a'
            ? 'audio/mp4'
            : rawMimeBase
        : EXT_MIME_FALLBACK[rawExt] || rawMimeBase;

    const isImage = IMAGE_MIME_TYPES.has(resolvedMime);
    const isVideo = VIDEO_MIME_TYPES.has(resolvedMime);
    const isAudio = AUDIO_MIME_TYPES.has(resolvedMime);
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
      if (!isImage && !isVideo && !isAudio && !isDoc) {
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
      if (isAudio && file.size > MAX_AUDIO_BYTES) {
        res.status(400).json({ error: 'Tin nhắn thoại tối đa 15 MB.' });
        return;
      }
      if (!isImage && !isVideo && !isAudio && file.size > MAX_DOC_BYTES) {
        res.status(400).json({ error: 'Tài liệu tối đa 25 MB.' });
        return;
      }
    }

    let finalBuffer = file.buffer;
    let ext = rawExt.replace(/[^a-z0-9.]/g, '').slice(0, 10) || '.bin';
    if (isAudio) {
      const transcoded = await transcodeAudioToM4aIfNeeded(finalBuffer, ext, resolvedMime);
      if (transcoded) {
        finalBuffer = transcoded.buffer;
        ext = transcoded.ext;
        resolvedMime = transcoded.mimeType;
      }
    }

    const id = crypto.randomUUID();
    const storageKey = `${id}${ext}`;
    const resolved = path.resolve(UPLOAD_DIR, storageKey);
    if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Đường dẫn tệp không hợp lệ.' });
      return;
    }

    fs.writeFileSync(resolved, finalBuffer);
    const dims = isImage ? parseImageDimensions(finalBuffer, resolvedMime) : null;
    const rawOriginal = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 180);
    const safeOriginalName = rawOriginal || `file${ext}`;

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
        finalBuffer.length,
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
        sizeBytes: finalBuffer.length,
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

  const stat = fs.statSync(filePath);
  const total = stat.size;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', att.mime_type);
  res.setHeader('Accept-Ranges', 'bytes');

  const isInlineMedia =
    IMAGE_MIME_TYPES.has(att.mime_type) ||
    VIDEO_MIME_TYPES.has(att.mime_type) ||
    AUDIO_MIME_TYPES.has(att.mime_type);
  const encodedName = encodeURIComponent(att.original_name);
  res.setHeader(
    'Content-Disposition',
    `${isInlineMedia && req.query.download !== '1' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`
  );

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=') && total > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && end < total) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
  }

  res.setHeader('Content-Length', String(total));
  fs.createReadStream(filePath).pipe(res);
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
    const enableHmr = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server },
        hmr: enableHmr,
        watch: enableHmr ? {} : null,
      },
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
