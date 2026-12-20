'use client';

import { toast } from '@/components/ui/client';
import { cx } from '@/components/ui/primitives';
import {
  isTrackReference, LiveKitRoom, RoomAudioRenderer, useChat, useConnectionQualityIndicator, useConnectionState, useDataChannel,
  useIsMuted, useIsRecording, useIsSpeaking, useLocalParticipant, useMediaDeviceSelect, useParticipants, useRoomContext, useStartAudio, useTracks,
  VideoTrack, type TrackReferenceOrPlaceholder,
} from '@livekit/components-react';
import { LIVE_REACTIONS } from '@faith/config';
import {
  ConnectionQuality, ConnectionState, DisconnectReason, MediaDeviceFailure, RoomEvent, ScreenSharePresets, Track, VideoPresets, type Participant, type RoomOptions,
} from 'livekit-client';
import {
  Check, ChevronUp, Hand, Maximize2, MessageSquare, Mic, MicOff, Monitor, MonitorOff, MoreHorizontal, PhoneOff, Pin, PinOff, Send, Smile,
  UserMinus, UserPlus, Users, Video, VideoOff, Volume2, X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Dialog, Popover } from 'radix-ui';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export type AvChoices = { audio: boolean; video: boolean; audioDeviceId?: string; videoDeviceId?: string };
export type ModerateAction = 'mute' | 'remove' | 'cohost';

/**
 * How calls are sent: each camera in three sizes (simulcast) so every viewer gets what their
 * connection carries, nothing sent that nobody watches (dynacast), screens in sharp 1080p, and the
 * browser's echo cancellation and noise suppression on the microphone.
 */
export const roomOptions: RoomOptions = {
  adaptiveStream: true,
  dynacast: true,
  videoCaptureDefaults: { resolution: VideoPresets.h720.resolution },
  publishDefaults: {
    simulcast: true,
    videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
    screenShareEncoding: ScreenSharePresets.h1080fps15.encoding,
    dtx: true,
    red: true,
  },
  audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
};

let lastMediaError = 0;
/** The media server's errors repeat while the client retries; say it once every ten seconds. */
export function mediaError(message: string) {
  const now = Date.now();
  if (now - lastMediaError < 10_000) return;
  lastMediaError = now;
  toast.error(message);
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A participant's role, set by the server in the token; participants cannot change it. */
export function roleOf(p: Participant): string | null {
  try {
    return (JSON.parse(p.metadata || '{}') as { role?: string }).role ?? null;
  } catch {
    return null;
  }
}

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => [...w][0]).join('').slice(0, 2).toUpperCase() || '?';

export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const box = size === 'lg' ? 'size-24 text-3xl' : size === 'sm' ? 'size-7 text-[0.65rem]' : 'size-14 text-lg';
  return (
    <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--neon)_14%,var(--surface-3))] font-semibold text-ink', box)}>
      {initials(name)}
    </span>
  );
}

export type DeviceProblem = 'blocked' | 'busy' | 'missing' | 'other';

/** Why a camera or microphone did not start: blocked by the browser or app, busy elsewhere, or not there. */
export function deviceProblem(err: unknown): DeviceProblem {
  if ((err as { name?: string } | null)?.name === 'OverconstrainedError') return 'missing';
  const failure = typeof err === 'string' ? err : MediaDeviceFailure.getFailure(err);
  if (failure === MediaDeviceFailure.PermissionDenied) return 'blocked';
  if (failure === MediaDeviceFailure.DeviceInUse) return 'busy';
  if (failure === MediaDeviceFailure.NotFound) return 'missing';
  return 'other';
}

/** The sentence for each problem, each one saying what to do about it. */
export const DEVICE_MESSAGE = {
  blocked: 'live.call.deviceBlocked', busy: 'live.call.deviceBusy', missing: 'live.call.deviceMissing', other: 'live.call.deviceError',
} as const satisfies Record<DeviceProblem, string>;

