/**
 * The support chat. A person (signed in, or a visitor with a secret their browser keeps) talks to
 * the FAITH assistant first. Asking for a person puts the chat in the team's queue; a dispatcher
 * can hand it to an agent, or an agent takes it. Until a person actually joins, the assistant keeps
 * answering, so nobody waits in silence.
 */
import { Injectable } from '@nestjs/common';
import type { SupportAuthor, SupportChat } from '@faith/database';
import type Anthropic from '@anthropic-ai/sdk';
import { chatReply } from '../ai/claude';
import { sha256 } from '../core/crypto';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { logger } from '../core/logger';
import { AuditService } from '../core/platform.services';
import { PrismaService } from '../core/prisma.service';
import { asksForPerson, button, CLOSED, faqAnswer, greeting, HANDOFF, JOINED, lang } from './faq';

/** What the support assistant may spend: replies from Claude per chat, and per day for all of FAITH. */
const AI_REPLIES_PER_CHAT = 12;
const AI_REPLIES_PER_DAY = 400;

export type Who = { userId?: string; guestSecret?: string };

const SYSTEM = (locale: string, waiting: boolean) => `You are the support assistant of FAITH, an online platform from Uzbekistan where people buy and sell digital and physical products and services, take paid courses, watch videos, join live meetings and streams, and where universities and learning centres run their campus (student logins, courses, tests, news, events, competitions).

How things work on FAITH:
- Payments for Pro and for courses go to FAITH: the payment page shows the FAITH card and the exact amount; the person transfers it and uploads a photo of the receipt on that page; staff confirm the receipt, usually within a few hours, and access opens by itself.
- Sellers' earnings stay on FAITH until they request a payout (Seller → Payouts) to their own card; identity or organization verification is required first.
- Verification: Settings → Verification. A person uploads a passport or ID card and a selfie holding it; an organization uploads its state registration certificate, licence or accreditation. Automatic checks run, then a reviewer decides, usually within 1–2 business days.
- Universities and learning centres register under Campus → Register and become a campus once verified.
- Forgotten password: "Forgot password?" on the sign-in page. Student logins are reset by their university's admin.

Rules:
- Answer in the language of the person's last message (the interface language is "${locale}"). Two to five short sentences, plain text, no markdown headings.
- Never ask for or accept passwords, SMS codes, full card numbers or document numbers. If someone sends one, tell them to delete it and change it.
- Do not promise refunds, approvals, dates or exceptions; only staff decide those. Do not invent features or prices.
- ${waiting ? 'A team member has been asked to join and will appear in this chat; tell the person so if they ask, and keep helping meanwhile.' : `If you cannot help, or the person wants a human, tell them to press the "${button(locale)}" button below the chat (use exactly that label), or to write "operator".`}`;

@Injectable()
export class SupportService {
  /** Chats the assistant is answering now, and whether more came in meanwhile. */
  private readonly busy = new Map<string, boolean>();

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  // --- The person's side ----------------------------------------------------------------------

  private where(who: Who) {
    if (who.userId) return { userId: who.userId };
    if (who.guestSecret) return { guestHash: sha256(who.guestSecret) };
    return null;
  }

  /** The chat is theirs: same account, or the same browser secret. */
  private async own(chatId: string, who: Who) {
    const chat = await this.prisma.db.supportChat.findUnique({ where: { id: chatId } });
    const mine = chat && ((who.userId && chat.userId === who.userId) || (!chat.userId && who.guestSecret && chat.guestHash === sha256(who.guestSecret)));
    if (!chat || !mine) throw notFound('CHAT_NOT_FOUND');
    return chat;
  }

