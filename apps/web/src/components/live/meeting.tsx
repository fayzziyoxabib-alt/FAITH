'use client';

import { toast, useErrorMessage } from '@/components/ui/client';
import { buttonClass, cx } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { clientApi } from '@/lib/client';
import { ApiError } from '@/lib/errors';
import { useTopic } from '@/lib/realtime';
import { DisconnectReason } from 'livekit-client';
import { Check, CircleDot, CircleStop, Copy, Lock, LogOut, PhoneOff, Unlock, UserCheck, UserX, VideoOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CallRoom, CallScreen, type AvChoices, type ModerateAction } from './call';
import { PreJoin } from './prejoin';

export type MeetingInfo = {
  code: string; title: string; scheduledAt: string | null; startedAt: string | null; endedAt: string | null;
  waitingRoom: boolean; allowGuests: boolean; muteOnEntry: boolean; locked: boolean; record: boolean; canRecord: boolean;
  host: { id: string; name: string }; community: { slug: string; name: string } | null;
  role: 'host' | 'cohost' | null; media: boolean;
};

type Joined = { status: 'ready'; url: string; token: string; identity: string; role: string; muteOnEntry: boolean };
type Waiting = { status: 'waiting'; knockId: string; secret: string };
type Knock = { id: string; name: string; createdAt: string };
type Phase =
  | { k: 'prejoin' }
  | { k: 'waiting'; knock: Waiting; choices: AvChoices; name: string }
  | { k: 'call'; joined: Joined; choices: AvChoices }
  | { k: 'out'; why: 'left' | 'removed' | 'ended' | 'denied' | 'elsewhere' };

export function meetingLink(code: string) {
  return `${window.location.origin}/meet/${code}`;
}

export function CopyLink({ code, className }: { code: string; className?: string }) {
  const t = useTranslations();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className ?? buttonClass('secondary', 'sm')}
      onClick={() => {
        void navigator.clipboard?.writeText(meetingLink(code)).then(() => {
          setDone(true);
          toast.success(t('live.common.copied'));
          setTimeout(() => setDone(false), 2000);
        });
      }}
    >
      {done ? <Check size={15} /> : <Copy size={15} />}{t('live.common.copyLink')}
    </button>
  );
}