/** The room itself: connects, plays everyone's audio, and hands the room to its children. */
export function CallRoom({ url, token, choices, onLeave, onConnected, children }: {
  url: string; token: string; choices: AvChoices; onLeave: (reason?: DisconnectReason) => void; onConnected?: () => void; children: ReactNode;
}) {
  const t = useTranslations();
  return (
    <LiveKitRoom
      serverUrl={url}
      token={token}
      connect
      audio={choices.audio ? { deviceId: choices.audioDeviceId } : false}
      video={choices.video ? { deviceId: choices.videoDeviceId, resolution: VideoPresets.h720.resolution } : false}
      options={roomOptions}
      onConnected={onConnected}
      onDisconnected={onLeave}
      onError={() => mediaError(t('errors.MEDIA_SERVER_ERROR'))}
      onMediaDeviceFailure={(failure) => toast.error(t(DEVICE_MESSAGE[deviceProblem(failure)]))}
      className="contents"
    >
      <RoomAudioRenderer />
      <StartAudioBanner />
      {children}
    </LiveKitRoom>
  );
}

/** Browsers keep sound off until the page is touched; this button asks for that touch. */
export function StartAudioBanner() {
  const t = useTranslations();
  const { mergedProps } = useStartAudio({ props: {} });
  return (
    <button {...mergedProps} className="fixed inset-x-0 top-4 z-50 mx-auto flex w-fit items-center gap-2 rounded-full bg-neon px-4 py-2 text-sm font-medium text-black shadow-3">
      <Volume2 size={16} />{t('live.call.startAudio')}
    </button>
  );
}

/** Everyone in the room sees it for as long as the room is being recorded. */
export function RecordingBadge({ className }: { className?: string }) {
  const t = useTranslations();
  if (!useIsRecording()) return null;
  return <span role="status" className={cx('flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white', className)} data-testid="recording-on"><span className="live-dot" />{t('live.rec.on')}</span>;
}

export function ReconnectingBanner() {
  const t = useTranslations();
  const state = useConnectionState();
  if (state !== ConnectionState.Reconnecting && state !== ConnectionState.SignalReconnecting) return null;
  return <div role="status" className="absolute inset-x-0 top-3 z-40 mx-auto w-fit rounded-full border border-line-strong bg-surface/90 px-4 py-1.5 text-sm text-warning backdrop-blur">{t('live.common.reconnecting')}</div>;
}

// --- Data messages: reactions and raised hands -------------------------------

type Signal = { k: 'r'; e: string } | { k: 'h'; up: boolean };
export type Floating = { id: number; emoji: string; name: string; left: number };

/** Reactions float up over the call; raised hands stay until lowered. Late joiners learn of hands. */
export function useSignals() {
  const room = useRoomContext();
  const [hands, setHands] = useState<Record<string, boolean>>({});
  const [floating, setFloating] = useState<Floating[]>([]);
  const myHand = useRef(false);

  const float = useCallback((emoji: string, name: string) => {
    const id = Date.now() + Math.random();
    setFloating((f) => [...f.slice(-20), { id, emoji, name, left: 8 + Math.random() * 30 }]);
    setTimeout(() => setFloating((f) => f.filter((x) => x.id !== id)), 3200);
  }, []);

  const { send } = useDataChannel('faith', (msg) => {
    let s: Signal;
    try {
      s = JSON.parse(decoder.decode(msg.payload)) as Signal;
    } catch {
      return;
    }
    const who = msg.from;
    if (!who) return;
    if (s.k === 'r' && LIVE_REACTIONS.includes(s.e as never)) float(s.e, who.name || who.identity);
    if (s.k === 'h') setHands((h) => ({ ...h, [who.identity]: s.up }));
  });

  const publish = useCallback((s: Signal, to?: string[]) => send(encoder.encode(JSON.stringify(s)), { reliable: true, topic: 'faith', destinationIdentities: to }).catch(() => {}), [send]);

  useEffect(() => {
    const joined = (p: Participant) => { if (myHand.current) void publish({ k: 'h', up: true }, [p.identity]); };
    const left = (p: Participant) => setHands((h) => { const n = { ...h }; delete n[p.identity]; return n; });
    room.on(RoomEvent.ParticipantConnected, joined).on(RoomEvent.ParticipantDisconnected, left);
    return () => { room.off(RoomEvent.ParticipantConnected, joined).off(RoomEvent.ParticipantDisconnected, left); };
  }, [room, publish]);

  return {
    hands,
    floating,
    react: (emoji: string) => {
      float(emoji, room.localParticipant.name || '');
      void publish({ k: 'r', e: emoji });
    },
    setHand: (up: boolean) => {
      myHand.current = up;
      setHands((h) => ({ ...h, [room.localParticipant.identity]: up }));
      void publish({ k: 'h', up });
    },
  };
}