  async start(who: Who, body: { message?: string; name?: string; contact?: string; locale?: string }) {
    const where = this.where(who);
    if (!where) throw badRequest('GUEST_SECRET_REQUIRED');
    const db = this.prisma.db;
    let chat = await db.supportChat.findFirst({ where: { ...where, status: { not: 'CLOSED' } }, orderBy: { createdAt: 'desc' } });
    if (!chat) {
      // A visitor's secret belongs to one chat at a time; an ended chat lets it go.
      if (!who.userId) await db.supportChat.updateMany({ where: { guestHash: sha256(who.guestSecret!) }, data: { guestHash: null } });
      const locale = body.locale ?? 'uz';
      chat = await db.supportChat.create({
        data: {
          userId: who.userId ?? null, guestHash: who.userId ? null : sha256(who.guestSecret!),
          name: body.name ?? null, contact: body.contact ?? null, locale,
          messages: { create: { author: 'BOT', body: greeting(locale) } },
        },
      });
    }
    if (body.message) await this.say(chat.id, who, body.message);
    return this.view(chat.id, who);
  }

  async current(who: Who) {
    const where = this.where(who);
    if (!where) return null;
    const chat = await this.prisma.db.supportChat.findFirst({ where: { ...where, status: { not: 'CLOSED' } }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    return chat ? this.view(chat.id, who) : null;
  }

  /** The chat with its messages since `after` (all of them without it). */
  async view(chatId: string, who: Who, after?: Date) {
    await this.own(chatId, who);
    return this.snapshot(chatId, after);
  }

  private async snapshot(chatId: string, after?: Date) {
    const chat = await this.prisma.db.supportChat.findUniqueOrThrow({
      where: { id: chatId },
      include: {
        assignedTo: { select: { profile: { select: { displayName: true } } } },
        messages: {
          where: after ? { createdAt: { gte: after } } : undefined,
          orderBy: { createdAt: 'desc' }, take: 200,
          select: { id: true, author: true, body: true, createdAt: true, authorUser: { select: { profile: { select: { displayName: true } } } } },
        },
      },
    });
    return {
      id: chat.id, status: chat.status, rating: chat.rating, createdAt: chat.createdAt,
      agent: chat.status === 'ACTIVE' ? chat.assignedTo?.profile?.displayName ?? null : null,
      typing: this.busy.has(chat.id),
      messages: chat.messages.reverse().map((m) => ({ id: m.id, author: m.author, body: m.body, createdAt: m.createdAt, name: m.author === 'AGENT' ? m.authorUser?.profile?.displayName ?? null : null })),
    };
  }

  async say(chatId: string, who: Who, body: string) {
    const chat = await this.own(chatId, who);
    if (chat.status === 'CLOSED') throw conflict('CHAT_CLOSED');
    await this.add(chat.id, 'USER', body, who.userId ?? null);
    // Asking for a person in words does what the button does; the queue message answers it.
    if (chat.status === 'BOT' && asksForPerson(body)) await this.queueForTeam(chat);
    // Otherwise the assistant answers until a person has joined.
    else if (chat.status === 'BOT' || chat.status === 'WAITING') this.answer(chat.id);
    return { status: 'ok' };
  }

  async handoff(chatId: string, who: Who) {
    const chat = await this.own(chatId, who);
    if (chat.status === 'BOT') await this.queueForTeam(chat);
    return this.snapshot(chat.id);
  }

  /** Puts the chat in the team's queue and tells everyone who answers chats. */
  private async queueForTeam(chat: SupportChat) {
    await this.prisma.tx(async (tx) => {
      // Only a chat still with the assistant moves, so two requests at once queue it once.
      const now = new Date();
      const moved = await tx.supportChat.updateMany({ where: { id: chat.id, status: 'BOT' }, data: { status: 'WAITING', handoffAt: now } });
      if (!moved.count) return;
      // The API's clock, like the person's own messages, so the widget's "since" polling keeps the order.
      await tx.supportChatMessage.create({ data: { chatId: chat.id, author: 'SYSTEM', body: HANDOFF[lang(chat.locale)], createdAt: now } });
      const agents = await this.staffWith(tx, 'admin.support.chat');
      if (agents.length) {
        await tx.notification.createMany({ data: agents.map((userId) => ({ userId, kind: 'support.waiting', params: { name: chat.name ?? '' }, href: `/admin/support/chats?chat=${chat.id}` })) });
      }
    });
  }

  async close(chatId: string, who: Who) {
    const chat = await this.own(chatId, who);
    if (chat.status !== 'CLOSED') await this.end(chat, null);
    return this.snapshot(chat.id);
  }

  async rate(chatId: string, who: Who, rating: number) {
    const chat = await this.own(chatId, who);
    if (chat.status !== 'CLOSED') throw conflict('CHAT_OPEN');
    await this.prisma.db.supportChat.update({ where: { id: chat.id }, data: { rating } });
    return { status: 'ok' };
  }

  // --- The assistant ----------------------------------------------------------------------------

  private async add(chatId: string, author: SupportAuthor, body: string, authorId: string | null) {
    const now = new Date();
    await this.prisma.db.$transaction([
      this.prisma.db.supportChatMessage.create({ data: { chatId, author, body, authorId, createdAt: now } }),
      this.prisma.db.supportChat.update({ where: { id: chatId }, data: { lastMessageAt: now } }),
    ]);
  }

  /** Runs once per chat at a time; messages that arrive meanwhile get one more answer after it. */
  private answer(chatId: string) {
    if (this.busy.has(chatId)) {
      this.busy.set(chatId, true);
      return;
    }
    this.busy.set(chatId, false);
    void (async () => {
      try {
        do {
          this.busy.set(chatId, false);
          await this.reply(chatId);
        } while (this.busy.get(chatId));
      } catch (err) {
        logger.warn({ err: (err as Error).message, chatId }, 'support assistant failed');
      } finally {
        this.busy.delete(chatId);
      }
    })();
  }

  private async reply(chatId: string) {
    const chat = await this.prisma.db.supportChat.findUnique({
      where: { id: chatId },
      include: { messages: { orderBy: { createdAt: 'desc' }, take: 24, select: { author: true, body: true } } },
    });
    if (!chat || (chat.status !== 'BOT' && chat.status !== 'WAITING')) return;
    const history = chat.messages.reverse().filter((m) => m.author !== 'SYSTEM');
    const lastUser = [...history].reverse().find((m) => m.author === 'USER');
    if (!lastUser || history[history.length - 1]?.author !== 'USER') return;

    // Claude sees the conversation as alternating turns, starting with the person.
    const turns: Anthropic.Beta.Messages.BetaMessageParam[] = [];
    for (const m of history) {
      const role = m.author === 'USER' ? 'user' : 'assistant';
      if (turns.length === 0 && role === 'assistant') continue;
      const prev = turns[turns.length - 1];
      if (prev && prev.role === role) prev.content = `${prev.content as string}\n\n${m.body}`;
      else turns.push({ role, content: m.body });
    }
    // Claude answers within a budget: so many replies a chat and a day across FAITH. Past it, or
    // with no key, the written answers to common questions take over; a person can still join.
    const since = new Date(Date.now() - 86_400_000);
    const [inChat, today] = await Promise.all([
      this.prisma.db.supportChatMessage.count({ where: { chatId, author: 'BOT' } }),
      this.prisma.db.supportChatMessage.count({ where: { author: 'BOT', createdAt: { gt: since } } }),
    ]);
    const afford = inChat < AI_REPLIES_PER_CHAT && today < AI_REPLIES_PER_DAY;
    const text = (afford ? await chatReply(SYSTEM(chat.locale, chat.status === 'WAITING'), turns) : null) ?? faqAnswer(chat.locale, lastUser.body);
    // A person may have joined while the assistant was thinking: then it stays quiet.
    const now = await this.prisma.db.supportChat.findUnique({ where: { id: chatId }, select: { status: true } });
    if (now?.status !== 'BOT' && now?.status !== 'WAITING') return;
    await this.add(chatId, 'BOT', text.slice(0, 4000), null);
  }

  // --- The team's side ----------------------------------------------------------------------------

  private async staffWith(tx: Pick<PrismaService['db'], 'userRole'>, permission: string) {
    const rows = await tx.userRole.findMany({
      where: { role: { permissions: { some: { permission: { key: permission } } } }, user: { status: 'ACTIVE' } },
      select: { userId: true }, distinct: ['userId'], take: 100,
    });
    return rows.map((r) => r.userId);
  }

  async queue(agentId: string, status?: string) {
    const where =
      status === 'CLOSED' ? { status: 'CLOSED' as const }
        : status === 'BOT' ? { status: 'BOT' as const }
          : status === 'MINE' ? { assignedToId: agentId, status: { in: ['WAITING' as const, 'ACTIVE' as const] } }
            : { status: { in: ['WAITING' as const, 'ACTIVE' as const] } };
    const rows = await this.prisma.db.supportChat.findMany({
      where, orderBy: [{ status: 'asc' }, { lastMessageAt: 'desc' }], take: 100,
      include: {
        user: { select: { email: true, profile: { select: { displayName: true, username: true } } } },
        assignedTo: { select: { id: true, profile: { select: { displayName: true } } } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { author: true, body: true, createdAt: true } },
      },
    });
    return rows.map(({ guestHash, messages, ...c }) => ({ ...c, guest: !!guestHash, last: messages[0] ?? null }));
  }

  async staffView(chatId: string) {
    const chat = await this.prisma.db.supportChat.findUnique({
      where: { id: chatId },
      include: {
        user: { select: { id: true, email: true, createdAt: true, profile: { select: { displayName: true, username: true } } } },
        assignedTo: { select: { id: true, profile: { select: { displayName: true } } } },
      },
    });
    if (!chat) throw notFound('CHAT_NOT_FOUND');
    const { guestHash, ...rest } = chat;
    const snap = await this.snapshot(chatId);
    return { ...rest, guest: !!guestHash, messages: snap.messages, typing: snap.typing };
  }

  private async agentName(agentId: string) {
    const p = await this.prisma.db.userProfile.findUnique({ where: { userId: agentId }, select: { displayName: true } });
    return p?.displayName ?? 'FAITH';
  }

  /** An agent takes the chat; the assistant steps back. Someone else's chat needs a dispatcher. */
  async accept(chatId: string, agentId: string, canDispatch: boolean) {
    const chat = await this.prisma.db.supportChat.findUnique({ where: { id: chatId } });
    if (!chat) throw notFound('CHAT_NOT_FOUND');
    if (chat.status === 'CLOSED') throw conflict('CHAT_CLOSED');
    if (chat.assignedToId && chat.assignedToId !== agentId && chat.status === 'ACTIVE' && !canDispatch) throw forbidden('CHAT_TAKEN');
    if (chat.status === 'ACTIVE' && chat.assignedToId === agentId) return this.staffView(chatId);
    const name = await this.agentName(agentId);
    await this.prisma.tx(async (tx) => {
      await tx.supportChat.update({ where: { id: chatId }, data: { status: 'ACTIVE', assignedToId: agentId, acceptedAt: new Date() } });
      await tx.supportChatMessage.create({ data: { chatId, author: 'SYSTEM', body: JOINED[lang(chat.locale)](name) } });
      await this.audit.record({ actor: { id: agentId }, action: 'support.chat_accepted', resourceType: 'SupportChat', resourceId: chatId }, tx);
    });
    return this.staffView(chatId);
  }

  async agentSay(chatId: string, agentId: string, body: string, canDispatch: boolean) {
    const chat = await this.prisma.db.supportChat.findUnique({ where: { id: chatId } });
    if (!chat) throw notFound('CHAT_NOT_FOUND');
    if (chat.status === 'CLOSED') throw conflict('CHAT_CLOSED');
    if (chat.status !== 'ACTIVE' || chat.assignedToId !== agentId) await this.accept(chatId, agentId, canDispatch);
    await this.add(chatId, 'AGENT', body, agentId);
    return { status: 'ok' };
  }

  /** A dispatcher hands a chat to an agent who handles chats. The agent is told; the assistant keeps answering until they write. */
  async assign(chatId: string, dispatcherId: string, agentId: string) {
    const chat = await this.prisma.db.supportChat.findUnique({ where: { id: chatId } });
    if (!chat) throw notFound('CHAT_NOT_FOUND');
    if (chat.status === 'CLOSED') throw conflict('CHAT_CLOSED');
    const agents = await this.staffWith(this.prisma.db, 'admin.support.chat');
    if (!agents.includes(agentId)) throw badRequest('NOT_AN_AGENT');
    await this.prisma.tx(async (tx) => {
      await tx.supportChat.update({ where: { id: chatId }, data: { assignedToId: agentId, status: chat.status === 'BOT' ? 'WAITING' : chat.status, handoffAt: chat.handoffAt ?? new Date() } });
      await tx.notification.create({ data: { userId: agentId, kind: 'support.assigned', params: { name: chat.name ?? '' }, href: `/admin/support/chats?chat=${chatId}` } });
      await this.audit.record({ actor: { id: dispatcherId }, action: 'support.chat_assigned', resourceType: 'SupportChat', resourceId: chatId, metadata: { agentId } }, tx);
    });
    return this.staffView(chatId);
  }

  async staffClose(chatId: string, agentId: string) {
    const chat = await this.prisma.db.supportChat.findUnique({ where: { id: chatId } });
    if (!chat) throw notFound('CHAT_NOT_FOUND');
    if (chat.status !== 'CLOSED') await this.end(chat, agentId);
    return this.staffView(chatId);
  }

  private async end(chat: SupportChat, actorId: string | null) {
    await this.prisma.tx(async (tx) => {
      await tx.supportChat.update({ where: { id: chat.id }, data: { status: 'CLOSED', closedAt: new Date() } });
      await tx.supportChatMessage.create({ data: { chatId: chat.id, author: 'SYSTEM', body: CLOSED[lang(chat.locale)] } });
      if (actorId) await this.audit.record({ actor: { id: actorId }, action: 'support.chat_closed', resourceType: 'SupportChat', resourceId: chat.id }, tx);
    });
  }

  /** Who can take chats, with how many each has open now. */
  async agents() {
    const ids = await this.staffWith(this.prisma.db, 'admin.support.chat');
    const [people, load] = await Promise.all([
      this.prisma.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, profile: { select: { displayName: true } }, roles: { select: { role: { select: { key: true } } } } } }),
      this.prisma.db.supportChat.groupBy({ by: ['assignedToId'], where: { assignedToId: { in: ids }, status: { in: ['WAITING', 'ACTIVE'] } }, _count: true }),
    ]);
    return people.map((p) => ({
      id: p.id, email: p.email, name: p.profile?.displayName ?? p.email, roles: p.roles.map((r) => r.role.key),
      open: load.find((l) => l.assignedToId === p.id)?._count ?? 0,
    }));
  }

  async stats() {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const [waiting, active, closedWeek, rated] = await Promise.all([
      this.prisma.db.supportChat.count({ where: { status: 'WAITING' } }),
      this.prisma.db.supportChat.count({ where: { status: 'ACTIVE' } }),
      this.prisma.db.supportChat.count({ where: { status: 'CLOSED', closedAt: { gte: since } } }),
      this.prisma.db.supportChat.aggregate({ where: { rating: { not: null }, closedAt: { gte: since } }, _avg: { rating: true }, _count: true }),
    ]);
    return { waiting, active, closedWeek, avgRating: rated._avg.rating, ratedWeek: rated._count };
  }
}
