import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import { db, dbPath } from './db.ts';

export const MAX_UPLOAD_FILES = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB per file
const MAX_MULTIPART_BYTES = 22 * 1024 * 1024;

export function getUploadsDir(): string {
  const configured = process.env.UPLOADS_DIR?.trim();
  const base = configured
    ? path.resolve(configured)
    : process.env.CAMPUSLOOP_DB_PATH
      ? path.resolve(path.dirname(dbPath), 'uploads')
      : path.resolve(process.cwd(), 'data', 'uploads');
  if (!fs.existsSync(base)) {
    fs.mkdirSync(base, { recursive: true });
  }
  return base;
}

export function detectImageMimeType(buf: Buffer): { mime: 'image/png' | 'image/jpeg' | 'image/webp'; ext: string } | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

export interface ParsedMultipartFile {
  fieldName: string;
  originalName: string;
  contentType: string;
  buffer: Buffer;
}

export async function parseMultipartImagesRequest(
  req: express.Request,
  maxTotalBytes = MAX_MULTIPART_BYTES
): Promise<ParsedMultipartFile[]> {
  const contentType = req.headers['content-type'] ?? '';
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!match) {
    throw new Error('Request must use multipart/form-data with a boundary.');
  }
  const boundary = match[1] || match[2];
  const rawBody = await readRawBody(req, maxTotalBytes);
  return extractMultipartFiles(rawBody, boundary);
}