export function Reactions({ items }: { items: Floating[] }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      {items.map((r) => (
        <span key={r.id} className="float-up absolute bottom-20 flex flex-col items-center" style={{ insetInlineStart: `${r.left}%` }}>
          <span className="text-4xl drop-shadow-lg">{r.emoji}</span>
          {r.name && <span className="mt-0.5 max-w-28 truncate rounded-full bg-black/60 px-2 text-[0.65rem] text-white">{r.name}</span>}
        </span>
      ))}
    </div>
  );
}

// --- Tiles and stage ----------------------------------------------------------

function QualityBars({ quality }: { quality: ConnectionQuality }) {
  const level = quality === ConnectionQuality.Excellent ? 3 : quality === ConnectionQuality.Good ? 2 : quality === ConnectionQuality.Poor ? 1 : 0;
  if (level === 3 || quality === ConnectionQuality.Unknown) return null;
  return (
    <span aria-hidden className="flex items-end gap-0.5 rounded-md bg-black/55 px-1.5 py-1">
      {[1, 2, 3].map((i) => <span key={i} className={cx('w-1 rounded-sm', i <= level ? (level === 1 ? 'bg-negative' : 'bg-warning') : 'bg-white/25')} style={{ height: 3 + i * 3 }} />)}
    </span>
  );
}

function Tile({ trackRef, hand, pinned, onPin, compact }: {
  trackRef: TrackReferenceOrPlaceholder; hand?: boolean; pinned?: boolean; onPin?: () => void; compact?: boolean;
}) {
  const t = useTranslations();
  const p = trackRef.participant;
  const speaking = useIsSpeaking(p);
  const { quality } = useConnectionQualityIndicator({ participant: p });
  const micMuted = useIsMuted({ participant: p, source: Track.Source.Microphone, publication: p.getTrackPublication(Track.Source.Microphone) });
  const screen = trackRef.source === Track.Source.ScreenShare;
  const showVideo = isTrackReference(trackRef) && !trackRef.publication.isMuted;
  const role = roleOf(p);
  const name = p.name || p.identity;
  return (
    <div className={cx(
      'group relative isolate grid size-full min-h-0 place-items-center overflow-hidden rounded-2xl border bg-[#0b0b0b] transition-shadow duration-200',
      speaking && !screen ? 'border-neon shadow-[0_0_0_2px_var(--neon),0_0_28px_-6px_var(--neon)]' : 'border-white/8',
    )}>
      {showVideo ? (
        <VideoTrack trackRef={trackRef} className={cx('absolute inset-0 size-full', screen ? 'object-contain' : 'object-cover')} style={p.isLocal && !screen ? { transform: 'scaleX(-1)' } : undefined} />
      ) : (
        <Avatar name={name} size={compact ? 'md' : 'lg'} />
      )}
      <div className="absolute inset-x-2 bottom-2 flex items-center gap-1.5">
        <span className="flex min-w-0 items-center gap-1.5 rounded-lg bg-black/60 px-2 py-1 text-xs text-white backdrop-blur">
          {micMuted && !screen && <MicOff size={12} className="shrink-0 text-negative" aria-label={t('live.call.muted')} />}
          {screen && <Monitor size={12} className="shrink-0" />}
          <span className="truncate">{screen ? t('live.call.presenting', { name }) : p.isLocal ? `${name} (${t('live.common.you')})` : name}</span>
          {role === 'host' && <span className="rounded bg-neon px-1 text-[0.6rem] font-semibold text-black uppercase">{t('live.common.host')}</span>}
        </span>
      </div>
      <div className="absolute end-2 top-2 flex items-center gap-1">
        <QualityBars quality={quality} />
        {onPin && (
          <button onClick={onPin} aria-label={pinned ? t('live.call.unpin') : t('live.call.pin')} className="rounded-md bg-black/55 p-1 text-white opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100">
            {pinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
        )}
      </div>
      {hand && <span className="absolute start-2 top-2 animate-bounce rounded-lg bg-warning px-1.5 py-0.5 text-sm" aria-label={t('live.call.hand')}>✋</span>}
    </div>
  );
}

const trackKey = (r: TrackReferenceOrPlaceholder) => `${r.participant.identity}:${r.source}`;

/** The inner size of an element, kept current as the window, panels or controls change it. */
function useBoxSize(el: HTMLElement | null) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    if (!el) return;
    const read = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return size;
}

