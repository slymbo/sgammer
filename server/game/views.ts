/**
 * Views — convert authoritative server state into what a viewer may see.
 *
 * This is where hidden information is enforced:
 *  - The public tick (same for everyone, serialised once) never contains an unexposed role.
 *  - A player's own role, abilities, investigations and fellow scammers only travel in
 *    their private `MyState`.
 *  - Rug-pull trades are shown as ordinary sells while the round is live.
 */
import type {
  AbilityId, AbilityState, MarketWire, MyState, Objective, PlayerPublic, RankingRow, Reason, Role, TradeWire,
} from '../../shared/types';
import type { Trade } from '../engine/market';
import type { Match } from './match';
import { Participant, shortAddress } from './participant';
import { ABILITIES, RUG_MIN_SHARE } from './abilities';

const s = (v: bigint) => v.toString();

export function tradeWire(m: Match, t: Trade): TradeWire {
  const actor = m.participants.get(t.actorId);
  const hideRug = t.kind === 'RUG' && m.status === 'LIVE';
  // A bundle wallet is anonymous on the public tape: nobody sees whose bundle it is.
  if (t.alias) return { ...wireOf(t, `alias:${t.alias}`, t.alias), kind: 'BUNDLE' };
  return {
    seq: t.seq, ts: t.ts, side: t.side, actorId: t.actorId, actorName: actor?.name ?? '?',
    kind: hideRug ? 'MANUAL' : t.kind, sgam: s(t.sgam), coin: s(t.coin), fee: s(t.fee),
    priceBefore: t.priceBefore, priceAfter: t.priceAfter,
  };
}

function wireOf(t: Trade, actorId: string, actorName: string): TradeWire {
  return {
    seq: t.seq, ts: t.ts, side: t.side, actorId, actorName, kind: t.kind, sgam: s(t.sgam), coin: s(t.coin), fee: s(t.fee),
    priceBefore: t.priceBefore, priceAfter: t.priceAfter,
  };
}

/** The owner's own copy of a trade: their id (chart circles, history) and the bundle wallet's name. */
export function ownTradeWire(m: Match, t: Trade): TradeWire {
  return t.alias ? wireOf(t, t.actorId, `📦 ${t.alias}`) : tradeWire(m, t);
}

export function marketWire(m: Match): MarketWire {
  const mk = m.market, st = mk.state;
  const ind = mk.indicators();
  return {
    coin: m.coin, price: mk.price, initialPrice: mk.initialPrice,
    virtualSgam: s(st.virtualSgam), virtualCoin: s(st.virtualCoin), realSgam: s(st.realSgam), realCoin: s(st.realCoin),
    circulating: s(mk.circulating), totalSupply: s(m.curve.totalSupply), curveSupply: s(m.curve.curveSupply),
    marketCap: s(mk.marketCap), feesCollected: s(st.feesCollected), feeBps: m.curve.feeBps, volume: s(mk.volume),
    buys: mk.buys, sells: mk.sells, high: mk.matchHigh, low: mk.matchLow, change60s: ind.change60s, buyPressure: ind.buyPressure,
  };
}

/** Role visible to everyone: exposed players during the round, everybody once it is over. */
export function publicRole(m: Match, target: Participant): Role | null {
  if (m.status === 'ENDED' || m.status === 'ABORTED') return target.role;
  return target.exposed ? target.role : null;
}

export function playerPublic(m: Match, p: Participant): PlayerPublic {
  const value = m.valueOf(p);
  return {
    id: p.id, name: p.name, kind: p.kind, personality: p.personality, level: p.level, color: p.color, avatar: p.avatar ?? null, wallet: shortAddress(p.walletAddress),
    status: p.status, value: s(value), pnl: s(value - p.wallet.startingSgam), pnlPct: m.pnlPct(p), rank: m.rank(p),
    role: publicRole(m, p), exposed: p.exposed, supplyShare: m.publicShare(p),
  };
}

/** Top of the live ranking — identical for every viewer. */
export function publicPlayers(m: Match): PlayerPublic[] {
  return m.top.map((p) => playerPublic(m, p));
}

