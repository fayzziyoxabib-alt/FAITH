'use client';

import { toast, useErrorMessage } from '@/components/ui/client';
import { Button, cx, LinkButton } from '@/components/ui/primitives';
import { VerifiedBadge } from '@/components/ui/verified-badge';
import { clientApi } from '@/lib/client';
import { fileUrl } from '@/lib/format';
import { ChevronDown, ChevronUp, Loader2, MessageSquare, Pin, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';

type Author = { name: string | null; username: string | null; avatarKey: string | null; badge: string | null; uploader: boolean };
type Comment = { id: string; body: string; createdAt: string; pinned: boolean; parentId: string | null; replies: number; author: Author; mine: boolean; canDelete: boolean };
type Viewer = { signedIn: boolean; canComment: boolean; commentsOn: boolean; isOwner: boolean };
type Page = { items: Comment[]; next: string | null; total?: number; viewer: Viewer };
type Me = { name: string } | null;

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3600], ['minute', 60]];

/** "3 hours ago" in the reader's language. Comments load in the browser, so the clock is the reader's. */
function useAgo() {
  const locale = useLocale();
  const t = useTranslations();
  return useCallback((iso: string) => {
    const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 45) return t('videoComments.justNow');
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    for (const [unit, size] of UNITS) if (s >= size) return rtf.format(-Math.floor(s / size), unit);
    return rtf.format(-1, 'minute');
  }, [locale, t]);
}

function Avatar({ name, avatarKey, size }: { name: string | null; avatarKey: string | null; size: number }) {
  const initials = (name ?? '?').split(/\s+/).map((p) => p[0] ?? '').join('').slice(0, 2).toUpperCase() || '?';
  return avatarKey
    // Decorative: the name is always next to it.
    ? <img src={fileUrl(avatarKey)} alt="" width={size} height={size} className="shrink-0 rounded-full border border-line bg-surface-2 object-cover" style={{ width: size, height: size }} />
    : <span aria-hidden className="grid shrink-0 place-items-center rounded-full bg-surface-2 font-semibold text-muted ring-1 ring-line" style={{ width: size, height: size, fontSize: size / 2.6 }}>{initials}</span>;
}

/** A text box that grows into a form once used; Ctrl+Enter sends. */
function Composer({ me, placeholder, initial = '', compact, autoFocus, onSubmit, onCancel, testId }: {
  me: Me; placeholder: string; initial?: string; compact?: boolean; autoFocus?: boolean;
  onSubmit: (body: string) => Promise<boolean>; onCancel?: () => void; testId: string;
}) {
  const t = useTranslations();
  const id = useId();
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(!!autoFocus || !!initial);
  const box = useRef<HTMLTextAreaElement>(null);

  // A reply box opens ready to type, with the cursor after any "@name".
  useEffect(() => {
    if (!autoFocus || !box.current) return;
    box.current.focus();
    box.current.setSelectionRange(box.current.value.length, box.current.value.length);
  }, [autoFocus]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    const ok = await onSubmit(body);
    setBusy(false);
    if (!ok) return;
    setText('');
    if (compact) onCancel?.();
    else setActive(false);
  }

  return (
    <form onSubmit={submit} className="flex items-start gap-3">
      <Avatar name={me?.name ?? null} avatarKey={null} size={compact ? 28 : 36} />
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="sr-only">{placeholder}</label>
        <textarea
          ref={box} id={id} value={text} maxLength={2000} rows={active ? 3 : 1} placeholder={placeholder} data-testid={testId}
          onChange={(e) => setText(e.target.value)} onFocus={() => setActive(true)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } }}
          className="fx-input min-h-10 w-full resize-y"
        />
        {active && (
          <div className="mt-2 flex items-center justify-end gap-2">
            <span className="me-auto text-xs text-subtle">{text.length > 1800 ? `${text.length} / 2000` : t('videoComments.hint')}</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setText(''); setActive(false); onCancel?.(); }}>{t('videoComments.cancel')}</Button>
            <Button type="submit" size="sm" disabled={busy || !text.trim()} data-testid={`${testId}-send`}>
              {busy && <Loader2 size={14} className="animate-spin" />}{t('videoComments.send')}
            </Button>
          </div>
        )}
      </div>
    </form>
  );
}

