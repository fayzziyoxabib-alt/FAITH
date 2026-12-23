/**
 * The Windows app, built from the separate FAITH-Desktop repository and published as GitHub releases.
 * Its files keep fixed names, so the "latest/download" links always serve the newest release
 * without changing this file; update `version` and the sizes when a release is cut.
 */
const releases = 'https://github.com/fayzziyoxabib-alt/FAITH-Desktop/releases';

export const DESKTOP = {
  version: '1.6.0',
  releases,
  installer: { url: `${releases}/latest/download/FAITH-Setup-x64.exe`, size: '109 MB' },
  portable: { url: `${releases}/latest/download/FAITH-Portable-x64.exe`, size: '99 MB' },
} as const;

/**
 * FAITH Admin: the same shell, opening at /console, for the founder, staff and campuses. Linked
 * only from a campus's private page. Set `available` once its installer is in the latest release.
 */
export const ADMIN_APP = {
  available: true,
  installer: { url: `${releases}/latest/download/FAITH-Admin-Setup-x64.exe`, size: '109 MB' },
} as const;
