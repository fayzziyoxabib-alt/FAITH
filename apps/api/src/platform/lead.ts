import { z } from 'zod';
import { AppError } from '../core/errors';
import { env } from '../core/env';
import { logger } from '../core/logger';

/** The mobile numbers the lead inbox accepts: +998, an operator code, seven digits. */
export const UZ_MOBILE = /^\+998(50|90|91|93|94|95|97|98|99|20|77|33|88|70|55|87)\d{7}$/;

export const leadBody = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().max(60).optional(),
  // Spaces, dashes and brackets as people type them; the inbox wants the bare number.
  phone: z.string().trim().max(30).transform((v) => v.replace(/[\s()-]/g, '')).refine((v) => UZ_MOBILE.test(v), 'invalid_phone'),
});

/**
 * Passes a request from the site to the founder's lead inbox. The inbox takes only these three
 * fields; the browser never learns its address. A failure there is the visitor's to retry.
 */
export async function sendLead(body: z.infer<typeof leadBody>, fetchImpl: typeof fetch = fetch) {
  if (!env.LEAD_URL) throw new AppError(503, 'LEAD_NOT_SENT');
  const res = await fetchImpl(env.LEAD_URL, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ phone: body.phone, firstName: body.firstName, ...(body.lastName ? { lastName: body.lastName } : {}) }),
  }).catch((err: Error) => {
    logger.warn({ err: err.message }, 'lead not delivered');
    return null;
  });
  if (!res?.ok) {
    if (res) logger.warn({ status: res.status }, 'lead inbox refused');
    throw new AppError(502, 'LEAD_NOT_SENT');
  }
  return { status: 'ok' };
}
