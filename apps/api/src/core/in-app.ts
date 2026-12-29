import type { IncomingMessage } from 'node:http';

/**
 * The phone apps' web view marks itself with FAITHAppView. Nothing is sold or offered for sale
 * there: Google Play and the App Store take digital purchases only through their own billing.
 */
export const isAppView = (req: IncomingMessage): boolean => /\bFAITHAppView\b/.test(req.headers['user-agent'] ?? '');
