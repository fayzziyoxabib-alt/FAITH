import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { env } from './core/env';
import { isAppView } from './core/in-app';

/** JSON has no bigint. Money leaves the API as digit strings. */
(BigInt.prototype as unknown as { toJSON(): string }).toJSON = function toJSON(this: bigint) {
  return this.toString();
};

/**
 * `Server-Timing: app;dur=<ms>` on every response: the time the API itself spent, so a slow page
 * can be told apart from a slow network (browsers show it under DevTools > Network > Timing).
 */
function serverTiming(_req: IncomingMessage, res: ServerResponse, next: () => void) {
  const start = process.hrtime.bigint();
  const writeHead = res.writeHead;
  res.writeHead = function timed(this: ServerResponse, ...args: Parameters<ServerResponse['writeHead']>) {
    if (!this.headersSent) this.setHeader('Server-Timing', `app;dur=${(Number(process.hrtime.bigint() - start) / 1e6).toFixed(1)}`);
    return writeHead.apply(this, args);
  } as ServerResponse['writeHead'];
  next();
}

/**
 * Inside the phone apps' web view (marked FAITHAppView) nothing is bought: Google Play and the
 * App Store take digital purchases only through their own billing. The same purchase stays open
 * on the website.
 */
const PURCHASES = /^\/v1\/(checkout|billing\/upgrade|cart\/items|payments\/[^/]+\/receipt|orgs\/[^/]+\/access\/checkout|ads\/[^/]+\/fund)$/;
function noPurchaseInApp(req: IncomingMessage & { path?: string; method?: string }, res: ServerResponse, next: () => void) {
  if (req.method === 'POST' && isAppView(req) && PURCHASES.test(req.path ?? '')) {
    res.statusCode = 403;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'PURCHASE_NOT_IN_APP' } }));
    return;
  }
  next();
}

/** Shared by the server and the integration tests, so tests run the real middleware stack. */
export function configureApp(app: INestApplication) {
  const express = app as NestExpressApplication;
  express.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(serverTiming);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cookieParser());
  app.use(noPurchaseInApp);
  app.enableCors({ origin: env.WEB_ORIGIN, credentials: true });
  app.setGlobalPrefix('v1');
  app.enableShutdownHooks();
}

export function setupOpenApi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('FAITH API')
    .setDescription('REST API for the FAITH platform. Money is expressed in minor units as digit strings.')
    .setVersion('0.1.0')
    .addCookieAuth('faith_session')
    .addApiKey({ type: 'apiKey', name: 'x-api-key', in: 'header' }, 'api-key')
    .build();
  // The full map of routes, admin ones included, is for development only.
  if (process.env.NODE_ENV !== 'production') SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, config), { jsonDocumentUrl: 'docs/openapi.json' });
}