type Actions = {
  base: string; me: Me; viewer: Viewer;
  onTotal: (delta: number) => void;
  onRemoved: (c: Comment) => void;
  onPin?: (c: Comment, pinned: boolean) => void;
};

/** One comment; a top-level one also holds its thread of replies. */
function Item({ c, actions, focus, onReply }: { c: Comment; actions: Actions; focus?: boolean; onReply?: (name: string | null) => void }) {
  const t = useTranslations();
  const ago = useAgo();
  const errorMessage = useErrorMessage();
  const ref = useRef<HTMLLIElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const top = !c.parentId;

  // Thread state, for top-level comments.
  const [open, setOpen] = useState(false);
  const [replies, setReplies] = useState<Comment[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [count, setCount] = useState(c.replies);
  const [loading, setLoading] = useState(false);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [lit, setLit] = useState(false);

  const loadReplies = useCallback(async (cursor?: string) => {
    setLoading(true);
    try {
      const page = await clientApi<Page>(`${actions.base}?parent=${c.id}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      setReplies((cur) => (cursor ? [...cur, ...page.items.filter((r) => !cur.some((x) => x.id === r.id))] : page.items));
      setNext(page.next);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [actions.base, c.id, errorMessage]);

  // Arriving from a notification: bring the comment into view and open its thread.
  useEffect(() => {
    if (!focus) return;
    ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setLit(true);
    const id = window.setTimeout(() => setLit(false), 2500);
    if (top && c.replies > 0) {
      setOpen(true);
      void loadReplies();
    }
    return () => window.clearTimeout(id);
  }, [focus, top, c.replies, loadReplies]);

  async function toggle() {
    if (!open && replies.length === 0) await loadReplies();
    setOpen((o) => !o);
  }

  async function reply(body: string) {
    try {
      const r = await clientApi<Comment>(actions.base, { body: { body, parentId: c.id } });
      const fresh = !replies.some((x) => x.id === r.id);
      if (fresh) {
        // Earlier replies first, so the new one goes at the end of what is loaded.
        if (!open && count > 0 && replies.length === 0) await loadReplies();
        else setReplies((cur) => [...cur, r]);
        setCount((n) => n + 1);
        actions.onTotal(1);
      }
      setOpen(true);
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      await clientApi(`${actions.base}/${c.id}`, { method: 'DELETE' });
      actions.onRemoved(c);
      toast.success(t('videoComments.removed'));
    } catch (e) {
      toast.error(errorMessage(e));
      setDeleting(false);
      setConfirming(false);
    }
  }

  const name = c.author.name ?? t('videoComments.deletedUser');
  const replyActions: Actions = {
    ...actions,
    onRemoved: (r) => {
      setReplies((cur) => cur.filter((x) => x.id !== r.id));
      setCount((n) => Math.max(0, n - 1));
      actions.onTotal(-1);
    },
    onPin: undefined,
  };

  return (
    <li
      ref={ref} id={`comment-${c.id}`} data-testid="video-comment"
      className={cx('scroll-mt-24 rounded-2xl transition-colors duration-700', lit && 'bg-surface-2/60 ring-1 ring-neon/50')}
    >
      <div className="flex items-start gap-3">
        <Avatar name={c.author.name} avatarKey={c.author.avatarKey} size={top ? 36 : 28} />
        <div className="min-w-0 flex-1">
          {c.pinned && <p className="mb-1 flex items-center gap-1 text-xs text-subtle"><Pin size={12} className="text-neon" />{t('videoComments.pinned')}</p>}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            <span className={cx('font-semibold', c.author.uploader && 'rounded-full bg-surface-2 px-2 py-0.5')}>{name}</span>
            {c.author.badge && <VerifiedBadge kind={c.author.badge} label={`${t('badges.verified')} · ${t(`badges.kinds.${c.author.badge}`)}`} size={16} />}
            {c.author.uploader && <span className="text-xs font-medium text-neon">{t('videoComments.uploader')}</span>}
            <time dateTime={c.createdAt} className="text-xs text-subtle" suppressHydrationWarning>{ago(c.createdAt)}</time>
          </p>
          <p className="mt-1 text-sm leading-relaxed break-words whitespace-pre-wrap" data-testid="video-comment-body">{c.body}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1 text-xs">
            {actions.viewer.canComment && (
              <button type="button" onClick={() => (top ? setReplyTo('') : onReply?.(c.author.name))} className="rounded-lg px-2 py-1 font-medium text-muted hover:bg-surface-2 hover:text-ink" data-testid="video-comment-reply">
                {t('videoComments.reply')}
              </button>
            )}
            {top && actions.onPin && (
              <button type="button" onClick={() => actions.onPin?.(c, !c.pinned)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-muted hover:bg-surface-2 hover:text-ink">
                <Pin size={12} />{c.pinned ? t('videoComments.unpin') : t('videoComments.pin')}
              </button>
            )}
            {c.canDelete && !confirming && (
              <button type="button" onClick={() => setConfirming(true)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-muted hover:bg-surface-2 hover:text-negative" data-testid="video-comment-delete">
                <Trash2 size={12} />{t('videoComments.delete')}
              </button>
            )}
            {confirming && (
              <span className="flex items-center gap-1" role="group" aria-label={t('videoComments.confirmDelete')}>
                <span className="px-1 text-muted">{t('videoComments.confirmDelete')}</span>
                <button type="button" disabled={deleting} onClick={() => void remove()} className="rounded-lg px-2 py-1 font-medium text-negative hover:bg-surface-2" data-testid="video-comment-delete-yes">
                  {deleting ? <Loader2 size={12} className="animate-spin" /> : t('videoComments.confirmYes')}
                </button>
                <button type="button" onClick={() => setConfirming(false)} className="rounded-lg px-2 py-1 text-muted hover:bg-surface-2">{t('videoComments.confirmNo')}</button>
              </span>
            )}
          </div>

          {top && replyTo !== null && (
            <div className="mt-3">
              <Composer
                key={replyTo} me={actions.me} compact autoFocus initial={replyTo} placeholder={t('videoComments.replyPlaceholder')} testId="video-reply-input"
                onSubmit={reply} onCancel={() => setReplyTo(null)}
              />
            </div>
          )}

          {top && count > 0 && (
            <button
              type="button" onClick={() => void toggle()} aria-expanded={open} data-testid="video-comment-replies"
              className="mt-2 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-neon hover:bg-surface-2"
            >
              {loading && !open ? <Loader2 size={13} className="animate-spin" /> : open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              {open ? t('videoComments.hideReplies') : t('videoComments.replies', { n: count })}
            </button>
          )}
          {top && open && (
            <ul className="mt-3 space-y-4">
              {replies.map((r) => (
                <Item key={r.id} c={r} actions={replyActions} onReply={(n) => setReplyTo(n ? `@${n} ` : '')} />
              ))}
              {next && (
                <li>
                  <button type="button" disabled={loading} onClick={() => void loadReplies(next)} className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-neon hover:bg-surface-2">
                    {loading && <Loader2 size={13} className="animate-spin" />}{t('videoComments.moreReplies')}
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * The comments under a video: newest first with the uploader's pinned pick on top, one level
 * of replies, and a box to write in for a signed-in viewer while the uploader keeps comments on.
 */
/** `upgrade` is off inside the phone apps, which may not point at a purchase. */
export function VideoComments({ videoId, me, loginHref, upgrade = true }: { videoId: string; me: Me; loginHref: string; upgrade?: boolean }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const base = `/videos/${encodeURIComponent(videoId)}/comments`;
  const [items, setItems] = useState<Comment[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [more, setMore] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);

  const load = useCallback(async (cursor?: string) => {
    const page = await clientApi<Page>(`${base}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
    setItems((cur) => (cursor ? [...cur, ...page.items.filter((c) => !cur.some((x) => x.id === c.id))] : page.items));
    setNext(page.next);
    if (page.total !== undefined) setTotal(page.total);
    setViewer(page.viewer);
    return page;
  }, [base]);

  useEffect(() => {
    let live = true;
    load()
      .then((page) => {
        if (!live) return;
        setState('ready');
        const id = /^#comment-([a-z0-9]{10,40})$/.exec(window.location.hash)?.[1];
        if (id && page.items.some((c) => c.id === id)) setFocus(id);
      })
      .catch(() => live && setState('failed'));
    return () => { live = false; };
  }, [load]);

  async function post(body: string) {
    try {
      const c = await clientApi<Comment>(base, { body: { body } });
      // A double click comes back as the same comment.
      if (items.some((x) => x.id === c.id)) return true;
      setTotal((n) => n + 1);
      // Newest first, after the pinned one.
      setItems((cur) => (cur.some((x) => x.id === c.id) ? cur : [...cur.filter((x) => x.pinned), c, ...cur.filter((x) => !x.pinned)]));
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    }
  }

  async function loadMore() {
    if (!next) return;
    setMore(true);
    try {
      await load(next);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setMore(false);
    }
  }

  const actions: Actions | null = viewer && {
    base, me, viewer,
    onTotal: (d) => setTotal((n) => Math.max(0, n + d)),
    onRemoved: (c) => {
      setItems((cur) => cur.filter((x) => x.id !== c.id));
      setTotal((n) => Math.max(0, n - 1 - c.replies));
    },
    onPin: viewer.isOwner
      ? async (c, pinned) => {
        try {
          await clientApi(`${base}/${c.id}/pin`, { body: { pinned } });
          await load();
          toast.success(pinned ? t('videoComments.pinnedDone') : t('videoComments.unpinnedDone'));
        } catch (e) {
          toast.error(errorMessage(e));
        }
      }
      : undefined,
  };

  return (
    <section id="comments" aria-labelledby="comments-title" className="mt-8 scroll-mt-24" data-testid="video-comments">
      <h2 id="comments-title" className="flex items-center gap-2 text-lg font-semibold">
        <MessageSquare size={18} className="text-neon" />{t('videoComments.title')}
        {state === 'ready' && <span className="text-sm font-normal text-muted" data-testid="video-comments-total">{total}</span>}
      </h2>

      <div className="mt-4">
        {viewer?.canComment ? (
          <Composer me={me} placeholder={t('videoComments.placeholder')} onSubmit={post} testId="video-comment-input" />
        ) : viewer && !viewer.commentsOn ? (
          <p className="card p-4 text-sm text-muted">{t('videoComments.off')}</p>
        ) : viewer?.signedIn ? upgrade && (
          <div className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm" data-testid="video-comment-pro">
            <span className="text-muted">{t('videoComments.proOnly')}</span>
            <LinkButton href="/app/billing" size="sm" variant="secondary">{t('videoComments.proCta')}</LinkButton>
          </div>
        ) : viewer && !viewer.signedIn ? (
          <div className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <span className="text-muted">{t('videoComments.signIn')}</span>
            <LinkButton href={loginHref} size="sm" variant="secondary">{t('videoComments.signInCta')}</LinkButton>
          </div>
        ) : null}
      </div>

      {state === 'loading' && <p className="mt-6 flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" />{t('videoComments.loading')}</p>}
      {state === 'failed' && <p className="mt-6 text-sm text-negative">{t('videoComments.failed')}</p>}
      {state === 'ready' && actions && (
        items.length === 0
          ? viewer?.commentsOn && <p className="mt-6 text-sm text-muted">{t('videoComments.empty')}</p>
          : (
            <ul className="mt-6 space-y-6">
              {items.map((c) => <Item key={c.id} c={c} actions={actions} focus={focus === c.id} />)}
            </ul>
          )
      )}
      {next && (
        <Button type="button" variant="secondary" size="sm" className="mt-6" disabled={more} onClick={() => void loadMore()}>
          {more && <Loader2 size={14} className="animate-spin" />}{t('videoComments.more')}
        </Button>
      )}
    </section>
  );
}