/** The host's waiting room: who knocks, with admit and deny. Updates live, and every few seconds anyway. */
function Lobby({ code, tick, onCount }: { code: string; tick: number; onCount: (n: number) => void }) {
  const t = useTranslations();
  const [knocks, setKnocks] = useState<Knock[]>([]);
  const load = useCallback(() => {
    clientApi<Knock[]>(`/meetings/${code}/knocks`).then((k) => { setKnocks(k); onCount(k.length); }).catch(() => {});
  }, [code, onCount]);
  useEffect(() => {
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [load, tick]);
  const decide = async (id: string, admit: boolean) => {
    setKnocks((k) => k.filter((x) => x.id !== id));
    await clientApi(`/meetings/${code}/knocks/${id}`, { body: { admit } }).catch(() => {});
    load();
  };
  if (knocks.length === 0) return null;
  return (
    <div className="border-b border-line p-3">
      <p className="mb-2 px-1 text-xs font-medium text-subtle uppercase">{t('live.meet.lobby')}</p>
      <ul className="space-y-1.5">
        {knocks.map((k) => (
          <li key={k.id} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-sm">{k.name}</span>
            <button onClick={() => void decide(k.id, false)} aria-label={t('live.meet.deny')} className="rounded-lg p-1.5 text-negative hover:bg-surface-3"><UserX size={16} /></button>
            <button onClick={() => void decide(k.id, true)} className="flex items-center gap-1 rounded-lg bg-neon px-2.5 py-1.5 text-xs font-semibold text-black"><UserCheck size={14} />{t('live.meet.admit')}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-svh place-items-center bg-black px-4 text-center text-white">{children}</div>;
}

export function NoMedia() {
  const t = useTranslations();
  return (
    <Shell>
      <div className="max-w-md">
        <VideoOff className="mx-auto text-muted" size={36} />
        <h1 className="mt-4 font-display text-2xl font-semibold">{t('live.common.noMedia')}</h1>
        <p className="mt-2 text-muted">{t('live.common.noMediaBody')}</p>
        <Link href="/" className={buttonClass('secondary', 'md', 'mt-6')}>{t('live.common.back')}</Link>
      </div>
    </Shell>
  );
}

/**
 * The meeting page: the step before joining, the waiting room, the call itself, and the screen
 * after it. Guests use it without an account when the host allows them.
 */
export function MeetingApp({ meeting, me }: { meeting: MeetingInfo; me: { id: string; name: string } | null }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [phase, setPhase] = useState<Phase>(meeting.endedAt ? { k: 'out', why: 'ended' } : { k: 'prejoin' });
  const [busy, setBusy] = useState(false);
  const [lobbyCount, setLobbyCount] = useState(0);
  const [lobbyTick, setLobbyTick] = useState(0);
  const [locked, setLocked] = useState(meeting.locked);
  const [recording, setRecording] = useState(meeting.record);
  const host = meeting.role === 'host' || meeting.role === 'cohost';
  const leaving = useRef(false);

  const enter = useCallback((res: Joined | Waiting, choices: AvChoices, name: string) => {
    if (res.status === 'waiting') return setPhase({ k: 'waiting', knock: res, choices, name });
    setPhase({ k: 'call', joined: res, choices: res.muteOnEntry ? { ...choices, audio: false } : choices });
  }, []);

  const join = async (c: AvChoices & { name: string }) => {
    setBusy(true);
    try {
      const res = await clientApi<Joined | Waiting>(`/meetings/${meeting.code}/join`, { body: me ? {} : { name: c.name } });
      enter(res, c, c.name);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'MEETING_ENDED') setPhase({ k: 'out', why: 'ended' });
      else toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // Waiting: ask every two seconds; a signed-in guest also hears the answer live.
  const poll = useCallback(async () => {
    if (phase.k !== 'waiting') return;
    try {
      const res = await clientApi<Joined | { status: 'waiting' | 'denied' }>(`/meetings/${meeting.code}/knocks/${phase.knock.knockId}?secret=${encodeURIComponent(phase.knock.secret)}`);
      if (res.status === 'ready') enter(res, phase.choices, phase.name);
      else if (res.status === 'denied') setPhase({ k: 'out', why: 'denied' });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'MEETING_ENDED') setPhase({ k: 'out', why: 'ended' });
    }
  }, [phase, meeting.code, enter]);
  useEffect(() => {
    if (phase.k !== 'waiting') return;
    const id = setInterval(() => void poll(), 2000);
    return () => clearInterval(id);
  }, [phase.k, poll]);

  useTopic(me ? `user:${me.id}` : null, (type, data: { code?: string; name?: string }) => {
    if (data?.code !== meeting.code) return;
    if (type === 'meeting.decided') void poll();
    if (type === 'meeting.knock' && host) {
      toast.success(t('live.meet.knock', { name: data.name ?? '' }));
      setLobbyCount((n) => n + 1);
      setLobbyTick((n) => n + 1);
    }
    if (type === 'meeting.knock.done' && host) setLobbyTick((n) => n + 1);
  });

  const moderate = async (action: ModerateAction | 'lock' | 'unlock' | 'end' | 'record' | 'stopRecord', identity?: string) => {
    try {
      await clientApi(`/meetings/${meeting.code}/moderate`, { body: { action, identity } });
      if (action === 'lock' || action === 'unlock') setLocked(action === 'lock');
      if (action === 'record' || action === 'stopRecord') setRecording(action === 'record');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const onDisconnected = (reason?: DisconnectReason) => {
    if (leaving.current) return setPhase({ k: 'out', why: 'left' });
    if (reason === DisconnectReason.PARTICIPANT_REMOVED) return setPhase({ k: 'out', why: 'removed' });
    if (reason === DisconnectReason.ROOM_DELETED) return setPhase({ k: 'out', why: 'ended' });
    if (reason === DisconnectReason.DUPLICATE_IDENTITY) return setPhase({ k: 'out', why: 'elsewhere' });
    setPhase({ k: 'out', why: 'left' });
  };

  if (!meeting.media) return <NoMedia />;

  if (phase.k === 'prejoin') {
    const when = meeting.scheduledAt && !meeting.startedAt ? new Date(meeting.scheduledAt) : null;
    return (
      <div className="min-h-svh bg-black text-white">
        <PreJoin
          title={meeting.title}
          subtitle={<>{t('live.meet.hostedBy', { name: meeting.host.name })}{when && <span className="block text-sm">{t('live.meet.starting', { time: when.toLocaleString() })}</span>}</>}
          askName={!me}
          busy={busy}
          joinLabel={meeting.waitingRoom && !host ? t('live.prejoin.ask') : t('live.prejoin.join')}
          onJoin={(c) => void join(c)}
          notice={meeting.record ? (
            <p className="mt-4 flex items-center gap-2 rounded-2xl border border-warning/40 p-3 text-start text-sm"><CircleDot size={16} className="shrink-0 text-[#ff3b3b]" />{t('live.rec.notice')}</p>
          ) : !me && !meeting.allowGuests ? (
            <p className="mt-4 text-sm text-warning">{t('live.meet.signIn')} · <Link href={`/login?next=/meet/${meeting.code}`} className="underline">{t('nav.login')}</Link></p>
          ) : null}
        />
      </div>
    );
  }

  if (phase.k === 'waiting') {
    return (
      <Shell>
        <div className="max-w-md">
          <span className="mx-auto block size-3 animate-ping rounded-full bg-neon" />
          <h1 className="mt-6 font-display text-2xl font-semibold">{t('live.meet.waiting')}</h1>
          <p className="mt-2 text-muted">{t('live.meet.waitingBody')}</p>
          <p className="mt-6 text-sm text-subtle">{meeting.title}</p>
        </div>
      </Shell>
    );
  }

  if (phase.k === 'out') {
    const text = {
      left: t('live.call.left'), removed: t('live.call.removed'), ended: t('live.meet.endedTitle'), denied: t('live.meet.denied'), elsewhere: t('live.call.elsewhere'),
    }[phase.why];
    return (
      <Shell>
        <div className="max-w-md">
          <LogOut className="mx-auto text-muted" size={32} />
          <h1 className="mt-4 font-display text-2xl font-semibold">{text}</h1>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {(phase.why === 'left' || phase.why === 'elsewhere') && <button onClick={() => { leaving.current = false; setPhase({ k: 'prejoin' }); }} className={buttonClass('primary', 'md')}>{t('live.call.rejoin')}</button>}
            <Link href={me ? '/app/meetings' : '/'} className={buttonClass('secondary', 'md')}>{t('live.common.back')}</Link>
          </div>
        </div>
      </Shell>
    );
  }

  const menu = host ? (
    <>
      <button onClick={() => void moderate(locked ? 'unlock' : 'lock')} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-3 text-sm sm:py-2 hover:bg-surface-2">
        {locked ? <Unlock size={15} /> : <Lock size={15} />}{locked ? t('live.meet.unlock') : t('live.meet.lock')}
      </button>
      {meeting.role === 'host' && meeting.canRecord && (
        <button onClick={() => void moderate(recording ? 'stopRecord' : 'record')} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-3 text-sm sm:py-2 hover:bg-surface-2">
          {recording ? <CircleStop size={15} className="text-negative" /> : <CircleDot size={15} />}{recording ? t('live.rec.stop') : t('live.rec.start')}
        </button>
      )}
      {meeting.role === 'host' && (
        <button onClick={() => void moderate('end')} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-3 text-sm sm:py-2 text-negative hover:bg-surface-2">
          <PhoneOff size={15} />{t('live.meet.endAll')}
        </button>
      )}
    </>
  ) : null;

  return (
    <CallRoom url={phase.joined.url} token={phase.joined.token} choices={phase.choices} onLeave={onDisconnected} onConnected={() => { if (meeting.role === 'host' && recording) void moderate('record'); }}>
      <CallScreen
        header={
          <div className="flex items-center gap-3 px-1">
            <p className="min-w-0 flex-1 truncate text-sm font-medium">{meeting.title} <span className="font-mono text-xs text-subtle">· {meeting.code}</span>{locked && <Lock size={13} className="ms-2 inline text-warning" aria-label={t('live.meet.locked')} />}</p>
            <CopyLink code={meeting.code} className={cx('flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-xs text-white hover:bg-white/10')} />
          </div>
        }
        onLeave={() => { leaving.current = true; setPhase({ k: 'out', why: 'left' }); }}
        canModerate={host}
        moderate={(action, identity) => void moderate(action, identity)}
        lobby={host ? <Lobby code={meeting.code} tick={lobbyTick} onCount={setLobbyCount} /> : undefined}
        lobbyCount={host ? lobbyCount : undefined}
        extraMenu={menu}
      />
    </CallRoom>
  );
}
