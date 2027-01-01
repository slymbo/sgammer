/**
 * Write-behind persistence for a live round.
 *
 * The in-memory Market is the authority during play (trades are atomic there).
 * Every trade / event / chat line / market snapshot is appended to a queue and
 * flushed to PostgreSQL every second in batches, ordered by seq, so the full
 * history (and therefore every candle) can be reconstructed from the DB.
 */
import { Prisma } from '../generated/prisma/client';
import { prisma } from '../db';
import type { Trade } from '../engine/market';
import type { CurveState } from '../../shared/curve';
import type { Participant } from './participant';

/** What a Match needs from persistence. Tests inject a no-op implementation. */
export interface PersistenceSink {
  start(): void;
  stop(): void;
  /** seat created (bot at open, player on join) — always written before that seat's trades */
  participant(p: Participant): void;
  trade(t: Trade): void;
  event(type: string, title: string, body: string, ts: number, participantId?: string | null, data?: unknown): void;
  chatMsg(participantId: string, scope: string, text: string, ts: number): void;
  snapshot(s: CurveState, price: number, ts: number): void;
  flush(): Promise<void>;
}

/** Discards everything — used by simulations and unit tests. */
export class NullPersistence implements PersistenceSink {
  start() {} stop() {} participant() {} trade() {} event() {} chatMsg() {} snapshot() {}
  flush() { return Promise.resolve(); }
}

export class MatchPersistence implements PersistenceSink {
  private seats: Prisma.MatchParticipantCreateManyInput[] = [];
  private wallets: Prisma.WalletCreateManyInput[] = [];
  private trades: Prisma.TradeCreateManyInput[] = [];
  private events: Prisma.MatchEventCreateManyInput[] = [];
  private chat: Prisma.ChatMessageCreateManyInput[] = [];
  private snapshots: Prisma.MarketSnapshotCreateManyInput[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> = Promise.resolve();
  private failures = 0;

  constructor(readonly matchId: string) {}

  start() {
    if (!this.timer) this.timer = setInterval(() => { void this.flush(); }, 1000);
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  participant(p: Participant) {
    this.seats.push({
      id: p.id, matchId: this.matchId, userId: p.userId, isBot: p.isBot, kind: p.kind,
      personality: p.npcRole ? `NPC_${p.npcRole}` : p.personality, name: p.name, role: p.role, status: p.status,
    });
    this.wallets.push({ participantId: p.id, startingSgam: p.wallet.startingSgam, sgam: p.wallet.startingSgam, coin: 0n });
  }

  trade(t: Trade) {
    this.trades.push({
      matchId: this.matchId, seq: t.seq, participantId: t.actorId, side: t.side, kind: t.kind,
      sgam: t.sgam, coin: t.coin, fee: t.fee, priceBefore: t.priceBefore, priceAfter: t.priceAfter,
      realizedPnl: t.realizedPnl, ts: new Date(t.ts),
    });
  }

  event(type: string, title: string, body: string, ts: number, participantId?: string | null, data?: unknown) {
    this.events.push({
      matchId: this.matchId, type, title, body, ts: new Date(ts), participantId: participantId ?? null,
      data: data === undefined ? Prisma.JsonNull : (JSON.parse(JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) as Prisma.InputJsonValue),
    });
  }

  chatMsg(participantId: string, scope: string, text: string, ts: number) {
    this.chat.push({ matchId: this.matchId, participantId, scope, text, ts: new Date(ts) });
  }

  snapshot(s: CurveState, price: number, ts: number) {
    this.snapshots.push({
      matchId: this.matchId, ts: new Date(ts), price, virtualSgam: s.virtualSgam, virtualCoin: s.virtualCoin,
      realSgam: s.realSgam, realCoin: s.realCoin, feesCollected: s.feesCollected,
    });
  }

  /** Serialised: a flush never overlaps the previous one. */
  flush(): Promise<void> {
    this.flushing = this.flushing.then(() => this.doFlush()).catch((e) => {
      this.failures++;
      console.error(`[persist ${this.matchId}] flush failed (${this.failures})`, e?.message ?? e);
    });
    return this.flushing;
  }

  private async doFlush() {
    const seats = this.seats.splice(0), wallets = this.wallets.splice(0);
    const trades = this.trades.splice(0), events = this.events.splice(0), chat = this.chat.splice(0), snaps = this.snapshots.splice(0);
    if (!seats.length && !trades.length && !events.length && !chat.length && !snaps.length) return;
    try {
      // Seats first, in the same transaction, so a trade row never references a missing participant.
      await prisma.$transaction([
        ...(seats.length ? [prisma.matchParticipant.createMany({ data: seats, skipDuplicates: true }), prisma.wallet.createMany({ data: wallets, skipDuplicates: true })] : []),
        ...(trades.length ? [prisma.trade.createMany({ data: trades, skipDuplicates: true })] : []),
        ...(events.length ? [prisma.matchEvent.createMany({ data: events })] : []),
        ...(chat.length ? [prisma.chatMessage.createMany({ data: chat })] : []),
        ...(snaps.length ? [prisma.marketSnapshot.createMany({ data: snaps })] : []),
      ]);
    } catch (e) {
      // put them back (front) so the next flush retries in order
      this.seats.unshift(...seats); this.wallets.unshift(...wallets);
      this.trades.unshift(...trades); this.events.unshift(...events); this.chat.unshift(...chat); this.snapshots.unshift(...snaps);
      throw e;
    }
  }
}
