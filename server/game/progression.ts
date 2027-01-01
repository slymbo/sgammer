/**
 * Progression and settlement persistence.
 *
 * `computeRewards` is pure (used when building results). `saveRoundResults` writes the
 * outcome of a finished round in one transaction:
 *   - every player's persistent SGAM balance changes by (final wallet − wallet brought in).
 *     A delta (not an absolute write) keeps a relief grant claimed mid-round intact;
 *   - XP, level, lifetime stats and achievements;
 *   - final rank / wallet of every seat (bulk SQL — a round can have thousands of seats);
 *   - candles rebuilt from the trade log.
 * The round row flips LIVE → ENDED inside the same transaction and the update is guarded on
 * status = LIVE, so results can never be applied twice.
 */
import { buildCandles, aggregateCandles } from '../../shared/candles';
import { levelFromXp } from '../../shared/achievements';
import { Prisma } from '../generated/prisma/client';
import { prisma } from '../db';
import { refillIfBroke } from './refill';
import type { Match } from './match';
import type { Participant } from './participant';
import { objectives } from './views';

const WHALE_BUY = 5_000n * 1_000_000n;
const BIG_WIN = 1_000n * 1_000_000n;
const CHUNK = 500;

export function computeRewards(m: Match, p: Participant, rank: number): { xp: number; achievements: string[] } {
  const value = m.valueOf(p);
  const start = p.wallet.startingSgam;
  const alive = p.status === 'ALIVE';
  const n = m.competitors.length;
  const pnlPct = start > 0n ? Number(((value - start) * 10_000n) / start) / 10_000 : 0;
  const topPct = n > 0 ? rank / n : 1;

  const a: string[] = ['FIRST_MATCH'];
  if (alive) a.push('SURVIVOR');
  if (rank === 1) a.push('WINNER');
  if (value >= start * 2n) a.push('DOUBLE_UP');
  if (p.maxBuy >= WHALE_BUY) a.push('WHALE_MOVE');
  if (p.bestTrade >= BIG_WIN) a.push('BIG_WIN');
  if (!p.everSold && p.tradeCount > 0 && value > start) a.push('DIAMOND_HANDS');
  if (p.rugPulled) a.push('RUG_DOCTOR');
  if (p.role === 'SCAMMER' && !p.exposed && value * 2n >= start * 3n) a.push('PERFECT_CRIME');
  if (p.exposedScammer) a.push('SHERLOCK');
  if (!alive) a.push('REKT');
  if (n >= 10 && topPct <= 0.1) a.push('TOP_TEN_PCT');

  const objectivesDone = objectives(m, p).filter((o) => o.done).length;
  // Placement XP scales with the share of the field beaten, so it works for 10 or 10 000 players.
  const xp = 50
    + (alive ? 50 : 0)
    + Math.round((1 - topPct) * 150)
    + (rank === 1 ? 100 : 0)
    + Math.max(0, Math.min(200, Math.round(pnlPct * 100)))
    + objectivesDone * 40
    + a.length * 10;
  return { xp, achievements: a };
}