function readRawBody(req: express.Request, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(new Error('Upload payload exceeds maximum permitted size.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

function extractMultipartFiles(body: Buffer, boundary: string): ParsedMultipartFile[] {
  const files: ParsedMultipartFile[] = [];
  const delim = Buffer.from(`--${boundary}`);
  const headerEndMarker = Buffer.from('\r\n\r\n');

  let pos = body.indexOf(delim);
  if (pos === -1) return files;

  while (pos !== -1) {
    const afterDelim = pos + delim.length;
    if (body.subarray(afterDelim, afterDelim + 2).toString('ascii') === '--') {
      break;
    }
    const startPart =
      body.subarray(afterDelim, afterDelim + 2).toString('ascii') === '\r\n'
        ? afterDelim + 2
        : afterDelim;

    const nextPos = body.indexOf(delim, startPart);
    if (nextPos === -1) break;

    const partBuf = body.subarray(startPart, nextPos);
    const headerSplit = partBuf.indexOf(headerEndMarker);
    if (headerSplit !== -1) {
      const headerStr = partBuf.subarray(0, headerSplit).toString('utf8');
      let contentBuf = partBuf.subarray(headerSplit + 4);
      if (contentBuf.length >= 2 && contentBuf[contentBuf.length - 2] === 0x0d && contentBuf[contentBuf.length - 1] === 0x0a) {
        contentBuf = contentBuf.subarray(0, contentBuf.length - 2);
      }
      const dispMatch = headerStr.match(/Content-Disposition:\s*form-data;([^\r\n]+)/i);
      const nameMatch = dispMatch?.[1].match(/\bname="([^"]+)"/i);
      const fileMatch = dispMatch?.[1].match(/\bfilename="([^"]*)"/i);
      const typeMatch = headerStr.match(/Content-Type:\s*([^\r\n;]+)/i);

      if (fileMatch && fileMatch[1]) {
        files.push({
          fieldName: nameMatch?.[1] ?? 'images',
          originalName: path.basename(fileMatch[1]).slice(0, 120) || 'image',
          contentType: (typeMatch?.[1] ?? '').trim().toLowerCase(),
          buffer: Buffer.from(contentBuf),
        });
      }
    }
    pos = nextPos;
  }

  return files;
}

export interface StoredUploadRecord {
  id: number;
  filename: string;
  url: string;
  originalName: string;
  mimeType: string;
  size: number;
}

export function saveValidatedImages(
  uploaderId: number,
  parsedFiles: ParsedMultipartFile[]
): StoredUploadRecord[] {
  if (parsedFiles.length === 0) {
    throw new Error('Select at least one PNG, JPEG, or WebP image file.');
  }
  if (parsedFiles.length > MAX_UPLOAD_FILES) {
    throw new Error(`Maximum ${MAX_UPLOAD_FILES} images allowed per upload.`);
  }

  const uploadsDir = getUploadsDir();
  const writtenPaths: string[] = [];
  const saved: StoredUploadRecord[] = [];

  try {
    for (const file of parsedFiles) {
      if (file.buffer.length === 0 || file.buffer.length > MAX_IMAGE_BYTES) {
        throw new Error(`"${file.originalName}" exceeds the 5 MB image size limit or is empty.`);
      }
      const detected = detectImageMimeType(file.buffer);
      if (!detected) {
        throw new Error(`"${file.originalName}" must be a valid PNG, JPEG, or WebP image.`);
      }
      const filename = `${crypto.randomUUID()}.${detected.ext}`;
      const targetPath = path.resolve(uploadsDir, filename);
      if (!targetPath.startsWith(uploadsDir + path.sep)) {
        throw new Error('Invalid destination path.');
      }
      fs.writeFileSync(targetPath, file.buffer);
      writtenPaths.push(targetPath);

      const ins = db
        .prepare(
          `INSERT INTO uploads (uploader_id, filename, original_name, mime_type, byte_size)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(uploaderId, filename, file.originalName, detected.mime, file.buffer.length);

      saved.push({
        id: Number(ins.lastInsertRowid),
        filename,
        url: `/api/uploads/${filename}`,
        originalName: file.originalName,
        mimeType: detected.mime,
        size: file.buffer.length,
      });
    }
    return saved;
  } catch (err) {
    for (const p of writtenPaths) {
      if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    }
    throw err;
  }
}

export function resolveSafeUploadFile(filename: string): { fullPath: string; mimeType: string } | null {
  if (!/^[a-z0-9-]+\.(png|jpg|jpeg|webp)$/i.test(filename)) {
    return null;
  }
  const uploadsDir = getUploadsDir();
  const resolved = path.resolve(uploadsDir, filename);
  if (!resolved.startsWith(uploadsDir + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }
  const ext = path.extname(filename).toLowerCase();
  const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  return { fullPath: resolved, mimeType };
}

export function attachUploadsToResource(resourceId: number, imageUrls: string[], ownerId: number): void {
  const filenames = imageUrls
    .filter((u) => u.startsWith('/api/uploads/'))
    .map((u) => u.slice('/api/uploads/'.length))
    .filter((f) => /^[a-z0-9-]+\.(png|jpg|jpeg|webp)$/i.test(f));

  db.prepare('UPDATE uploads SET resource_id = NULL WHERE resource_id = ?').run(resourceId);
  if (filenames.length > 0) {
    const updateStmt = db.prepare(
      'UPDATE uploads SET resource_id = ? WHERE filename = ? AND uploader_id = ?'
    );
    for (const fn of filenames) {
      updateStmt.run(resourceId, fn, ownerId);
    }
  }
}

export function deleteUnlinkedUpload(filename: string, userId: number): boolean {
  if (!/^[a-z0-9-]+\.(png|jpg|jpeg|webp)$/i.test(filename)) {
    return false;
  }
  const row = db
    .prepare('SELECT id, uploader_id, resource_id FROM uploads WHERE filename = ?')
    .get(filename) as { id: number; uploader_id: number; resource_id: number | null } | undefined;
  if (!row || row.uploader_id !== userId) {
    return false;
  }
  const uploadsDir = getUploadsDir();
  const resolved = path.resolve(uploadsDir, filename);
  if (resolved.startsWith(uploadsDir + path.sep) && fs.existsSync(resolved)) {
    fs.rmSync(resolved, { force: true });
  }
  db.prepare('DELETE FROM uploads WHERE id = ?').run(row.id);
  return true;
}

export function cleanupOrphanedUploads(olderThanHours = 24): number {
  const rows = db
    .prepare(
      `SELECT id, filename FROM uploads
       WHERE resource_id IS NULL
         AND datetime(created_at) < datetime('now', ?)`
    )
    .all(`-${olderThanHours} hours`) as Array<{ id: number; filename: string }>;

  const uploadsDir = getUploadsDir();
  let removed = 0;
  for (const r of rows) {
    const resolved = path.resolve(uploadsDir, r.filename);
    if (resolved.startsWith(uploadsDir + path.sep) && fs.existsSync(resolved)) {
      fs.rmSync(resolved, { force: true });
    }
    db.prepare('DELETE FROM uploads WHERE id = ?').run(r.id);
    removed++;
  }
  return removed;
}

export function isAcceptedResourceImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 512) return false;
  if (trimmed.startsWith('/api/uploads/')) {
    return /^\/api\/uploads\/[a-z0-9-]+\.(png|jpg|jpeg|webp)$/i.test(trimmed);
  }
  if (trimmed.startsWith('/assets/images/')) {
    return /^\/assets\/images\/[a-z0-9_.-]+\.(png|jpg|jpeg|webp)$/i.test(trimmed);
  }
  // Accept legacy image URLs already stored in older local demo databases.
  if (trimmed.startsWith('/src/assets/images/')) {
    return /^\/src\/assets\/images\/[a-z0-9_.-]+\.(png|jpg|jpeg|webp)$/i.test(trimmed);
  }
  return false;
}