/**
 * The widest 16:9 tile that lets n tiles fit a w×h box without scrolling, trying every number of
 * tiles to a row, the way video call grids fill the screen.
 */
function fitTiles(n: number, w: number, h: number, gap: number) {
  let best = 0;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    best = Math.max(best, Math.floor(Math.min((w - gap * (cols - 1)) / cols, ((h - gap * (rows - 1)) / rows) * (16 / 9))));
  }
  return best;
}

/**
 * The picture: a screen being shared (or a pinned person) takes the stage with everyone else in
 * a strip beside it; otherwise everyone shares an even grid, and in a two-person call the other
 * person fills the frame with you in a corner.
 */
export function Stage({ hands, hideLocal, empty }: { hands: Record<string, boolean>; hideLocal?: boolean; empty?: ReactNode }) {
  const t = useTranslations();
  const all = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }, { source: Track.Source.ScreenShare, withPlaceholder: false }]);
  // A broadcast viewer is in the room only to watch: no tile of their own.
  const refs = useMemo(() => (hideLocal ? all.filter((r) => !r.participant.isLocal) : all), [all, hideLocal]);
  const [pin, setPin] = useState<string | null>(null);
  const [gridBox, setGridBox] = useState<HTMLDivElement | null>(null);
  const box = useBoxSize(gridBox);
  const screens = refs.filter((r) => r.source === Track.Source.ScreenShare && isTrackReference(r));
  const cams = useMemo(() => [...refs.filter((r) => r.source === Track.Source.Camera)].sort((a, b) => {
    const s = (p: Participant) => (p.isSpeaking ? 2 : 0) + (p.lastSpokeAt ? p.lastSpokeAt.getTime() / 1e13 : 0);
    return s(b.participant) - s(a.participant);
  }), [refs]);
  const focus = refs.find((r) => trackKey(r) === pin) ?? screens[0] ?? null;
  const togglePin = (r: TrackReferenceOrPlaceholder) => setPin((p) => (p === trackKey(r) ? null : trackKey(r)));
  if (refs.length === 0 && empty) return <>{empty}</>;

  if (focus) {
    const rest = [...screens, ...cams].filter((r) => trackKey(r) !== trackKey(focus));
    return (
      <div className="flex size-full min-h-0 flex-col gap-2 lg:flex-row">
        <div className="min-h-0 flex-1"><Tile trackRef={focus} hand={hands[focus.participant.identity]} pinned={pin === trackKey(focus)} onPin={() => togglePin(focus)} /></div>
        {rest.length > 0 && (
          <div className="flex h-28 shrink-0 gap-2 overflow-x-auto lg:h-auto lg:w-60 lg:flex-col lg:overflow-y-auto">
            {rest.map((r) => <div key={trackKey(r)} className="aspect-video h-full shrink-0 lg:h-auto lg:w-full"><Tile compact trackRef={r} hand={hands[r.participant.identity]} onPin={() => togglePin(r)} /></div>)}
          </div>
        )}
      </div>
    );
  }

  if (cams.length === 2) {
    const other = cams.find((r) => !r.participant.isLocal) ?? cams[0]!;
    const me = cams.find((r) => r !== other)!;
    return (
      <div className="relative size-full min-h-0">
        <Tile trackRef={other} hand={hands[other.participant.identity]} onPin={() => togglePin(other)} />
        <div className="absolute end-3 bottom-3 z-10 aspect-video w-32 shadow-3 sm:w-56"><Tile compact trackRef={me} hand={hands[me.participant.identity]} /></div>
      </div>
    );
  }

  // Alone in the call (or one person on a broadcast): that picture fills the whole stage. Its
  // video is laid over the tile, so the tile must take its size from the stage, not its content.
  if (cams.length === 1) {
    const only = cams[0]!;
    return <div className="size-full min-h-0"><Tile trackRef={only} hand={hands[only.participant.identity]} /></div>;
  }

  const max = 16;
  const shown = cams.slice(0, cams.length > max ? max - 1 : max);
  const hidden = cams.length - shown.length;
  const n = shown.length + (hidden > 0 ? 1 : 0);
  const gap = 8;
  const width = fitTiles(n, box.w, box.h, gap);
  // Until the stage is measured, tiles take a modest size rather than none.
  const tile = { width: width > 0 ? width : 'min(100%, 22rem)' };
  return (
    <div ref={setGridBox} className="flex size-full min-h-0 flex-wrap content-center items-center justify-center overflow-hidden" style={{ gap }}>
      {shown.map((r) => <div key={trackKey(r)} className="aspect-video shrink-0" style={tile}><Tile trackRef={r} hand={hands[r.participant.identity]} onPin={() => togglePin(r)} compact={width > 0 && width < 360} /></div>)}
      {hidden > 0 && <div className="grid aspect-video shrink-0 place-items-center rounded-2xl border border-white/8 bg-[#0b0b0b] text-sm text-muted" style={tile}>{t('live.call.more', { count: hidden })}</div>}
    </div>
  );
}

