'use client';

import { Modal, toast, useErrorMessage } from '@/components/ui/client';
import { buttonClass, cx } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { clientApi } from '@/lib/client';
import { ApiError } from '@/lib/errors';
import { sendRealtime, useReconnect, useTopic } from '@/lib/realtime';
import { LiveKitRoom, RoomAudioRenderer } from '@livekit/components-react';
import { LIVE_REACTIONS } from '@faith/config';
import { Hand, Loader2, Lock, LogIn, Maximize2, Radio, SendHorizontal, Trash2, Users, Volume2, VolumeX } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MediaToggles, mediaError, Reactions, RecordingBadge, roomOptions, Stage, StartAudioBanner, type Floating } from './call';
import { RichText } from './space/chat-view';

export type StreamDetail = {
  id: string; title: string; description: string; status: 'SCHEDULED' | 'LIVE' | 'ENDED';
  scheduledAt: string | null; startedAt: string | null; endedAt: string | null;
  host: { id: string; name: string; username: string | null };
  community: { slug: string; name: string; visibility: string; product: { slug: string } | null } | null;
  viewers: number;
  access: { allowed: boolean; host: boolean; moderator: boolean; signedIn: boolean };
  onStage: boolean;
  media: boolean;
};

type ChatLine = { id: string; body: string; createdAt: string; author: { id: string; name: string } };

/** Floating hearts and fire over the picture, from everyone watching. */
export function useFloating() {
  const [items, setItems] = useState<Floating[]>([]);
  const last = useRef(0);
  const add = useCallback((emoji: string) => {
    const now = Date.now();
    // A crowd sends more than anyone can see; a few per second is the whole effect.
    if (now - last.current < 120) return;
    last.current = now;
    const id = now + Math.random();
    setItems((f) => [...f.slice(-24), { id, emoji, name: '', left: 60 + Math.random() * 32 }]);
    setTimeout(() => setItems((f) => f.filter((x) => x.id !== id)), 3200);
  }, []);
  return { items, add };
}

/** The viewer's name drifting over a members-only broadcast, so a recording points back to its source. */
export function Watermark({ label }: { label: string }) {
  const [pos, setPos] = useState({ top: 12, left: 10 });
  useEffect(() => {
    const id = setInterval(() => setPos({ top: 6 + Math.random() * 78, left: 4 + Math.random() * 62 }), 4500);
    return () => clearInterval(id);
  }, []);
  return (
    <span aria-hidden className="pointer-events-none absolute z-20 font-mono text-xs text-white/25 transition-all duration-1000 select-none" style={{ top: `${pos.top}%`, left: `${pos.left}%` }}>
      {label}
    </span>
  );
}

