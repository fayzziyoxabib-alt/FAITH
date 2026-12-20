'use client';

import { ConfirmDialog, Modal, toast, useErrorMessage } from '@/components/ui/client';
import { buttonClass, cx } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { clientApi } from '@/lib/client';
import { useTopic } from '@/lib/realtime';
import { LiveKitRoom, RoomAudioRenderer } from '@livekit/components-react';
import { ArrowLeft, Check, Copy, Eye, EyeOff, Hand, Link2, Loader2, Radio, Square, UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DisconnectReason, MediaToggles, mediaError, ReconnectingBanner, RecordingBadge, Reactions, roomOptions, Stage } from './call';
import { NoMedia } from './meeting';
import { LiveBadge, StreamChat, useFloating, type StreamDetail } from './stream';

function Elapsed({ since }: { since: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  if (!since) return null;
  const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
  const hh = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return <span className="font-mono text-xs text-muted tabular-nums">{hh > 0 ? `${hh}:` : ''}{mm}:{ss}</span>;
}

function CopyField({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const t = useTranslations();
  const [shown, setShown] = useState(!secret);
  const [done, setDone] = useState(false);
  return (
    <label className="block">
      <span className="mb-1.5 block text-[0.8125rem] font-medium text-muted">{label}</span>
      <span className="flex gap-2">
        <input readOnly value={shown ? value : '•'.repeat(24)} className="fx-input min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.target.select()} />
        {secret && <button type="button" onClick={() => setShown((v) => !v)} aria-label={t('live.stream.show')} className={buttonClass('secondary', 'md')}>{shown ? <EyeOff size={15} /> : <Eye size={15} />}</button>}
        <button type="button" aria-label={t('live.common.copyLink')} className={buttonClass('secondary', 'md')} onClick={() => void navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>
          {done ? <Check size={15} /> : <Copy size={15} />}
        </button>
      </span>
    </label>
  );
}

/**
 * The host's studio: preview before going live, then on air with the live chat, reactions,
 * viewers asking to speak and the stage. OBS can feed the broadcast instead of the browser.
 */
export function StudioApp({ stream }: { stream: StreamDetail }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [pass, setPass] = useState<{ url: string; token: string } | null>(null);
  const [status, setStatus] = useState(stream.status);
  const [startedAt, setStartedAt] = useState(stream.startedAt);
  const [viewers, setViewers] = useState(0);
  const [hands, setHands] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<'chat' | 'hands'>('chat');
  const [obs, setObs] = useState<{ url: string; streamKey: string } | null>(null);
  const [obsOpen, setObsOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [elsewhere, setElsewhere] = useState(false);
  const floating = useFloating();

  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const errorRef = useRef(errorMessage);
  useEffect(() => {
    errorRef.current = errorMessage;
  });
  // Fetched once on open (and again only after an unexpected drop), never on a re-render.
  const connect = useCallback(() => {
    clientApi<{ url: string; token: string }>(`/streams/${stream.id}/host-token`, { body: {} }).then(setPass).catch((e: unknown) => toast.error(errorRef.current(e)));
  }, [stream.id]);
  useEffect(() => { if (stream.media && stream.status !== 'ENDED') connect(); }, [connect, stream.media, stream.status]);
  // A dropped media connection comes back with a fresh pass, waiting longer after each failure.
  // The studio opened in another tab, or the broadcast ending, is not something to fight over.
  const retries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(retryTimer.current), []);
  const dropped = (reason?: DisconnectReason) => {
    setPass(null);
    if (statusRef.current === 'ENDED') return;
    if (reason === DisconnectReason.DUPLICATE_IDENTITY) return setElsewhere(true);
    if (reason === DisconnectReason.CLIENT_INITIATED || reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.PARTICIPANT_REMOVED) return;
    clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(connect, Math.min(30_000, 1_500 * 2 ** retries.current));
    retries.current += 1;
  };
  const takeOver = () => {
    setElsewhere(false);
    retries.current = 0;
    connect();
  };

  useTopic(`stream:${stream.id}`, (type, data) => {
    if (type === 'viewers') setViewers((data as { count: number }).count);
    if (type === 'reaction') floating.add((data as { emoji: string }).emoji);
    if (type === 'stream.state') setStatus((data as { status: StreamDetail['status'] }).status);
    if (type === 'hand') {
      const h = data as { id: string; name: string; up: boolean };
      setHands((m) => { const n = { ...m }; if (h.up) n[h.id] = h.name; else delete n[h.id]; return n; });
    }
  });

  const goLive = async () => {
    setBusy(true);
    try {
      await clientApi(`/streams/${stream.id}/start`, { body: {} });
      setStatus('LIVE');
      setStartedAt(new Date().toISOString());
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const end = async () => {
    setBusy(true);
    try {
      await clientApi(`/streams/${stream.id}/end`, { body: {} });
      setStatus('ENDED');
      setPass(null);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      setEnding(false);
    }
  };
  const openObs = async () => {
    setObsOpen(true);
    if (obs) return;
    try {
      setObs(await clientApi<{ url: string; streamKey: string }>(`/streams/${stream.id}/ingest`, { body: {} }));
    } catch (e) {
      toast.error(errorMessage(e));
      setObsOpen(false);
    }
  };
  const invite = async (userId: string) => {
    try {
      await clientApi(`/streams/${stream.id}/stage`, { body: { userId, on: true } });
      setHands((m) => { const n = { ...m }; delete n[userId]; return n; });
      toast.success(t('live.stream.invited'));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  if (!stream.media) return <NoMedia />;
  if (status === 'ENDED') {
    return (
      <div className="grid min-h-svh place-items-center bg-black px-4 text-center text-white">
        <div>
          <p className="font-display text-2xl font-semibold">{t('live.stream.ended')}</p>
          <Link href="/app/creator/live" className={buttonClass('secondary', 'md', 'mt-6')}>{t('live.common.back')}</Link>
        </div>
      </div>
    );
  }

  const handList = Object.entries(hands);
  return (
    <div className="call-screen flex h-dvh flex-col bg-black text-white" data-theme="dark">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/10 px-3 sm:px-4">
        <Link href="/app/creator/live" aria-label={t('live.common.back')} className="rounded-md p-1.5 text-subtle hover:text-ink"><ArrowLeft size={18} className="flip-rtl" /></Link>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{stream.title}</p>
          <p className="flex items-center gap-2 text-xs text-subtle">
            {status === 'LIVE' ? <><LiveBadge viewers={viewers} /><Elapsed since={startedAt} /></> : t('live.stream.preview')}
          </p>
        </div>
        <button onClick={() => void navigator.clipboard?.writeText(`${window.location.origin}/live/${stream.id}`).then(() => toast.success(t('live.common.copied')))} aria-label={t('live.common.copyLink')} className={cx(buttonClass('ghost', 'sm'), 'max-sm:px-2.5!')}>
          <Link2 size={15} /><span className="max-sm:hidden">{t('live.common.copyLink')}</span>
        </button>
        <button onClick={() => void openObs()} className={cx(buttonClass('secondary', 'sm'), 'hidden sm:inline-flex')}>{t('live.stream.obs')}</button>
        {status === 'LIVE' ? (
          <button onClick={() => setEnding(true)} aria-label={t('live.stream.end')} className={buttonClass('danger', 'sm')}><Square size={14} /><span className="max-sm:hidden">{t('live.stream.end')}</span><span className="sm:hidden">{t('live.call.leaveShort')}</span></button>
        ) : (
          <button onClick={() => void goLive()} disabled={busy} className="flex h-9 items-center gap-2 rounded-full bg-[#ff3b3b] px-4 text-sm font-semibold text-white transition hover:bg-[#ff5252] disabled:opacity-40">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Radio size={15} />}{t('live.stream.goLive')}
          </button>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative flex min-h-0 flex-1 flex-col gap-3 p-3">
          {elsewhere ? (
            <div className="grid flex-1 place-items-center text-center">
              <div>
                <p className="text-sm text-muted">{t('live.call.elsewhere')}</p>
                <button onClick={takeOver} className={buttonClass('secondary', 'md', 'mt-4')}>{t('live.call.rejoin')}</button>
              </div>
            </div>
          ) : pass ? (
            <LiveKitRoom
              serverUrl={pass.url} token={pass.token} connect audio video options={roomOptions} className="contents"
              onConnected={() => { retries.current = 0; }} onDisconnected={dropped} onError={() => mediaError(t('errors.MEDIA_SERVER_ERROR'))}
            >
              <RoomAudioRenderer />
              <div className="relative min-h-0 flex-1">
                <ReconnectingBanner />
                <RecordingBadge className="absolute end-3 top-3 z-20" />
                <Stage hands={{}} />
                <Reactions items={floating.items} />
                {status !== 'LIVE' && <span className="absolute start-3 top-3 z-20 rounded-md bg-black/70 px-2 py-1 text-xs text-muted">{t('live.stream.preview')}</span>}
              </div>
              <div className="call-dock lq"><MediaToggles /></div>
            </LiveKitRoom>
          ) : (
            <div className="grid flex-1 place-items-center"><Loader2 className="animate-spin text-subtle" /></div>
          )}
        </div>
        <aside className="flex h-80 shrink-0 flex-col border-t border-white/10 lg:h-auto lg:w-96 lg:border-s lg:border-t-0">
          <div className="flex border-b border-white/10 text-sm">
            <button onClick={() => setTab('chat')} className={cx('flex-1 py-2.5', tab === 'chat' ? 'border-b-2 border-neon text-ink' : 'text-muted')}>{t('live.stream.chat')}</button>
            <button onClick={() => setTab('hands')} className={cx('flex flex-1 items-center justify-center gap-1.5 py-2.5', tab === 'hands' ? 'border-b-2 border-neon text-ink' : 'text-muted')}>
              <Hand size={14} />{t('live.stream.hands')}{handList.length > 0 && <span className="rounded-full bg-neon px-1.5 text-[0.65rem] font-bold text-black">{handList.length}</span>}
            </button>
          </div>
          <div className="min-h-0 flex-1">
            {tab === 'chat' ? <StreamChat streamId={stream.id} me={{ id: stream.host.id }} moderator open /> : (
              <ul className="divide-y divide-white/10">
                {handList.length === 0 && <li className="p-4 text-sm text-subtle">—</li>}
                {handList.map(([id, name]) => (
                  <li key={id} className="flex items-center gap-2 px-4 py-2.5">
                    <span className="min-w-0 flex-1 truncate text-sm">✋ {name}</span>
                    <button onClick={() => void invite(id)} disabled={status !== 'LIVE'} className={buttonClass('primary', 'sm')}><UserPlus size={14} />{t('live.stream.invite')}</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>

      <Modal open={obsOpen} onOpenChange={setObsOpen} title={t('live.stream.obs')} description={t('live.stream.obsBody')}>
        {obs ? (
          <div className="space-y-3">
            <CopyField label={t('live.stream.server')} value={obs.url} />
            <CopyField label={t('live.stream.key')} value={obs.streamKey} secret />
          </div>
        ) : <Loader2 className="mx-auto animate-spin text-subtle" />}
      </Modal>
      <ConfirmDialog open={ending} onOpenChange={setEnding} onConfirm={() => void end()} busy={busy} spec={{ title: t('live.stream.endConfirm'), danger: true, confirmLabel: t('live.stream.end') }} />
    </div>
  );
}
