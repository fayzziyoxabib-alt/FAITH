import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import {
  AccessToken, EgressClient, EgressStatus, EncodedFileOutput, EncodingOptionsPreset, IngressClient, IngressInput, RoomConfiguration, RoomServiceClient, TrackSource,
} from 'livekit-server-sdk';
import { env } from './env';
import { unavailable } from './errors';
import { logger } from './logger';

/** What a participant may send into a room. A viewer sends nothing. */
export type MediaSource = 'camera' | 'microphone' | 'screen';

export type MediaJoin = {
  room: string;
  /** Stable per person (their user id) so a second tab replaces the first instead of doubling them. */
  identity: string;
  name: string;
  publish: MediaSource[];
  /** In-room chat, reactions and raised hands travel as data messages. */
  data?: boolean;
  /** Broadcast viewers are hidden: nobody receives a list of thousands of watchers. */
  hidden?: boolean;
  /** Set by the server only; participants cannot change it, so a role badge can be trusted. */
  metadata?: Record<string, unknown>;
  maxParticipants?: number;
  ttlSeconds?: number;
  /** How long the room stays after the last person leaves, in seconds (default 20). */
  departureTimeout?: number;
};

export type Ingest = { ingressId: string; url: string; streamKey: string };

/** Whether the media server takes FAITH's keys: `rejected` means wrong key or secret for that address. */
export type MediaCheck = 'ok' | 'rejected' | 'unreachable' | 'checking' | 'off';
const CHECK_EVERY_MS = 5 * 60_000;
const CHECK_TIMEOUT_MS = 8_000;