/** Persist the final state of a finished round. Returns false if it was already saved. */
export async function saveRoundResults(m: Match): Promise<boolean> {
  const res = m.results;
  if (!res || !m.startedAt) return false;
  await m.persist.flush();

  const points = m.market.trades.map((t) => ({ ts: t.ts, priceBefore: t.priceBefore, priceAfter: t.priceAfter, volume: Number(t.sgam) / 1e6, side: t.side }));
  const c1 = buildCandles(points, 1, m.startedAt, res.endedAt, m.market.initialPrice);
  const candleRows = [
    ...c1.map((c) => ({ ...c, interval: 1 })),
    ...aggregateCandles(c1, 15).map((c) => ({ ...c, interval: 15 })),
  ].map((c) => ({ matchId: m.id, interval: c.interval, time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume, trades: c.trades }));

  const rows = new Map(m.finalRankings.map((r) => [r.participantId, r]));
  const seats = [...m.participants.values()];

  return prisma.$transaction(async (tx) => {
    const flipped = await tx.match.updateMany({
      where: { id: m.id, status: 'LIVE' },
      data: {
        status: 'ENDED', endedAt: new Date(res.endedAt), finalPrice: m.market.price, finalMarketCap: m.market.marketCap,
        totalVolume: m.market.volume, winnerName: res.winnerName, settledReserve: BigInt(res.settlement.reserve), playerCount: res.players,
        rugged: res.endReason === 'RUGGED', ruggedBy: res.ruggedBy,
      },
    });
    if (flipped.count !== 1) return false; // already saved (or aborted)

    // Seats + wallets: bulk UPDATE … FROM (VALUES …) in chunks.
    for (let i = 0; i < seats.length; i += CHUNK) {
      const chunk = seats.slice(i, i + CHUNK);
      const pv = chunk.map((p) => {
        const r = rows.get(p.id);
        return Prisma.sql`(${p.id}::text, ${p.status}::text, ${p.role}::text, ${p.exposed}::boolean, ${r?.rank ?? null}::int, ${p.eliminatedAt ? new Date(p.eliminatedAt) : null}::timestamp, ${r?.xpGained ?? 0}::int)`;
      });
      await tx.$executeRaw`UPDATE "MatchParticipant" AS mp SET status = v.status, role = v.role, exposed = v.exposed, rank = v.rank,
        "eliminatedAt" = v.elim, "xpGained" = v.xp
        FROM (VALUES ${Prisma.join(pv)}) AS v(id, status, role, exposed, rank, elim, xp) WHERE mp.id = v.id`;
      const wv = chunk.map((p) => {
        const w = p.wallet;
        return Prisma.sql`(${p.id}, ${w.sgam}::bigint, ${w.coin}::bigint, ${w.costBasis}::bigint, ${w.realizedPnl}::bigint, ${w.totalInvested}::bigint, ${w.gasPaid}::bigint, ${w.feesPaid}::bigint, ${m.valueOf(p)}::bigint)`;
      });
      await tx.$executeRaw`UPDATE "Wallet" AS w SET sgam = v.sgam, coin = v.coin, "costBasis" = v.cb, "realizedPnl" = v.rp, "totalInvested" = v.ti,
        "gasPaid" = v.gas, "feesPaid" = v.fees, "finalValue" = v.fv, "updatedAt" = now()
        FROM (VALUES ${Prisma.join(wv)}) AS v(id, sgam, coin, cb, rp, ti, gas, fees, fv) WHERE w."participantId" = v.id`;
    }
    if (candleRows.length) await tx.candle.createMany({ data: candleRows, skipDuplicates: true });

    for (const p of m.users) {
      const r = rows.get(p.id);
      if (!r || !p.userId) continue;
      const pnl = BigInt(r.pnl);
      // The money you keep: balance += final wallet − wallet brought in.
      const user = await tx.user.update({ where: { id: p.userId }, data: { balance: { increment: pnl }, xp: { increment: r.xpGained } } });
      if (user.balance < 0n) await tx.user.update({ where: { id: p.userId }, data: { balance: 0n } }); // defensive, cannot happen
      // Under 10 SGAM after this coin → a fresh 10,000 SGAM for the next one (refill.ts).
      await refillIfBroke(tx, p.userId);
      await tx.user.update({ where: { id: p.userId }, data: { level: levelFromXp(user.xp) } });
      const stats = await tx.playerStats.upsert({ where: { userId: p.userId }, create: { userId: p.userId }, update: {} });
      await tx.playerStats.update({
        where: { userId: p.userId },
        data: {
          matchesPlayed: { increment: 1 },
          wins: { increment: r.rank === 1 ? 1 : 0 },
          survivals: { increment: p.status === 'ALIVE' ? 1 : 0 },
          eliminations: { increment: p.status === 'ALIVE' ? 0 : 1 },
          totalProfit: { increment: pnl > 0n ? pnl : 0n },
          totalLoss: { increment: pnl < 0n ? -pnl : 0n },
          bestTrade: p.bestTrade > stats.bestTrade ? p.bestTrade : stats.bestTrade,
          worstTrade: p.worstTrade < stats.worstTrade ? p.worstTrade : stats.worstTrade,
          tradesCount: { increment: p.tradeCount },
          volume: { increment: p.volume },
          scammerGames: { increment: p.role === 'SCAMMER' ? 1 : 0 },
          scammerWins: { increment: p.role === 'SCAMMER' && r.achievements.includes('PERFECT_CRIME') ? 1 : 0 },
          detectiveGames: { increment: p.role === 'DETECTIVE' ? 1 : 0 },
          scammersExposed: { increment: p.exposedScammer ? 1 : 0 },
          rugPulls: { increment: p.rugPulled ? 1 : 0 },
        },
      });
      if (r.achievements.length) {
        await tx.achievement.createMany({ data: r.achievements.map((code) => ({ userId: p.userId!, code, matchId: m.id })), skipDuplicates: true });
      }
    }
    return true;
  }, { timeout: 120_000, maxWait: 20_000 });
}
