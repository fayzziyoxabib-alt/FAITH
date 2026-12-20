import { drawMotif } from './cover-motifs';
import { motifFor } from './cover-topics';
import { cx } from './primitives';

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** The same seed always gives the same numbers, on the server and in the browser. */
const random = (seed: number) => {
  let s = seed;
  return (max: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 4294967296) * max);
  };
};

/**
 * The cover of anything without artwork of its own: a drawing of what it is, chosen from the
 * `title` and `kind` (a product type, SERVICE, COURSE or BANNER), lit from a spot that depends on
 * `seed`. The same seed always draws the same image, so listings stay distinct with no stock photos.
 */
export function Cover({ seed, title, kind, className, label }: { seed: string; title?: string; kind?: string; className?: string; label?: string }) {
  const h = hash(seed);
  const r = random(h);
  const gx = 40 + r(240);
  const gy = 10 + r(120);
  const id = `c${h.toString(36)}`;
  // A banner is a wide strip: any drawing would be cut, so it is light and dots alone.
  const motif = kind === 'BANNER' ? null : drawMotif(motifFor(title, kind), r, `url(#${id}-p)`);
  return (
    <svg viewBox="0 0 320 200" role="img" aria-label={label ?? ''} aria-hidden={label ? undefined : true} className={cx('block h-full w-full', className)} preserveAspectRatio="xMidYMid slice">
      <defs>
        <radialGradient id={`${id}-g`} gradientUnits="userSpaceOnUse" cx={gx} cy={gy} r="210">
          <stop offset="0" stopColor="#00FF66" stopOpacity="0.34" /><stop offset="0.45" stopColor="#00A844" stopOpacity="0.1" /><stop offset="1" stopColor="#000" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-p`} x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.15" /><stop offset="1" stopColor="#fff" stopOpacity="0.02" /></linearGradient>
        <pattern id={`${id}-d`} width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.7" fill="#fff" opacity="0.13" /></pattern>
      </defs>
      <rect width="320" height="200" fill="#050505" />
      <rect width="320" height="200" fill={`url(#${id}-d)`} />
      <rect width="320" height="200" fill={`url(#${id}-g)`} />
      {motif}
    </svg>
  );
}