const SOURCES: Record<MediaSource, TrackSource[]> = {
  camera: [TrackSource.CAMERA],
  microphone: [TrackSource.MICROPHONE],
  screen: [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
};

/** The test stand-in signs real tokens with a key that no media server knows. */
const FAKE_KEY = 'fake-media-key';
const FAKE_SECRET = 'fake-media-secret-for-tests-only-0123456789';

const isNotFound = (err: unknown) => {
  const e = err as { status?: number; code?: string };
  return e?.status === 404 || e?.code === 'not_found';
};

/**
 * The media server (LiveKit). Audio and video never pass through the API: the API decides who
 * may enter which room and signs a short-lived token saying so; browsers then talk to the media
 * server directly. Without keys the provider is `none` and every call answers MEDIA_NOT_CONFIGURED,
 * while chat keeps working.
 */
@Injectable()
export class MediaService implements OnApplicationBootstrap {
  readonly provider = env.MEDIA_PROVIDER;
  /** What a fake server was asked to do, for tests. */
  readonly fakeCalls: { op: string; room: string; identity?: string }[] = [];
  private roomClient?: RoomServiceClient;
  private ingressClient?: IngressClient;
  private egressClient?: EgressClient;
  /** Recordings the fake server runs, and whether each was stopped, for tests. */
  readonly fakeRecordings = new Map<string, { stopped: boolean }>();
  private lastCheck: { at: number; result: Exclude<MediaCheck, 'checking'> } | null = null;
  private probing = false;

  onApplicationBootstrap() {
    this.check();
  }

  /**
   * Whether the media server accepts FAITH's keys, from a call it must authorise (listing rooms).
   * Never waits: it answers from the last check and refreshes in the background at most every five
   * minutes, so health checks stay instant and the media server is not asked on every ping.
   */
  check(): MediaCheck {
    if (this.provider === 'none') return 'off';
    if (this.provider === 'fake') return 'ok';
    if ((!this.lastCheck || Date.now() - this.lastCheck.at > CHECK_EVERY_MS) && !this.probing) void this.probe();
    return this.lastCheck?.result ?? 'checking';
  }

  private async probe() {
    this.probing = true;
    let timer: NodeJS.Timeout | undefined;
    let result: Exclude<MediaCheck, 'checking' | 'off'>;
    try {
      await Promise.race([
        this.api().listRooms(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), CHECK_TIMEOUT_MS); }),
      ]);
      result = 'ok';
    } catch (err) {
      const e = err as { status?: number; code?: string; message?: string };
      result = e.status === 401 || e.status === 403 || e.code === 'unauthenticated' || e.code === 'permission_denied' ? 'rejected' : 'unreachable';
      logger.warn({ status: e.status, code: e.code, err: e.message }, `media server check: ${result}`);
    } finally {
      clearTimeout(timer);
      this.probing = false;
    }
    this.lastCheck = { at: Date.now(), result };
  }

  get enabled() {
    return this.provider !== 'none';
  }

  /** Where browsers connect. */
  get url() {
    return this.provider === 'fake' ? 'wss://media.fake.invalid' : (env.LIVEKIT_URL ?? '');
  }

  assert() {
    if (!this.enabled) throw unavailable('MEDIA_NOT_CONFIGURED');
  }

  private keys(): [string, string] {
    return this.provider === 'fake' ? [FAKE_KEY, FAKE_SECRET] : [env.LIVEKIT_API_KEY!, env.LIVEKIT_API_SECRET!];
  }

  private api() {
    if (this.roomClient) return this.roomClient;
    const [key, secret] = this.keys();
    const host = env.LIVEKIT_URL!.replace(/^ws/, 'http');
    this.roomClient ??= new RoomServiceClient(host, key, secret);
    return this.roomClient;
  }

  async token(j: MediaJoin): Promise<string> {
    this.assert();
    const [key, secret] = this.keys();
    const at = new AccessToken(key, secret, {
      identity: j.identity,
      name: j.name,
      // Short-lived: someone removed or blocked cannot come back on an old pass. The app asks again.
      ttl: j.ttlSeconds ?? 10 * 60,
      metadata: j.metadata ? JSON.stringify(j.metadata) : undefined,
    });
    at.addGrant({
      room: j.room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: j.publish.length > 0,
      canPublishSources: j.publish.flatMap((s) => SOURCES[s]),
      canPublishData: j.data ?? true,
      // Off: with it a participant could rename themselves "Host".
      canUpdateOwnMetadata: false,
      hidden: j.hidden ?? false,
    });
    // The room is made on first join with these limits; no separate call to the media server.
    at.roomConfig = new RoomConfiguration({
      maxParticipants: j.maxParticipants ?? 0,
      emptyTimeout: 5 * 60,
      departureTimeout: j.departureTimeout ?? 20,
    });
    return at.toJwt();
  }

  /** Which of these rooms exist on the media server right now; null when that cannot be known. */
  async openRooms(names: string[]): Promise<Set<string> | null> {
    if (this.provider !== 'livekit' || names.length === 0) return null;
    try {
      return new Set((await this.api().listRooms(names)).map((r) => r.name));
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'listing media rooms failed');
      return null;
    }
  }

  /** Mutes a participant's microphone. They can unmute themselves; the host asked, not forced. */
  async muteMicrophone(room: string, identity: string) {
    this.assert();
    if (this.provider === 'fake') return void this.fakeCalls.push({ op: 'mute', room, identity });
    try {
      const p = await this.api().getParticipant(room, identity);
      for (const t of p.tracks) {
        if (t.source === TrackSource.MICROPHONE && !t.muted) await this.api().mutePublishedTrack(room, identity, t.sid, true);
      }
    } catch (err) {
      if (isNotFound(err)) return;
      logger.warn({ err: (err as Error).message, room }, 'media mute failed');
      throw unavailable('MEDIA_SERVER_ERROR');
    }
  }

  async removeParticipant(room: string, identity: string) {
    if (!this.enabled) return;
    if (this.provider === 'fake') return void this.fakeCalls.push({ op: 'remove', room, identity });
    try {
      await this.api().removeParticipant(room, identity);
    } catch (err) {
      if (!isNotFound(err)) logger.warn({ err: (err as Error).message, room }, 'media remove failed');
    }
  }

  /** Ends a room for everyone in it. */
  async closeRoom(room: string) {
    if (!this.enabled) return;
    if (this.provider === 'fake') return void this.fakeCalls.push({ op: 'close', room });
    try {
      await this.api().deleteRoom(room);
    } catch (err) {
      if (!isNotFound(err)) logger.warn({ err: (err as Error).message, room }, 'media close failed');
    }
  }

  /** Recording writes straight to object storage, so it needs S3 (R2) besides the media server. */
  get canRecord() {
    return this.provider === 'fake' || (this.provider === 'livekit' && env.STORAGE_DRIVER === 's3');
  }

  private egress() {
    const [key, secret] = this.keys();
    this.egressClient ??= new EgressClient(env.LIVEKIT_URL!.replace(/^ws/, 'http'), key, secret);
    return this.egressClient;
  }

  /**
   * Records a whole room, as people see it, to an MP4 in FAITH's storage. The free LiveKit plan
   * allows 60 minutes a month and refuses after that, which arrives here as RECORDING_UNAVAILABLE.
   */
  async startRecording(room: string, fileKey: string): Promise<string> {
    if (!this.canRecord) throw unavailable('RECORDING_UNAVAILABLE');
    if (this.provider === 'fake') {
      const id = `EG_fake_${this.fakeRecordings.size + 1}`;
      this.fakeRecordings.set(id, { stopped: false });
      this.fakeCalls.push({ op: 'record', room });
      return id;
    }
    try {
      const file = new EncodedFileOutput({
        filepath: fileKey,
        output: {
          case: 's3',
          value: {
            accessKey: env.S3_ACCESS_KEY_ID!, secret: env.S3_SECRET_ACCESS_KEY!, region: env.S3_REGION, endpoint: env.S3_ENDPOINT!, bucket: env.S3_BUCKET!, forcePathStyle: true,
          },
        },
      });
      const info = await this.egress().startRoomCompositeEgress(room, { file }, { layout: 'speaker', encodingOptions: EncodingOptionsPreset.H264_720P_30 });
      return info.egressId;
    } catch (err) {
      logger.warn({ err: (err as Error).message, room }, 'media recording failed to start');
      throw unavailable('RECORDING_UNAVAILABLE');
    }
  }

  async stopRecording(egressId: string) {
    if (this.provider === 'fake') return void this.fakeRecordings.set(egressId, { stopped: true });
    if (!this.canRecord) return;
    try {
      await this.egress().stopEgress(egressId);
    } catch (err) {
      // It may have ended with the room already.
      logger.info({ err: (err as Error).message, egressId }, 'media recording was not running');
    }
  }

  /** `running`, `failed`, `unknown` when nobody can say, or the finished file's size and length. */
  async recordingState(egressId: string): Promise<'running' | 'failed' | 'unknown' | { sizeBytes: bigint; durationSec: number }> {
    if (this.provider === 'fake') {
      const r = this.fakeRecordings.get(egressId);
      return !r ? 'unknown' : r.stopped ? { sizeBytes: 5000n, durationSec: 60 } : 'running';
    }
    if (!this.canRecord) return 'unknown';
    try {
      const [info] = await this.egress().listEgress({ egressId });
      if (!info) return 'unknown';
      if (info.status === EgressStatus.EGRESS_FAILED || info.status === EgressStatus.EGRESS_ABORTED) return 'failed';
      if (info.status !== EgressStatus.EGRESS_COMPLETE && info.status !== EgressStatus.EGRESS_LIMIT_REACHED) return 'running';
      const f = info.fileResults[0];
      return f && f.size > 0n ? { sizeBytes: f.size, durationSec: Number(f.duration / 1_000_000_000n) } : 'failed';
    } catch (err) {
      logger.warn({ err: (err as Error).message, egressId }, 'media recording state unknown');
      return 'unknown';
    }
  }

  /** An RTMP address and key for OBS and other encoders, feeding the given room. */
  async createIngest(room: string, identity: string, name: string): Promise<Ingest> {
    this.assert();
    if (this.provider === 'fake') {
      this.fakeCalls.push({ op: 'ingest', room, identity });
      return { ingressId: `IN_fake_${room}`, url: 'rtmps://ingest.fake.invalid/x', streamKey: `key_${room}` };
    }
    const [key, secret] = this.keys();
    this.ingressClient ??= new IngressClient(env.LIVEKIT_URL!.replace(/^ws/, 'http'), key, secret);
    try {
      const info = await this.ingressClient.createIngress(IngressInput.RTMP_INPUT, {
        name: room, roomName: room, participantIdentity: identity, participantName: name, enableTranscoding: true,
      });
      return { ingressId: info.ingressId, url: info.url, streamKey: info.streamKey };
    } catch (err) {
      logger.warn({ err: (err as Error).message, room }, 'media ingest failed');
      throw unavailable('MEDIA_SERVER_ERROR');
    }
  }

  async deleteIngest(ingressId: string) {
    if (!this.enabled) return;
    if (this.provider === 'fake') return void this.fakeCalls.push({ op: 'deleteIngest', room: ingressId });
    try {
      const [key, secret] = this.keys();
      this.ingressClient ??= new IngressClient(env.LIVEKIT_URL!.replace(/^ws/, 'http'), key, secret);
      await this.ingressClient.deleteIngress(ingressId);
    } catch (err) {
      if (!isNotFound(err)) logger.warn({ err: (err as Error).message }, 'media ingest delete failed');
    }
  }
}

/** Room names. One place, so the API and its tests agree. */
export const rooms = {
  voice: (channelId: string) => `vc_${channelId}`,
  meeting: (meetingId: string) => `mt_${meetingId}`,
  stream: (streamId: string) => `ls_${streamId}`,
};
