'use client';

import { toast, useErrorMessage } from '@/components/ui/client';
import { Button, cx, fieldClass } from '@/components/ui/primitives';
import { Link, useRouter } from '@/i18n/navigation';
import { clientApi, uploadFile } from '@/lib/client';
import { toMinor } from '@faith/money';
import { BadgeDollarSign, CheckCircle2, Eye, FileVideo, ImagePlus, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';

const MAX = 300 * 1024 * 1024;

/**
 * Publishing a video: the MP4 goes up first (it may be large), then a cover, a title and who may
 * watch it, and last whether it is free or paid, with its price. Members-only needs an organization the uploader teaches or works at.
 */
export function VideoUpload({ orgs, maySell, upgrade = true }: { orgs: { id: string; name: string }[]; maySell: boolean; /** Off inside the phone apps, which may not lead to Pro. */ upgrade?: boolean }) {
  const t = useTranslations();
  const id = useId();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [video, setVideo] = useState<{ id: string; name: string } | null>(null);
  const [thumb, setThumb] = useState<{ id: string; key: string } | null>(null);
  const [uploading, setUploading] = useState<'video' | 'thumb' | null>(null);
  const [visibility, setVisibility] = useState('PUBLIC');
  const [busy, setBusy] = useState(false);
  /** Asked of everyone: nothing is chosen until they answer. */
  const [paid, setPaid] = useState<boolean | null>(null);

  async function pickVideo(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX) return void toast.error(t('campus.videos.tooLarge'));
    setUploading('video');
    try {
      const up = await uploadFile(file, 'video');
      setVideo({ id: up.id, name: file.name });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUploading(null);
    }
  }

  async function pickThumb(file: File | undefined) {
    if (!file) return;
    setUploading('thumb');
    try {
      const up = await uploadFile(file, 'image');
      setThumb({ id: up.id, key: up.storageKey });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUploading(null);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!video) return void toast.error(t('campus.videos.chooseFirst'));
    if (paid === null) return void toast.error(t('campus.videos.choosePrice'));
    const f = new FormData(e.currentTarget);
    let priceMinor: string | null = null;
    if (paid) {
      try {
        priceMinor = toMinor(String(f.get('price') ?? '').replace(/\s/g, '').replace(',', '.'), 'UZS').toString();
      } catch {
        return void toast.error(t('errors.invalid_amount'));
      }
      if (priceMinor === '0') return void toast.error(t('errors.invalid_amount'));
    }
    setBusy(true);
    try {
      const v = await clientApi<{ id: string }>('/videos', {
        body: {
          uploadId: video.id, thumbUploadId: thumb?.id ?? null, title: String(f.get('title') ?? '').trim(),
          description: String(f.get('description') ?? '').trim() || undefined, visibility, orgId: String(f.get('orgId') ?? '') || null, priceMinor, currency: 'UZS',
        },
      });
      toast.success(t('campus.videos.published'));
      router.push(`/videos/${v.id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label htmlFor={`${id}-file`} className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong p-6 text-center text-sm text-muted transition-colors hover:border-accent hover:text-ink">
          {uploading === 'video' ? <Loader2 size={22} className="animate-spin" /> : video ? <CheckCircle2 size={22} className="text-positive" /> : <FileVideo size={22} />}
          <span className="max-w-full truncate">{video ? video.name : t('campus.videos.choose')}</span>
          <span className="text-xs text-subtle">{t('campus.videos.chooseHint')}</span>
        </label>
        <input id={`${id}-file`} type="file" accept="video/mp4,.mp4,.mov" className="sr-only" disabled={uploading !== null} data-testid="video-file" onChange={(e) => { void pickVideo(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <div>
        <label htmlFor={`${id}-title`} className={fieldClass.label}>{t('campus.videos.title')}</label>
        <input id={`${id}-title`} name="title" required maxLength={120} className={fieldClass.input} />
      </div>
      <div>
        <label htmlFor={`${id}-desc`} className={fieldClass.label}>{t('campus.videos.description')}</label>
        <textarea id={`${id}-desc`} name="description" rows={4} maxLength={5000} className={fieldClass.input} />
      </div>
      <div className="flex items-center gap-3">
        <span className="grid h-14 w-24 place-items-center overflow-hidden rounded-lg border border-line bg-surface-2 text-subtle">
          {thumb ? <img src={`/api/v1/files/${thumb.key}`} alt="" className="h-full w-full object-cover" /> : <ImagePlus size={18} />}
        </span>
        <label htmlFor={`${id}-thumb`} className="fx-btn fx-secondary fx-sm cursor-pointer">{uploading === 'thumb' && <Loader2 size={14} className="animate-spin" />}{t('campus.videos.cover')}</label>
        <input id={`${id}-thumb`} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { void pickThumb(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-vis`} className={fieldClass.label}>{t('campus.videos.visibility')}</label>
          <select id={`${id}-vis`} value={visibility} onChange={(e) => setVisibility(e.target.value)} className={fieldClass.input}>
            <option value="PUBLIC">{t('campus.videos.vis.PUBLIC')}</option>
            <option value="UNLISTED">{t('campus.videos.vis.UNLISTED')}</option>
            {orgs.length > 0 && <option value="MEMBERS">{t('campus.videos.vis.MEMBERS')}</option>}
          </select>
        </div>
        {orgs.length > 0 && (
          <div>
            <label htmlFor={`${id}-org`} className={fieldClass.label}>{t('campus.videos.org')}</label>
            <select id={`${id}-org`} name="orgId" required={visibility === 'MEMBERS'} className={fieldClass.input}>
              <option value="">{t('campus.videos.noOrg')}</option>
              {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </div>
        )}
      </div>
      <fieldset data-testid="video-price">
        <legend className={fieldClass.label}>{t('campus.videos.priceQuestion')}</legend>
        <div role="radiogroup" className="grid gap-2 sm:grid-cols-2">
          {([[false, Eye, 'free', 'freeHint'], [true, BadgeDollarSign, 'paid', 'paidHint']] as const).filter(([value]) => !value || maySell || upgrade).map(([value, Icon, name, hint]) => (
            <button
              key={name} type="button" role="radio" aria-checked={paid === value} onClick={() => setPaid(value)}
              className={cx('flex items-start gap-3 rounded-2xl border p-4 text-start transition-colors', paid === value ? 'border-accent bg-accent-soft' : 'border-line hover:border-line-strong')}
            >
              <Icon size={20} className={paid === value ? 'text-accent' : 'text-subtle'} />
              <span><span className="block text-sm font-semibold">{t(`campus.videos.${name}`)}</span><span className="block text-xs text-muted">{t(`campus.videos.${hint}`)}</span></span>
            </button>
          ))}
        </div>
        {paid && (maySell ? (
          <div className="animate-rise mt-3">
            <label htmlFor={`${id}-price`} className={fieldClass.label}>{t('campus.videos.price', { currency: 'UZS' })}</label>
            <input id={`${id}-price`} name="price" required inputMode="decimal" placeholder="25 000" className={fieldClass.input} data-testid="video-price-input" />
          </div>
        ) : (
          <p className="animate-rise mt-3 rounded-2xl border border-warning/40 p-4 text-sm">{t('campus.videos.needsPro')} <Link href="/app/billing" className="font-medium text-accent underline">{t('nav.upgrade')}</Link></p>
        ))}
      </fieldset>
      <Button type="submit" size="lg" disabled={busy || (paid === true && !maySell) || uploading !== null || !video} data-testid="video-publish">{busy && <Loader2 size={15} className="animate-spin" />}{t('campus.videos.publish')}</Button>
    </form>
  );
}

/** The watch page's player. A view counts once the video has really played for a few seconds. */
export function VideoPlayer({ id, poster }: { id: string; poster?: string }) {
  const counted = useRef(false);
  const played = useRef(0);
  const last = useRef<number | null>(null);
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    counted.current = false;
    played.current = 0;
  }, [id]);

  function onTime() {
    const v = ref.current;
    if (!v) return;
    if (last.current !== null) {
      const dt = v.currentTime - last.current;
      if (dt > 0 && dt < 2) played.current += dt;
    }
    last.current = v.currentTime;
    if (!counted.current && played.current >= 5) {
      counted.current = true;
      clientApi(`/videos/${id}/view`, { body: {} }).catch(() => {});
    }
  }

  return (
    <video
      ref={ref} src={`/api/v1/videos/${id}/stream`} poster={poster} controls playsInline preload="metadata" controlsList="nodownload"
      onTimeUpdate={onTime} onSeeking={() => { last.current = null; }} className="aspect-video w-full rounded-2xl border border-line bg-black"
      data-testid="video-player"
    />
  );
}
