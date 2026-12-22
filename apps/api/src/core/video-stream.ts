import type { Request, Response } from 'express';
import type { StorageService } from './adapters';
import { notFound } from './errors';
import { sendStream } from './send-stream';

/** Largest slice served per request: players ask again as they play, nobody gets the file in one go. */
export const CHUNK = 4 * 1024 * 1024;

/** A single `bytes=a-b`, `bytes=a-` or `bytes=-n` range, clamped to the file; null when unusable. */
export function parseRange(header: string | undefined, size: number): [number, number] | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  let start: number;
  let end: number;
  if (!m[1]) {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start >= size || start > end) return null;
  return [start, Math.min(end, start + CHUNK - 1)];
}

/**
 * Only the browser's own video player may fetch protected video. Browsers label that request
 * `Sec-Fetch-Dest: video`; download managers (IDM and the like), scripts and a pasted address do
 * not, so they are refused even with the viewer's cookies. iPhones and iPads load video through
 * the system media player, which sends no such label but says who it is.
 */
export function isPlayerRequest(headers: Request['headers']) {
  const dest = headers['sec-fetch-dest'];
  const site = headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin') return false;
  if (dest === 'video' || dest === 'audio') return true;
  return dest === undefined && /AppleCoreMedia|iPhone|iPad|iPod/i.test(headers['user-agent'] ?? '');
}

/** Streams an MP4 in slices, never cached, only to the same site. */
export async function pipeVideo(storage: StorageService, key: string, req: Request, res: Response, missing = 'LESSON_NOT_FOUND') {
  const size = await storage.store.size(key);
  if (size === null) throw notFound(missing);
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  const range = parseRange(req.headers.range, size) ?? [0, Math.min(size, CHUNK) - 1];
  const [start, end] = range;
  res.status(206);
  res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  res.setHeader('Content-Length', String(end - start + 1));
  const body = await storage.store.openRange(key, start, end);
  sendStream(body, res);
}
