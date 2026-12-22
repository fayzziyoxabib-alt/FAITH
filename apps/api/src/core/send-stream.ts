import { pipeline } from 'node:stream';
import type { Response } from 'express';
import { logger } from './logger';

/**
 * Sends a stored file to the browser. When the browser goes away (a seek in a video, a closed
 * tab) the stream from storage is destroyed with it, so its connection goes back to the pool:
 * left open, fifty such streams used to stop every file on the site until a restart.
 */
export function sendStream(body: NodeJS.ReadableStream, res: Response) {
  pipeline(body, res, (err) => {
    if (err && (err as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') logger.warn({ err: err.message }, 'file stream failed');
  });
}
