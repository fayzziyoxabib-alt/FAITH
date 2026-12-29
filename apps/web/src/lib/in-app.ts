import 'server-only';
import { headers } from 'next/headers';
import { cache } from 'react';
import { isAppView } from './app-gate';

/** Whether this page is being drawn for the phone apps' web view (see isAppView). Reading the headers keeps such a page out of any shared cache. */
export const isInApp = cache(async (): Promise<boolean> => isAppView((await headers()).get('user-agent')));