/** Whether `p` can use ability `id` right now, and why not. Same rules for humans, agents and bots. */
export function abilityState(m: Match, p: Participant, id: AbilityId, now = Date.now()): AbilityState {
  const def = ABILITIES[id];
  const used = p.uses[id] ?? 0;
  const cd = p.cooldowns[id] ?? 0;
  let reason: Reason | null = null;
  if (m.status !== 'LIVE') reason = { code: 'notLive' };
  else if (p.status !== 'ALIVE') reason = { code: 'eliminated' };
  else if (!def.roles.includes(p.role)) reason = { code: 'notYourRole' };
  else if (p.exposed) reason = { code: 'exposed' };
  else if (def.maxUses !== null && used >= def.maxUses) reason = { code: 'noUses' };
  else if (cd > now) reason = { code: 'cooldown', n: Math.ceil((cd - now) / 1000) };
  else if (def.cost > 0 && p.wallet.sgam < BigInt(def.cost) * 1_000_000n) reason = { code: 'needsSgam', n: def.cost };
  else if (def.unlockAtFrac && m.elapsedFrac(now) < def.unlockAtFrac) reason = { code: 'unlocksAt', n: Math.round(def.unlockAtFrac * 100) };
  else if (id === 'RUG_PULL' && m.supplyShare(p) < RUG_MIN_SHARE) reason = { code: 'needsShare', n: RUG_MIN_SHARE * 100 };
  return {
    id, cost: def.cost, cooldownUntil: cd, usesLeft: def.maxUses === null ? null : def.maxUses - used,
    available: reason === null, reason, needsTarget: def.needsTarget,
  };
}

/** Role objectives. Text is translated on the client (`objective.<id>`). */
export function objectives(m: Match, p: Participant): Objective[] {
  const value = m.valueOf(p);
  const start = p.wallet.startingSgam;
  const ended = m.status === 'ENDED';
  const alive = p.status === 'ALIVE';
  const survive: Objective = { id: 'survive', done: ended && alive };
  switch (p.role) {
    case 'SCAMMER':
      return [
        { id: 'scam150', done: value * 2n >= start * 3n },
        { id: 'unexposed', done: !p.exposed },
        { id: 'rug', done: p.rugPulled },
      ];
    case 'DETECTIVE':
      return [{ id: 'expose', done: p.exposedScammer }, { id: 'factcheck', done: p.factCheckedFake }, survive];
    default:
      return [survive, { id: 'profit', done: value > start }];
  }
}

export function myState(m: Match, p: Participant): MyState {
  const coinValue = m.market.valueOf(p.wallet.coin);
  const w = p.wallet;
  return {
    participantId: p.id, role: p.role, status: p.status, rank: m.rank(p),
    wallet: {
      sgam: s(w.sgam), coin: s(w.coin), value: s(w.sgam + coinValue), costBasis: s(w.costBasis), realizedPnl: s(w.realizedPnl),
      unrealizedPnl: s(coinValue - w.costBasis), totalInvested: s(w.totalInvested), startingSgam: s(w.startingSgam),
      gasPaid: s(w.gasPaid), feesPaid: s(w.feesPaid),
    },
    abilities: (Object.keys(ABILITIES) as AbilityId[]).filter((id) => ABILITIES[id].roles.includes(p.role)).map((id) => abilityState(m, p, id)),
    fellowScammers: p.role === 'SCAMMER' ? m.competitors.filter((o) => o.role === 'SCAMMER' && o.id !== p.id).slice(0, 50).map((o) => ({ id: o.id, name: o.name })) : [],
    investigations: p.investigations,
    objectives: objectives(m, p),
    accusedIds: [...p.accused],
    trades: p.trades,
    bundle: p.bundle ? { wallets: p.bundle.aliases.length, coin: s(p.bundle.coin), value: s(m.market.valueOf(p.bundle.coin)), dumped: p.bundle.dumped } : null,
  };
}

/** Final standings, in the order of the live ranking (% gain on the wallet brought in). */
export function rankings(m: Match): RankingRow[] {
  return [...m.competitors].sort((a, b) => m.rank(a) - m.rank(b)).map((p, i) => {
    const v = m.valueOf(p);
    const start = p.wallet.startingSgam;
    return {
      participantId: p.id, userId: p.userId, name: p.name, rank: i + 1, kind: p.kind, personality: p.personality, role: p.role, status: p.status,
      startValue: s(start), finalValue: s(v), pnl: s(v - start), pnlPct: m.pnlPct(p),
      trades: p.tradeCount, bestTrade: s(p.bestTrade), worstTrade: s(p.worstTrade), eliminatedAt: p.eliminatedAt,
      exposed: p.exposed, xpGained: 0, achievements: [],
    };
  });
}
