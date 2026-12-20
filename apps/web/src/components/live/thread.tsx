'use client';

import { toast, useErrorMessage } from '@/components/ui/client';
import { buttonClass, cx } from '@/components/ui/primitives';
import { Link, useRouter } from '@/i18n/navigation';
import { clientApi } from '@/lib/client';
import { sendRealtime, useReconnect, useTopic } from '@/lib/realtime';
import { Loader2, SendHorizontal, Video } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { RichText } from './space/chat-view';

export type DirectMessage = { id: string; body: string; createdAt: string; senderId: string; sender: { profile: { displayName: string } | null } };

const CALL = /^\[\[call:([a-z]{3}-[a-z]{4}-[a-z]{3})\]\]$/;

/** A call placed from a conversation shows as a card with a join button, not as raw text. */
export function CallCard({ code, mine }: { code: string; mine: boolean }) {
  const t = useTranslations();
  return (
    <span className="flex items-center gap-3">
      <span className={cx('grid size-9 shrink-0 place-items-center rounded-full', mine ? 'bg-black/15' : 'bg-neon/15 text-neon')}><Video size={17} /></span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{t('live.dm.call')}</span>
        <span className="block font-mono text-xs opacity-70">{code}</span>
      </span>
      <Link href={`/meet/${code}`} className={buttonClass(mine ? 'secondary' : 'primary', 'sm')}>{t('live.meet.join')}</Link>
    </span>
  );
}

export function MessageBody({ body, mine }: { body: string; mine: boolean }) {
  const call = CALL.exec(body.trim());
  return call ? <CallCard code={call[1]!} mine={mine} /> : <RichText text={body} />;
}

/** Inbox preview text: a call reads as words, in the reader's language. */
export function PreviewText({ body }: { body: string }) {
  const t = useTranslations();
  return <>{CALL.test(body.trim()) ? `📹 ${t('live.dm.call')}` : body}</>;
}

/** Refreshes a server-rendered page when a live event arrives, at most every two seconds. */
export function LiveRefresh({ topic, events }: { topic: string; events: string[] }) {
  const router = useRouter();
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const refresh = () => {
    const wait = Math.max(0, 2000 - (Date.now() - last.current));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { last.current = Date.now(); router.refresh(); }, wait);
  };
  useTopic(topic, (type) => { if (events.includes(type)) refresh(); });
  useReconnect(refresh);
  useEffect(() => () => clearTimeout(timer.current), []);
  return null;
}

/** A direct conversation that updates live, with typing, and a button to start a video call. */
export function LiveThread({ id, initial, me, locale, readOnly }: { id: string; initial: DirectMessage[]; me: string; locale: string; readOnly?: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [messages, setMessages] = useState(initial);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [calling, setCalling] = useState(false);
  const [typing, setTyping] = useState<{ name: string; until: number } | null>(null);
  const lastTyping = useRef(0);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);
  useEffect(() => {
    if (!typing) return;
    const id = setTimeout(() => setTyping(null), Math.max(0, typing.until - Date.now()));
    return () => clearTimeout(id);
  }, [typing]);

  useTopic(`conv:${id}`, (type, data) => {
    if (type === 'dm.new') {
      const m = data as DirectMessage;
      setMessages((list) => (list.some((x) => x.id === m.id) ? list : [...list, m]));
      if (m.senderId !== me) {
        setTyping(null);
        // Opening the thread is what marks it read.
        void clientApi(`/conversations/${id}`).catch(() => {});
      }
    }
    if (type === 'typing' && (data as { id: string }).id !== me) setTyping({ name: (data as { name: string }).name, until: Date.now() + 4000 });
  });
  useReconnect(() => router.refresh());

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    try {
      const m = await clientApi<DirectMessage>(`/conversations/${id}/messages`, { body: { body } });
      setMessages((list) => (list.some((x) => x.id === m.id) ? list : [...list, m]));
      setText('');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const call = async () => {
    setCalling(true);
    try {
      const { code } = await clientApi<{ code: string }>(`/conversations/${id}/call`, { body: {} });
      router.push(`/meet/${code}`);
    } catch (e) {
      toast.error(errorMessage(e));
      setCalling(false);
    }
  };

  return (
    <div>
      <div className={cx('mb-4 flex justify-end', readOnly && 'hidden')}>
        <button onClick={() => void call()} disabled={calling} className={buttonClass('secondary', 'sm')}>
          {calling ? <Loader2 size={15} className="animate-spin" /> : <Video size={15} />}{t('live.dm.startCall')}
        </button>
      </div>
      <ol className="mb-3 space-y-2.5">
        {messages.map((msg) => {
          const mine = msg.senderId === me;
          return (
            <li key={msg.id} className={cx('max-w-[85%] rounded-lg p-3 text-sm sm:max-w-[70%]', mine ? 'ms-auto bg-primary text-on-primary' : 'bg-surface-2')}>
              <p className={cx('mb-0.5 text-xs', mine ? 'opacity-70' : 'text-muted')}>{msg.sender.profile?.displayName} · {new Date(msg.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</p>
              <div className="break-words whitespace-pre-wrap"><MessageBody body={msg.body} mine={mine} /></div>
            </li>
          );
        })}
      </ol>
      <div ref={end} />
      <p className="h-5 text-xs text-muted" aria-live="polite">{typing ? t('live.chat.typingOne', { name: typing.name }) : ''}</p>
      {!readOnly && <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="flex items-end gap-2">
        <textarea
          value={text}
          rows={3}
          maxLength={4000}
          aria-label={t('app.messages.reply')}
          placeholder={t('app.messages.reply')}
          onChange={(e) => {
            setText(e.target.value);
            const now = Date.now();
            if (e.target.value && now - lastTyping.current > 2500) { lastTyping.current = now; sendRealtime({ t: 'typing', topic: `conv:${id}` }); }
          }}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
          className="fx-input min-h-0 flex-1 py-2"
        />
        <button type="submit" disabled={busy || !text.trim()} className={buttonClass('primary', 'md')}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <SendHorizontal size={15} className="flip-rtl" />}{t('app.messages.send')}
        </button>
      </form>}
    </div>
  );
}
