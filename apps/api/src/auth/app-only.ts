/**
 * Features that run only inside the FAITH apps (Windows, Android, iOS), which block screenshots and
 * screen recording: posting and watching video, writing in chats, joining and hosting broadcasts.
 *
 * The apps name themselves with `FAITHApp/<version>` in their user agent or the `faith_app` cookie.
 * A determined person can fake either, so this keeps ordinary browsers out; who may see what is
 * still decided by each route's own checks. The founder may use everything everywhere.
 */
import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FOUNDER_ROLE, SETTING_KEYS } from '@faith/config';
import type { Request } from 'express';
import { env } from '../core/env';
import { forbidden } from '../core/errors';
import { SettingsService } from '../core/platform.services';
import type { AuthedRequest } from './context';

type Scope = 'content' | 'meetings';
const KEY = 'faith:app-only';
/** Refuses browsers while the founder's setting for this scope is on. */
export const AppOnly = (scope: Scope = 'content') => SetMetadata(KEY, scope);

const KINDS = new Set(['desktop', 'android', 'ios']);
export function isAppClient(req: Request) {
  return /\bFAITHApp\/\d/.test(req.headers['user-agent'] ?? '') || KINDS.has((req.cookies as Record<string, string> | undefined)?.faith_app ?? '');
}

/** What the founder chose, else the server's default: on unless APP_GATE=off; meetings off. */
export async function appOnlyState(settings: SettingsService) {
  const [content, meetings] = await Promise.all([
    settings.cached<boolean | null>(SETTING_KEYS.appOnly, null),
    settings.cached<boolean | null>(SETTING_KEYS.appOnlyMeetings, null),
  ]);
  return { content: content ?? env.APP_GATE !== 'off', meetings: meetings ?? false };
}

@Injectable()
export class AppOnlyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly settings: SettingsService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const scope = this.reflector.getAllAndOverride<Scope | undefined>(KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!scope) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (isAppClient(req) || req.auth?.roles.includes(FOUNDER_ROLE)) return true;
    if (!(await appOnlyState(this.settings))[scope]) return true;
    throw forbidden('APP_REQUIRED');
  }
}
