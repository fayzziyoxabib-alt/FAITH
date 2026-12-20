import { Injectable } from '@nestjs/common';
import type { LedgerAccountType, Prisma } from '@faith/database';
import { PrismaService, Tx } from '../core/prisma.service';

export type AccountRef = { key: string; type: LedgerAccountType; ownerType: string; ownerId?: string };

/** The chart of accounts. Keys embed the currency so balances can never mix currencies. */
export const Accounts = {
  clearing: (c: string): AccountRef => ({ key: `platform:clearing:${c}`, type: 'ASSET', ownerType: 'platform' }),
  commission: (c: string): AccountRef => ({ key: `platform:commission:${c}`, type: 'REVENUE', ownerType: 'platform' }),
  subscriptions: (c: string): AccountRef => ({ key: `platform:subscriptions:${c}`, type: 'REVENUE', ownerType: 'platform' }),
  advertising: (c: string): AccountRef => ({ key: `platform:advertising:${c}`, type: 'REVENUE', ownerType: 'platform' }),
  appCommission: (c: string): AccountRef => ({ key: `platform:app_commission:${c}`, type: 'REVENUE', ownerType: 'platform' }),
  payoutsInTransit: (c: string): AccountRef => ({ key: `platform:payouts_in_transit:${c}`, type: 'LIABILITY', ownerType: 'platform' }),
  storePayable: (id: string, c: string): AccountRef => ({ key: `store:${id}:payable:${c}`, type: 'LIABILITY', ownerType: 'store', ownerId: id }),
  userEarnings: (id: string, c: string): AccountRef => ({ key: `user:${id}:earnings:${c}`, type: 'LIABILITY', ownerType: 'user', ownerId: id }),
  developerPayable: (id: string, c: string): AccountRef => ({ key: `developer:${id}:payable:${c}`, type: 'LIABILITY', ownerType: 'developer', ownerId: id }),
  campaignBudget: (id: string, c: string): AccountRef => ({ key: `campaign:${id}:budget:${c}`, type: 'LIABILITY', ownerType: 'campaign', ownerId: id }),
};

export type Leg = { account: AccountRef; amountMinor: bigint };

export type PostInput = {
  idempotencyKey: string;
  kind: string;
  currency: string;
  memo?: string;
  refType?: string;
  refId?: string;
  debit: Leg[];
  credit: Leg[];
};

/**
 * Double-entry ledger. Records what FAITH owes and is owed; it is not a wallet, and funds sit
 * with licensed payment partners. The database independently rejects unbalanced transactions
 * and any edit to a posted entry.
 */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async post(tx: Tx, input: PostInput) {
    const seen = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (seen) return seen;

    const debit = input.debit.filter((l) => l.amountMinor !== 0n);
    const credit = input.credit.filter((l) => l.amountMinor !== 0n);
    const sum = (legs: Leg[]) => legs.reduce((a, l) => a + l.amountMinor, 0n);
    for (const l of [...debit, ...credit]) {
      if (l.amountMinor < 0n) throw new Error(`negative ledger leg on ${l.account.key}`);
    }
    if (sum(debit) !== sum(credit)) {
      throw new Error(`unbalanced ledger post ${input.kind}: ${sum(debit)} != ${sum(credit)}`);
    }
    if (debit.length === 0) return null;

    const transaction = await tx.ledgerTransaction.create({
      data: {
        idempotencyKey: input.idempotencyKey, kind: input.kind, currency: input.currency,
        memo: input.memo, refType: input.refType, refId: input.refId,
      },
    });
    // Three queries however many legs there are. Accounts go in one fixed order, so two payments
    // that open the same new accounts at the same moment wait for each other instead of deadlocking.
    const refs = new Map([...debit, ...credit].map((l) => [l.account.key, l.account]));
    const keys = [...refs.keys()].sort();
    const existing = await tx.ledgerAccount.findMany({ where: { key: { in: keys } }, select: { id: true, key: true } });
    const ids = new Map(existing.map((a) => [a.key, a.id]));
    const absent = keys.filter((k) => !ids.has(k));
    if (absent.length) {
      await tx.ledgerAccount.createMany({ data: absent.map((k) => ({ ...refs.get(k)!, currency: input.currency })), skipDuplicates: true });
      for (const a of await tx.ledgerAccount.findMany({ where: { key: { in: absent } }, select: { id: true, key: true } })) ids.set(a.key, a.id);
    }
    const entry = (direction: 'DEBIT' | 'CREDIT') => (l: Leg) => ({ transactionId: transaction.id, accountId: ids.get(l.account.key)!, direction, amountMinor: l.amountMinor });
    await tx.ledgerEntry.createMany({ data: [...debit.map(entry('DEBIT')), ...credit.map(entry('CREDIT'))] });
    return transaction;
  }

  /** Signed balance in the account's natural direction. */
  async balance(key: string, tx?: Tx): Promise<bigint> {
    const db = tx ?? this.prisma.db;
    const account = await db.ledgerAccount.findUnique({ where: { key } });
    if (!account) return 0n;
    return this.balanceOf(account.id, account.type, tx);
  }

  private async balanceOf(accountId: string, type: LedgerAccountType, tx?: Tx): Promise<bigint> {
    const groups = await (tx ?? this.prisma.db).ledgerEntry.groupBy({
      by: ['direction'],
      where: { accountId },
      _sum: { amountMinor: true },
    });
    const of = (d: string) => groups.find((g) => g.direction === d)?._sum.amountMinor ?? 0n;
    const debitNormal = type === 'ASSET' || type === 'EXPENSE';
    return debitNormal ? of('DEBIT') - of('CREDIT') : of('CREDIT') - of('DEBIT');
  }

  /** All balances a user or store holds, for earnings pages and payouts. */
  async balancesFor(ownerType: string, ownerIds: string[]) {
    if (ownerIds.length === 0) return [];
    return this.balancesWhere({ ownerType, ownerId: { in: ownerIds } });
  }

  /** Balances of every account that matches, added up by the database in one query. */
  async balancesWhere(where: Prisma.LedgerAccountWhereInput) {
    const [accounts, sums] = await Promise.all([
      this.prisma.db.ledgerAccount.findMany({ where, orderBy: { key: 'asc' } }),
      this.prisma.db.ledgerEntry.groupBy({ by: ['accountId', 'direction'], where: { account: where }, _sum: { amountMinor: true } }),
    ]);
    const sum = new Map(sums.map((s) => [`${s.accountId}:${s.direction}`, s._sum.amountMinor ?? 0n]));
    return accounts.map((a) => {
      const net = (sum.get(`${a.id}:DEBIT`) ?? 0n) - (sum.get(`${a.id}:CREDIT`) ?? 0n);
      return { key: a.key, ownerId: a.ownerId, currency: a.currency, balanceMinor: a.type === 'ASSET' || a.type === 'EXPENSE' ? net : -net };
    });
  }

  /** Trial balance per currency. Debits equal credits, or something is badly wrong. */
  async trialBalance() {
    const rows = await this.prisma.db.$queryRaw<{ currency: string; debit: bigint; credit: bigint }[]>`
      SELECT a."currency",
             COALESCE(SUM(e."amountMinor") FILTER (WHERE e."direction" = 'DEBIT'), 0)::bigint AS debit,
             COALESCE(SUM(e."amountMinor") FILTER (WHERE e."direction" = 'CREDIT'), 0)::bigint AS credit
      FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId"
      GROUP BY a."currency" ORDER BY a."currency"`;
    return rows.map((r) => ({ ...r, balanced: r.debit === r.credit }));
  }
}