// --- Controls -----------------------------------------------------------------

/**
 * One control of the call: a round liquid-glass button. On a phone it carries its name underneath,
 * so nobody has to guess what an icon does; from the small breakpoint up the name is a tooltip.
 */
function RoundButton({ active = true, on, danger, label, short, onClick, children, badge, className }: {
  active?: boolean; on?: boolean; danger?: boolean; label: string; short?: string; onClick?: () => void; children: ReactNode; badge?: number; className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={onClick ? (on ?? active) : undefined}
      title={label}
      className={cx('call-btn', danger ? 'is-danger' : on ? 'is-on' : !active && 'is-off', className)}
    >
      <span className="call-btn-face">
        {children}
        {!!badge && <span className="absolute -end-0.5 -top-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-neon px-1 text-[0.6rem] font-bold text-black">{badge}</span>}
      </span>
      {short && <span className="call-btn-name">{short}</span>}
    </button>
  );
}

function DeviceList({ kind, label }: { kind: MediaDeviceKind; label: string }) {
  const { devices, activeDeviceId, setActiveMediaDevice } = useMediaDeviceSelect({ kind, requestPermissions: false });
  if (devices.length === 0) return null;
  return (
    <>
      <p className="px-2.5 py-1.5 text-xs text-subtle">{label}</p>
      {devices.map((d) => (
        <button key={d.deviceId} onClick={() => void setActiveMediaDevice(d.deviceId)} className={cx('flex w-full items-center gap-2 rounded-xl px-2.5 py-2.5 text-start text-sm hover:bg-white/8', d.deviceId === activeDeviceId && 'text-neon')}>
          <span className="min-w-0 flex-1 truncate">{d.label || d.deviceId.slice(0, 8)}</span>
          {d.deviceId === activeDeviceId && <Check size={15} className="shrink-0" />}
        </button>
      ))}
    </>
  );
}

/** Choosing the microphone or camera beside its button. On a phone the same list is in the "More" sheet. */
function DevicePicker({ kind, label }: { kind: MediaDeviceKind; label: string }) {
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={label} className="absolute -end-1 -top-1 z-10 hidden size-5 place-items-center rounded-full border border-white/15 bg-surface-3 text-white hover:bg-surface-2 sm:grid">
        <ChevronUp size={12} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" sideOffset={12} collisionPadding={12} className="lq-panel z-60 w-72 rounded-2xl p-1.5">
          <DeviceList kind={kind} label={label} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const canShareScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && !/Android|iPhone|iPad/i.test(navigator.userAgent);

export type Panel = 'chat' | 'people' | 'lobby' | null;

/** Microphone, camera and screen, with device choice: the part every call and studio shares. */
export function MediaToggles({ screen = true }: { screen?: boolean }) {
  const t = useTranslations();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } = useLocalParticipant();
  const failed = useCallback((err: unknown) => toast.error(t(DEVICE_MESSAGE[deviceProblem(err)])), [t]);
  const toggleMic = useCallback(() => {
    localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled).catch(failed);
  }, [localParticipant, isMicrophoneEnabled, failed]);
  const toggleCam = useCallback(() => {
    localParticipant.setCameraEnabled(!isCameraEnabled).catch(failed);
  }, [localParticipant, isCameraEnabled, failed]);

  // Ctrl+D and Ctrl+E, as in Google Meet.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'd') { e.preventDefault(); toggleMic(); }
      if (k === 'e') { e.preventDefault(); toggleCam(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleMic, toggleCam]);

  const share = () => {
    localParticipant.setScreenShareEnabled(!isScreenShareEnabled, { audio: true, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'include' })
      .catch(() => {});
  };
  return (
    <>
      <div className="relative">
        <RoundButton active={isMicrophoneEnabled} label={isMicrophoneEnabled ? t('live.call.micOff') : t('live.call.micOn')} short={t('live.call.mic')} onClick={toggleMic}>
          {isMicrophoneEnabled ? <Mic size={20} /> : <MicOff size={20} />}
        </RoundButton>
        <DevicePicker kind="audioinput" label={t('live.call.mic')} />
      </div>
      <div className="relative">
        <RoundButton active={isCameraEnabled} label={isCameraEnabled ? t('live.call.camOff') : t('live.call.camOn')} short={t('live.call.camera')} onClick={toggleCam}>
          {isCameraEnabled ? <Video size={20} /> : <VideoOff size={20} />}
        </RoundButton>
        <DevicePicker kind="videoinput" label={t('live.call.camera')} />
      </div>
      {screen && canShareScreen() && (
        <RoundButton on={isScreenShareEnabled} label={isScreenShareEnabled ? t('live.call.stopShare') : t('live.call.share')} onClick={share} className="max-sm:hidden">
          {isScreenShareEnabled ? <MonitorOff size={20} /> : <Monitor size={20} />}
        </RoundButton>
      )}
    </>
  );
}

