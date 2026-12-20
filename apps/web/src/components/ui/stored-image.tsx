'use client';

import Image, { type ImageProps } from 'next/image';
import { type ReactNode, useState } from 'react';
import { Cover } from './cover';

/**
 * A stored file shown as an image. With a `seed`, the generated cover lies under it: it is what
 * people see while the file loads, and what stays when the file cannot be loaded (deleted, or lost
 * when storage moved). `fallback` takes its place where a cover makes no sense, such as a logo.
 * Nobody ever sees a broken-image icon.
 */
export function StoredImage({ seed, title, kind, fallback, alt, ...p }: Omit<ImageProps, 'onError'> & { seed?: string; title?: string; kind?: string; fallback?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  if (fallback !== undefined) return failed ? <>{fallback}</> : <Image {...p} alt={alt} onError={() => setFailed(true)} />;
  return (
    <>
      <Cover seed={seed ?? String(p.src)} title={title} kind={kind} label={failed && alt ? alt : undefined} className="absolute inset-0" />
      {!failed && <Image {...p} alt={alt} onError={() => setFailed(true)} />}
    </>
  );
}
