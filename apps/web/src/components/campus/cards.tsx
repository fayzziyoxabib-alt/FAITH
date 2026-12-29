import { Badge, cx } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { duration, type PostCard, type VideoCard } from '@/lib/campus';
import { date, fileUrl, money, numberCompact } from '@/lib/format';
import { isInApp } from '@/lib/in-app';
import { CalendarDays, Eye, MapPin, PlayCircle, ShieldCheck, Trophy, Users } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';

/** The organization's logo, or its initials on the brand green when it has none yet. */
export function OrgLogo({ name, logoKey, size = 40, className }: { name: string; logoKey: string | null; size?: number; className?: string }) {
  const initials = name.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  return logoKey
    // Decorative: the name is always next to it.
    ? <img src={fileUrl(logoKey)} alt="" width={size} height={size} className={cx('shrink-0 rounded-xl border border-line bg-surface-2 object-cover', className)} style={{ width: size, height: size }} />
    : <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-xl bg-neon font-semibold text-black', className)} style={{ width: size, height: size, fontSize: size / 2.8 }}>{initials}</span>;
}

/** A verified organization's tick, with its meaning for screen readers. */
export async function OrgVerified({ verifiedAt }: { verifiedAt: string | null }) {
  if (!verifiedAt) return null;
  const t = await getTranslations();
  return <ShieldCheck size={15} className="shrink-0 text-neon" aria-label={t('campus.verified')} />;
}

/** A news item, an event or a competition, as a card linking to its public page. */
export async function PostTile({ post, href }: { post: PostCard; href?: string }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const when = post.startsAt ? date(post.startsAt, locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null;
  return (
    <Link href={href ?? `/news/${post.slug}`} className="card hover-depth flex flex-col overflow-hidden" data-testid="post-tile">
      {post.coverKey
        // Decorative cover: the title follows.
        ? <img src={fileUrl(post.coverKey)} alt="" className="aspect-[2/1] w-full object-cover" />
        : <span aria-hidden className="grid aspect-[2/1] place-items-center bg-[radial-gradient(80%_120%_at_20%_0%,color-mix(in_srgb,var(--neon)_14%,transparent),transparent)] text-neon">
            {post.kind === 'COMPETITION' ? <Trophy size={28} /> : post.kind === 'EVENT' ? <CalendarDays size={28} /> : <Users size={28} />}
          </span>}
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge tone={post.kind === 'COMPETITION' ? 'warning' : post.kind === 'EVENT' ? 'accent' : 'neutral'}>{t(`campus.kinds.${post.kind}`)}</Badge>
          {post.status !== 'PUBLISHED' && <Badge>{t(`campus.posts.statuses.${post.status}`)}</Badge>}
          {post.membersOnly && <Badge>{t('campus.membersOnly')}</Badge>}
        </span>
        <h3 className="line-clamp-2 font-sans font-semibold">{post.title}</h3>
        {when && <span className="flex items-center gap-1.5 text-xs text-muted"><CalendarDays size={13} />{when}</span>}
        {post.location && <span className="flex items-center gap-1.5 truncate text-xs text-muted"><MapPin size={13} />{post.location}</span>}
        {post.prize && <span className="flex items-center gap-1.5 truncate text-xs text-muted"><Trophy size={13} />{post.prize}</span>}
        <span className="mt-auto flex items-center gap-2 pt-2 text-xs text-subtle">
          <span className="truncate">{post.org.name}</span>
          {post.acceptEntries && <span className="ms-auto shrink-0">{t('campus.entriesCount', { n: post._count.entries })}</span>}
        </span>
      </div>
    </Link>
  );
}

export async function VideoTile({ video, sub }: { video: VideoCard; sub?: string }) {
  const [t, locale, inApp] = await Promise.all([getTranslations(), getLocale(), isInApp()]);
  return (
    <Link href={`/videos/${video.id}`} className="group block" data-testid="video-tile">
      <span className="relative block aspect-video overflow-hidden rounded-xl border border-line bg-surface-2">
        {video.thumbKey
          // Decorative thumbnail: the title follows.
          ? <img src={fileUrl(video.thumbKey)} alt="" className="h-full w-full object-cover transition-transform group-hover:scale-[1.02]" />
          : <span aria-hidden className="grid h-full place-items-center text-subtle"><PlayCircle size={30} /></span>}
        {video.product && !inApp && <span className="absolute start-1.5 top-1.5 rounded-full bg-neon px-2 py-0.5 text-[0.7rem] font-semibold text-black">{money(video.product.priceFromMinor, video.product.currency, locale)}</span>}
        {video.durationSec ? <span className="absolute end-1.5 bottom-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[0.7rem] text-white">{duration(video.durationSec)}</span> : null}
      </span>
      <span className="mt-2 line-clamp-2 block text-sm font-medium">{video.title}</span>
      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
        {sub && <span className="truncate">{sub} ·</span>}
        <Eye size={12} />{t('campus.views', { n: numberCompact(video.views, locale) })} · {date(video.createdAt, locale)}
      </span>
    </Link>
  );
}