/** A line of the "More" sheet: icon, name, and a count when something waits there. */
function SheetRow({ icon, label, onClick, badge }: { icon: ReactNode; label: string; onClick: () => void; badge?: number }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-3 text-start text-sm hover:bg-white/8">
      {icon}<span className="flex-1">{label}</span>
      {!!badge && <span className="rounded-full bg-neon px-1.5 text-[0.65rem] font-bold text-black">{badge}</span>}
    </button>
  );
}

/**
 * The call's controls, floating in one glass dock. A wide screen shows every control; a phone shows
 * the six that matter (microphone, camera, hand, chat, more, leave), always whole and never
 * scrolled, and keeps the rest (reactions, people, devices, host tools) in a sheet behind "More".
 */
export function ControlBar({ panel, setPanel, hand, setHand, react, onLeave, lobbyCount, extra, chat = true }: {
  panel: Panel; setPanel: (p: Panel) => void; hand: boolean; setHand: (up: boolean) => void; react: (emoji: string) => void;
  onLeave: () => void; lobbyCount?: number; extra?: ReactNode; chat?: boolean;
}) {
  const t = useTranslations();
  const [sheet, setSheet] = useState(false);
  const canFullscreen = typeof document !== 'undefined' && !!document.documentElement.requestFullscreen;
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  };
  const people = () => setPanel(panel === 'people' ? null : 'people');
  const from = (fn: () => void) => () => { setSheet(false); fn(); };

  return (
    <div className="call-dock lq" role="toolbar" aria-label={t('live.call.devices')}>
      <MediaToggles />
      <Popover.Root>
        <Popover.Trigger asChild>
          <span className="hidden sm:block"><RoundButton label={t('live.call.react')}><Smile size={20} /></RoundButton></span>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content side="top" sideOffset={14} collisionPadding={12} className="lq-panel z-60 grid grid-cols-6 gap-1 rounded-2xl p-2">
            {LIVE_REACTIONS.map((e) => <button key={e} onClick={() => react(e)} aria-label={e} className="grid size-10 place-items-center rounded-xl text-2xl transition hover:scale-110 hover:bg-white/8">{e}</button>)}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <RoundButton on={hand} label={hand ? t('live.call.lowerHand') : t('live.call.hand')} short={t('live.call.handShort')} onClick={() => setHand(!hand)} className={hand ? 'is-hand' : undefined}>
        <Hand size={20} />
      </RoundButton>
      {chat && (
        <RoundButton on={panel === 'chat'} label={t('live.call.chat')} short={t('live.call.chatShort')} onClick={() => setPanel(panel === 'chat' ? null : 'chat')}>
          <MessageSquare size={20} />
        </RoundButton>
      )}
      <RoundButton on={panel === 'people' || panel === 'lobby'} label={t('live.call.people')} onClick={people} badge={lobbyCount} className="max-sm:hidden">
        <Users size={20} />
      </RoundButton>
      <Popover.Root>
        <Popover.Trigger asChild>
          <span className="hidden sm:block"><RoundButton label={t('live.call.moreOptions')}><MoreHorizontal size={20} /></RoundButton></span>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content side="top" sideOffset={14} collisionPadding={12} className="lq-panel z-60 w-64 rounded-2xl p-1.5">
            <SheetRow icon={<Maximize2 size={16} />} label={t('live.call.fullscreen')} onClick={fullscreen} />
            {extra}
            <p className="px-2.5 pt-2 pb-1 text-[0.7rem] text-subtle">{t('live.call.shortcuts')}</p>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      <Dialog.Root open={sheet} onOpenChange={setSheet}>
        <Dialog.Trigger asChild>
          <RoundButton label={t('live.call.moreOptions')} short={t('live.call.moreShort')} badge={lobbyCount} className="sm:hidden" onClick={() => setSheet(true)}><MoreHorizontal size={20} /></RoundButton>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-90 bg-black/50 sm:hidden" />
          <Dialog.Content className="lq-panel call-sheet fixed inset-x-2 bottom-2 z-90 max-h-[80dvh] overflow-y-auto rounded-[28px] p-3 text-white sm:hidden" data-theme="dark" data-testid="call-sheet">
            <span aria-hidden className="mx-auto mb-2 block h-1 w-10 rounded-full bg-white/25" />
            <Dialog.Title className="sr-only">{t('live.call.moreOptions')}</Dialog.Title>
            <Dialog.Description className="sr-only">{t('live.call.devices')}</Dialog.Description>
            <div className="grid grid-cols-6 gap-1 border-b border-white/10 pb-3">
              {LIVE_REACTIONS.map((e) => <button key={e} onClick={from(() => react(e))} aria-label={e} className="grid h-11 place-items-center rounded-xl text-2xl active:scale-90 active:bg-white/10">{e}</button>)}
            </div>
            <div className="py-1.5">
              <SheetRow icon={<Users size={18} />} label={t('live.call.people')} onClick={from(() => setPanel('people'))} badge={lobbyCount} />
              {canFullscreen && <SheetRow icon={<Maximize2 size={18} />} label={t('live.call.fullscreen')} onClick={from(fullscreen)} />}
              {extra && <div onClick={() => setSheet(false)}>{extra}</div>}
            </div>
            <div className="border-t border-white/10 pt-1.5">
              <DeviceList kind="audioinput" label={t('live.call.mic')} />
              <DeviceList kind="videoinput" label={t('live.call.camera')} />
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <RoundButton danger label={t('live.call.leave')} short={t('live.call.leaveShort')} onClick={onLeave} className="is-wide"><PhoneOff size={20} /></RoundButton>
    </div>
  );
}