/** Live chat beside a broadcast: saved, moderated by the host and community moderators. */
export function StreamChat({ streamId, me, moderator, open }: { streamId: string; me: { id: string } | null; moderator: boolean; open: boolean }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const load = useCallback(() => {
    clientApi<ChatLine[]>(`/streams/${streamId}/chat`).then(setLines).catch(() => {});
  }, [streamId]);
  useEffect(() => {
    load();
  }, [load]);
  useReconnect(load);

  useTopic(`stream:${streamId}`, (type, data) => {
    if (type === 'chat.new') setLines((l) => (l.some((x) => x.id === (data as ChatLine).id) ? l : [...l.slice(-300), data as ChatLine]));
    if (type === 'chat.delete') setLines((l) => l.filter((x) => x.id !== (data as { id: string }).id));
  });

  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      const line = await clientApi<ChatLine>(`/streams/${streamId}/chat`, { body: { body } });
      setLines((l) => (l.some((x) => x.id === line.id) ? l : [...l, line]));
      setText('');
      stick.current = true;
    } catch (e) {
      toast.error(e instanceof ApiError && e.code === 'SLOW_DOWN' ? t('live.chat.slowDown') : errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const remove = async (id: string) => {
    await clientApi(`/stream-chat/${id}`, { method: 'DELETE' }).catch((e: unknown) => toast.error(errorMessage(e)));
    setLines((l) => l.filter((x) => x.id !== id));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={box}
        onScroll={() => { const el = box.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}
        className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3"
      >
        {lines.map((l) => (
          <p key={l.id} className="group text-sm leading-snug break-words">
            <span className={cx('me-1.5 font-semibold', l.author.id === me?.id ? 'text-neon' : 'text-muted')}>{l.author.name}</span>
            <span className="text-ink/90"><RichText text={l.body} /></span>
            {(moderator || l.author.id === me?.id) && (
              <button onClick={() => void remove(l.id)} aria-label={t('live.chat.delete')} className="ms-1 hidden align-middle text-subtle group-hover:inline hover:text-negative"><Trash2 size={12} /></button>
            )}
          </p>
        ))}
      </div>
      {!open ? null : me ? (
        <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="flex gap-2 border-t border-line p-2.5">
          <input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={t('live.stream.chatPlaceholder')} aria-label={t('live.stream.chatPlaceholder')} className="fx-input min-w-0 flex-1" />
          <button type="submit" disabled={sending || !text.trim()} aria-label={t('live.call.send')} className="grid size-10 shrink-0 place-items-center rounded-xl bg-neon text-black disabled:opacity-30"><SendHorizontal size={16} className="flip-rtl" /></button>
        </form>
      ) : (
        <div className="border-t border-line p-3 text-center text-sm">
          <Link href="/login" className="inline-flex items-center gap-1.5 text-neon"><LogIn size={14} />{t('live.stream.signInToChat')}</Link>
        </div>
      )}
    </div>
  );
}

export function LiveBadge({ viewers }: { viewers?: number }) {
  const t = useTranslations();
  return (
    <span className="flex items-center gap-2">
      <span className="flex items-center gap-1.5 rounded-md whitespace-nowrap bg-[#ff3b3b] px-2 py-0.5 text-xs font-bold tracking-wide text-white uppercase"><span className="size-1.5 rounded-full bg-white" />{t('live.common.live')}</span>
      {viewers !== undefined && <span className="flex items-center gap-1 rounded-md bg-black/60 px-2 py-0.5 text-xs whitespace-nowrap text-white" title={t('live.common.viewers', { count: viewers })}><Users size={12} className="shrink-0" /><span className="sm:hidden">{viewers}</span><span className="max-sm:hidden">{t('live.common.viewers', { count: viewers })}</span></span>}
    </span>
  );
}

/**
 * The watch page player: receives the host's camera and screen (and guests on stage), with
 * reactions, a raised hand, the stage invitation, volume and full screen.
 */
export function BroadcastViewer({ stream, me, watermark, locale }: {
  stream: StreamDetail; me: { id: string; name: string } | null; watermark: string | null; locale: string;
}) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [status, setStatus] = useState(stream.status);
  const [pass, setPass] = useState<{ url: string; token: string; onStage: boolean } | null>(null);
  const [viewers, setViewers] = useState(stream.viewers);
  const [hand, setHand] = useState(false);
  const [invited, setInvited] = useState(false);
  const [volume, setVolume] = useState(1);
  const frame = useRef<HTMLDivElement>(null);
  const floating = useFloating();
  const topic = `stream:${stream.id}`;

  // Read through a ref: the pass must be fetched when the broadcast goes live, not on every render.
  const errorRef = useRef(errorMessage);
  useEffect(() => {
    errorRef.current = errorMessage;
  });
  const fetchPass = useCallback(async () => {
    try {
      setPass(await clientApi<{ url: string; token: string; onStage: boolean }>(`/streams/${stream.id}/viewer-token`, { body: {} }));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'STREAM_NOT_LIVE') return;
      toast.error(errorRef.current(e));
    }
  }, [stream.id]);

  useEffect(() => {
    if (status === 'LIVE' && stream.access.allowed && stream.media) void fetchPass();
    if (status === 'ENDED') setPass(null);
  }, [status, stream.access.allowed, stream.media, fetchPass]);

  useTopic(stream.access.allowed ? topic : null, (type, data) => {
    if (type === 'stream.state') setStatus((data as { status: StreamDetail['status'] }).status);
    if (type === 'viewers') setViewers((data as { count: number }).count);
    if (type === 'reaction') floating.add((data as { emoji: string }).emoji);
  });
  useTopic(me ? `user:${me.id}` : null, (type, data) => {
    if ((data as { streamId?: string })?.streamId !== stream.id) return;
    if (type === 'stage.invite') setInvited(true);
    if (type === 'stage.removed') void fetchPass();
  });

  const react = (emoji: string) => {
    floating.add(emoji);
    sendRealtime({ t: 'react', topic, emoji });
  };
  const toggleHand = () => {
    sendRealtime({ t: 'hand', topic, up: !hand });
    setHand(!hand);
  };
  const acceptStage = async () => {
    setInvited(false);
    setHand(false);
    await fetchPass();
  };
  const leaveStage = async () => {
    if (!me) return;
    await clientApi(`/streams/${stream.id}/stage`, { body: { userId: me.id, on: false } }).catch(() => {});
    await fetchPass();
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.current?.requestFullscreen().catch(() => {});
  };

  if (!stream.access.allowed) {
    return (
      <div className="grid aspect-video place-items-center rounded-3xl border border-line bg-[#0b0b0b] p-6 text-center">
        <div className="max-w-sm">
          <Lock className="mx-auto text-muted" size={30} />
          <p className="mt-3 font-display text-xl font-semibold">{stream.community ? t('live.stream.membersOnly', { name: stream.community.name }) : t('live.stream.signIn')}</p>
          <div className="mt-5 flex justify-center gap-2">
            {!stream.access.signedIn && <Link href={`/login?next=/live/${stream.id}`} className={buttonClass('primary', 'md')}>{t('live.stream.signIn')}</Link>}
            {stream.access.signedIn && stream.community?.product && <Link href={`/marketplace/${stream.community.product.slug}`} className={buttonClass('primary', 'md')}>{t('live.stream.getAccess')}</Link>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div ref={frame} className="relative isolate aspect-video overflow-hidden rounded-3xl border border-line bg-black">
        {status === 'LIVE' && pass ? (
          <LiveKitRoom
            serverUrl={pass.url} token={pass.token} connect audio={pass.onStage} video={pass.onStage}
            options={roomOptions} className="contents" onError={() => mediaError(t('errors.MEDIA_SERVER_ERROR'))}
          >
            <RoomAudioRenderer volume={volume} />
            <StartAudioBanner />
            <RecordingBadge className="absolute start-3 bottom-3 z-20" />
            <div className="absolute inset-0 p-1">
              <Stage hands={{}} hideLocal={!pass.onStage} empty={<div className="grid size-full place-items-center"><Loader2 className="animate-spin text-subtle" /></div>} />
            </div>
            {pass.onStage && (
              <div className="absolute inset-x-0 bottom-2 z-30 flex items-center justify-center gap-2 px-2">
                <MediaToggles />
                <button onClick={() => void leaveStage()} className="rounded-full bg-[#e5484d] px-4 py-2.5 text-sm font-medium text-white">{t('live.stream.leaveStage')}</button>
              </div>
            )}
          </LiveKitRoom>
        ) : (
          <div className="grid size-full place-items-center p-6 text-center">
            {status === 'ENDED' ? (
              <p className="font-display text-xl font-semibold">{t('live.stream.ended')}</p>
            ) : status === 'SCHEDULED' ? (
              <div>
                <Radio className="mx-auto text-muted" size={30} />
                <p className="mt-3 font-display text-xl font-semibold">{t('live.stream.notStarted')}</p>
                {stream.scheduledAt && <p className="mt-1 text-sm text-muted">{t('live.stream.startsAt', { time: new Date(stream.scheduledAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}</p>}
              </div>
            ) : !stream.media ? (
              <p className="text-sm text-muted">{t('live.common.noMediaBody')}</p>
            ) : <Loader2 className="animate-spin text-subtle" />}
          </div>
        )}
        {watermark && status === 'LIVE' && <Watermark label={watermark} />}
        <Reactions items={floating.items} />
        {status === 'LIVE' && <div className="absolute start-3 top-3 z-20"><LiveBadge viewers={viewers} /></div>}
        <div className="absolute end-3 top-3 z-20 flex items-center gap-1.5">
          <button onClick={() => setVolume((v) => (v > 0 ? 0 : 1))} aria-label={t('live.call.speaker')} className="rounded-lg bg-black/60 p-2 text-white">{volume > 0 ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>
          <button onClick={fullscreen} aria-label={t('live.call.fullscreen')} className="rounded-lg bg-black/60 p-2 text-white"><Maximize2 size={16} /></button>
        </div>
      </div>

      {status === 'LIVE' && (
        <div className="lq mt-3 flex flex-col gap-2 rounded-3xl p-2 sm:flex-row sm:items-center">
          <div className="grid flex-1 grid-cols-8 gap-1 sm:flex sm:flex-none">
            {LIVE_REACTIONS.slice(0, 8).map((e) => (
              <button key={e} onClick={() => react(e)} aria-label={e} className="grid h-10 place-items-center rounded-2xl text-xl transition hover:scale-110 hover:bg-white/8 active:scale-90 sm:w-10">{e}</button>
            ))}
          </div>
          {me && !pass?.onStage && (
            <button onClick={toggleHand} className={cx(buttonClass(hand ? 'primary' : 'secondary', 'md'), 'sm:ms-auto')}>
              <Hand size={15} />{hand ? t('live.stream.handRaised') : t('live.stream.raiseHand')}
            </button>
          )}
        </div>
      )}

      <Modal open={invited} onOpenChange={setInvited} title={t('live.stream.stageInvite')} description={stream.title}>
        <div className="flex justify-end gap-2">
          <button onClick={() => setInvited(false)} className={buttonClass('secondary', 'md')}>{t('common.cancel')}</button>
          <button onClick={() => void acceptStage()} className={buttonClass('primary', 'md')}>{t('live.stream.acceptStage')}</button>
        </div>
      </Modal>
    </div>
  );
}
