/**
 * The phone apps, built from the separate FAITH-Mobile repository. The Android APK is published as
 * a GitHub release under a fixed name, so the "latest/download" link always serves the newest one;
 * FAITH-Mobile's release script updates `version`, `size` and `available` here.
 * The iOS app needs Apple's developer programme and a Mac to build; until then it is "coming soon".
 */
const releases = 'https://github.com/fayzziyoxabib-alt/FAITH-Mobile/releases';

export const ANDROID = {
  available: true,
  version: '2.4.0',
  releases,
  apk: { url: `${releases}/latest/download/FAITH-Android.apk`, size: '35 MB' },
  /** The app's package, for intent:// links that open it (or fall back to the download). */
  package: 'uz.faith.app',
} as const;

export const IOS = { available: false } as const;