// --- Side panels ----------------------------------------------------------------

export function SidePanel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const t = useTranslations();
  return (
    <aside className="animate-rise absolute inset-0 z-40 flex flex-col rounded-2xl border border-line bg-surface/95 backdrop-blur-xl sm:static sm:w-80 sm:shrink-0">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <button onClick={onClose} aria-label={t('common.close')} className="text-subtle hover:text-ink"><X size={17} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </aside>
  );
}

/** In-call chat. Travels inside the call and is not stored: it ends with the call, as in Meet. */
export function CallChat() {
  const t = useTranslations();
  const { chatMessages, send, isSending } = useChat();
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [chatMessages.length]);
  const submit = async () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    await send(body.slice(0, 2000)).catch(() => setText(body));
  };
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {chatMessages.length === 0 && <p className="text-sm text-subtle">{t('live.call.chatEmpty')}</p>}
        {chatMessages.map((m) => (
          <div key={m.id} className="text-sm">
            <p className="text-xs text-subtle"><span className="font-medium text-muted">{m.from?.isLocal ? t('live.common.you') : (m.from?.name || m.from?.identity)}</span> · {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
            <p className="mt-0.5 break-words whitespace-pre-wrap">{m.message}</p>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="flex gap-2 border-t border-line p-3">
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder={t('live.call.chatPlaceholder')} aria-label={t('live.call.chatPlaceholder')} className="fx-input min-w-0 flex-1" />
        <button type="submit" disabled={isSending || !text.trim()} aria-label={t('live.call.send')} className="grid size-10 shrink-0 place-items-center rounded-xl bg-neon text-black disabled:opacity-40"><Send size={16} /></button>
      </form>
    </div>
  );
}

const ROLES = ['host', 'cohost', 'owner', 'moderator', 'guest'];

/** Everyone in the call, hands first, with the host's tools when the viewer may use them. */
export function People({ hands, moderate, canModerate }: { hands: Record<string, boolean>; canModerate?: boolean; moderate?: (action: ModerateAction, identity: string) => void }) {
  const t = useTranslations();
  const people = useParticipants();
  const sorted = [...people].sort((a, b) => Number(!!hands[b.identity]) - Number(!!hands[a.identity]));
  return (
    <ul className="divide-y divide-line">
      {sorted.map((p) => {
        const role = roleOf(p);
        return (
          <li key={p.identity} className="flex items-center gap-2.5 px-4 py-2.5">
            <Avatar name={p.name || p.identity} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{p.name || p.identity}{p.isLocal && <span className="text-subtle"> ({t('live.common.you')})</span>}</span>
              {role && ROLES.includes(role) && <span className="text-[0.7rem] text-neon">{t(`live.common.${role}`)}</span>}
            </span>
            {hands[p.identity] && <span aria-label={t('live.call.hand')}>✋</span>}
            {p.isMicrophoneEnabled ? <Mic size={15} className="text-muted" /> : <MicOff size={15} className="text-negative" />}
            {canModerate && moderate && !p.isLocal && role !== 'host' && role !== 'owner' && (
              <Popover.Root>
                <Popover.Trigger aria-label={t('live.call.moreOptions')} className="rounded-md p-1 text-subtle hover:bg-surface-2 hover:text-ink"><MoreHorizontal size={16} /></Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content side="left" sideOffset={6} className="z-60 w-48 rounded-xl border border-line-strong bg-surface p-1 shadow-3">
                    <button onClick={() => moderate('mute', p.identity)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm hover:bg-surface-2"><MicOff size={14} />{t('live.call.mute')}</button>
                    {!p.identity.startsWith('guest_') && role !== 'cohost' && (
                      <button onClick={() => moderate('cohost', p.identity)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm hover:bg-surface-2"><UserPlus size={14} />{t('live.call.makeCohost')}</button>
                    )}
                    <button onClick={() => moderate('remove', p.identity)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-negative hover:bg-surface-2"><UserMinus size={14} />{t('live.call.remove')}</button>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A whole call screen: stage, panels and controls. Meetings and voice rooms both use it; what
 * differs (title bar, host tools, waiting room) comes in through props.
 */
export function CallScreen({ header, onLeave, canModerate, moderate, lobby, lobbyCount, extraMenu }: {
  header?: ReactNode; onLeave: () => void; canModerate?: boolean; moderate?: (action: ModerateAction, identity: string) => void;
  lobby?: ReactNode; lobbyCount?: number; extraMenu?: ReactNode;
}) {
  const t = useTranslations();
  const signals = useSignals();
  const room = useRoomContext();
  const [panel, setPanel] = useState<Panel>(null);
  const hand = !!signals.hands[room.localParticipant.identity];
  const raised = Object.entries(signals.hands).filter(([, up]) => up).length;
  const prevRaised = useRef(0);
  useEffect(() => {
    if (raised > prevRaised.current && canModerate) {
      const who = [...room.remoteParticipants.values()].find((p) => signals.hands[p.identity]);
      if (who) toast.success(t('live.call.handUp', { name: who.name || who.identity }));
    }
    prevRaised.current = raised;
  }, [raised, canModerate, room, signals.hands, t]);

  return (
    <div className="call-screen flex h-dvh flex-col gap-2 bg-black p-2 text-white sm:p-3" data-theme="dark">
      {header}
      <div className="relative flex min-h-0 flex-1 gap-3">
        <div className="relative min-h-0 min-w-0 flex-1">
          <ReconnectingBanner />
          <RecordingBadge className="absolute start-2 top-2 z-20" />
          <Stage hands={signals.hands} />
          <Reactions items={signals.floating} />
        </div>
        {panel === 'chat' && <SidePanel title={t('live.call.chat')} onClose={() => setPanel(null)}><CallChat /></SidePanel>}
        {(panel === 'people' || panel === 'lobby') && (
          <SidePanel title={t('live.call.people')} onClose={() => setPanel(null)}>
            {lobby}
            <People hands={signals.hands} canModerate={canModerate} moderate={moderate} />
          </SidePanel>
        )}
      </div>
      <ControlBar
        panel={panel} setPanel={setPanel} hand={hand} setHand={signals.setHand} react={signals.react}
        onLeave={onLeave} lobbyCount={lobbyCount || raised || undefined} extra={extraMenu}
      />
    </div>
  );
}

export { DisconnectReason };
