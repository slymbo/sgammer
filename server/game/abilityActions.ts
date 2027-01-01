/**
 * Role abilities. Every ability is validated by `abilityState` (role, cooldown, uses,
 * cost, unlock time) before it runs — the same rules apply to humans and AI.
 * Abilities never set prices: they publish news, change AI appetite, or place real
 * orders through the bonding curve.
 */
import type { AbilityId, Ack, Investigation } from '../../shared/types';
import { ABILITIES, SCAM_HEADLINES, headline } from './abilities';
import { abilityState } from './views';
import { debitSgam, creditSgam } from '../engine/wallet';
import type { Match } from './match';
import type { Participant } from './participant';

/** whole SGAM / coin for feed params (display only) */
const whole = (v: bigint) => Math.round(Number(v) / 1e6);

export function useAbility(m: Match, p: Participant, id: AbilityId, arg?: string): Ack<unknown> {
  const def = ABILITIES[id];
  if (!def) return { ok: false, error: 'INVALID_REQUEST' };
  const now = Date.now();
  const st = abilityState(m, p, id, now);
  if (!st.available) return { ok: false, error: 'ABILITY_UNAVAILABLE', params: { reason: st.reason?.code ?? '', n: st.reason?.n ?? 0 } };

  const run = HANDLERS[id];
  const res = run(m, p, arg, now);
  if (!res.ok) return res; // nothing charged when the action itself is invalid

  if (def.cost > 0) { const paid = debitSgam(p.wallet, BigInt(def.cost) * 1_000_000n); p.wallet.transfersNet -= paid; m.abilityBurned += paid; }
  p.uses[id] = (p.uses[id] ?? 0) + 1;
  if (def.cooldownMs) p.cooldowns[id] = now + def.cooldownMs;
  m.persist.event('ABILITY', id, arg ?? '', now, p.id);
  m.markDirty(p.id);
  return res;
}

type Handler = (m: Match, p: Participant, arg: string | undefined, now: number) => Ack<unknown>;

const HANDLERS: Record<AbilityId, Handler> = {
  FAKE_NEWS(m, p, arg, now) {
    const [toneArg, idxArg] = (arg ?? 'bullish').split(':');
    const tone = toneArg === 'bearish' ? 'bearish' : 'bullish';
    const list = SCAM_HEADLINES[tone];
    const idx = Number.isInteger(Number(idxArg)) && Number(idxArg) >= 0 && Number(idxArg) < list.length ? Number(idxArg) : m.rng.int(0, list.length - 1);
    m.publishNews(headline(list[idx], m.coin.symbol), tone === 'bullish' ? 1 : -1, true, now, p.id);
    p.lastScamActionAt = now;
    return { ok: true };
  },

  SHILL_RAID(m, p, _arg, now) {
    m.addEffect('SHILL_RAID', now);
    m.pushFeed('EVENT', 'shill', { symbol: m.coin.symbol }, 'warn');
    p.lastScamActionAt = now;
    return { ok: true };
  },

  RUG_PULL(m, p, _arg, now) {
    if (p.wallet.coin <= 0n) return { ok: false, error: 'NOTHING_TO_DUMP' };
    const r = m.execTrade(p, 'sell', p.wallet.coin, 0n, 'RUG', 0); // fee-free dump
    if (!r.ok) return { ok: false, error: r.error };
    m.addEffect('RUG_PULL', now);
    m.lastRug = { by: p.id, at: now };
    m.rugPulls++;
    p.rugPulled = true;
    p.lastScamActionAt = now;
    m.pushFeed('EVENT', 'rug', { coin: whole(r.trade.coin), sgam: whole(r.trade.sgam), symbol: m.coin.symbol }, 'bad');
    m.alert('RUG', { symbol: m.coin.symbol, sgam: whole(r.trade.sgam) });
    return { ok: true, data: { sgam: r.trade.sgam.toString() } };
  },

  INVESTIGATE(m, p, arg, now) {
    const t = arg ? m.participants.get(arg) : undefined;
    if (!t || t.isNpc || t.id === p.id) return { ok: false, error: 'PICK_ANOTHER_PLAYER' };
    const share = m.supplyShare(t);
    const recentTrades = t.trades.filter((x) => x.ts > now - 60_000).length;
    const usedTools = t.role === 'SCAMMER' && t.lastScamActionAt > now - 90_000;
    const frontRan = [...m.news.values()].some((n) => n.ts > now - 90_000 && t.trades.some((x) => x.side === 'buy' && x.ts < n.ts && x.ts > n.ts - 10_000));
    const details: Investigation['details'] = [
      { key: 'share', params: { pct: Number((share * 100).toFixed(1)) } },
      { key: 'trades', params: { n: recentTrades } },
    ];
    if (frontRan) details.push({ key: 'frontRan', params: {} });
    if (usedTools) details.push({ key: 'usedTools', params: {} });
    if (share >= 0.15) details.push({ key: 'concentration', params: {} });
    const inv: Investigation = { ts: now, targetId: t.id, targetName: t.name, verdict: usedTools || share >= 0.15 ? 'SUSPICIOUS' : 'CLEAN', details };
    p.investigations.push(inv);
    return { ok: true, data: inv };
  },

  FACT_CHECK(m, p, arg) {
    const n = arg ? m.news.get(arg) : undefined;
    if (!n) return { ok: false, error: 'UNKNOWN_HEADLINE' };
    if (n.factCheck) return { ok: false, error: 'ALREADY_CHECKED' };
    n.factCheck = n.fake ? 'FAKE' : 'REAL';
    const item = m.feed.find((f) => f.id === n.feedId);
    if (item) { item.factCheck = n.factCheck; m.updateFeed(item); }
    m.pushFeed('SYSTEM', n.fake ? 'factFake' : 'factReal', { headline: n.headline }, n.fake ? 'warn' : 'info');
    if (n.fake) { p.factCheckedFake = true; m.alert('FAKE_NEWS', { headline: n.headline }); }
    return { ok: true, data: { verdict: n.factCheck } };
  },

  ACCUSE(m, p, arg) {
    const t = arg ? m.participants.get(arg) : undefined;
    if (!t || t.isNpc || t.id === p.id) return { ok: false, error: 'PICK_ANOTHER_PLAYER' };
    if (t.status !== 'ALIVE') return { ok: false, error: 'TARGET_OUT' };
    if (t.exposed) return { ok: false, error: 'ALREADY_EXPOSED' };
    if (p.accused.has(t.id)) return { ok: false, error: 'ALREADY_ACCUSED' };
    const bondBps = p.role === 'DETECTIVE' ? 250n : 500n;
    const bond = (m.valueOf(p) * bondBps) / 10_000n;
    if (p.wallet.sgam < bond) return { ok: false, error: 'BOND_TOO_LOW', params: { bond: whole(bond) } };
    p.accused.add(t.id);

    if (t.role === 'SCAMMER') {
      // Correct: expose and seize 25% of their SGAM and coin (wallet-to-wallet, curve untouched).
      t.exposed = true;
      const fineSgam = t.wallet.sgam / 4n;
      const fineCoin = t.wallet.coin / 4n;
      const basisMoved = t.wallet.coin > 0n ? (t.wallet.costBasis * fineCoin) / t.wallet.coin : 0n;
      const seizedValue = fineSgam + m.market.valueOf(fineCoin);
      t.wallet.sgam -= fineSgam; t.wallet.coin -= fineCoin; t.wallet.costBasis -= basisMoved; t.wallet.transfersNet -= seizedValue;
      p.wallet.sgam += fineSgam; p.wallet.coin += fineCoin; p.wallet.transfersNet += seizedValue;
      p.exposedScammer = true;
      m.scammersExposed++;
      m.pushFeed('EXPOSE', 'exposed', { by: p.name, target: t.name, bounty: whole(seizedValue) }, 'good');
      m.alert('SCAM', { target: t.name, by: p.name });
      m.markDirty(t.id);
      return { ok: true, data: { correct: true, bounty: seizedValue.toString() } };
    }
    // Wrong: bond goes to the falsely accused.
    debitSgam(p.wallet, bond); creditSgam(t.wallet, bond);
    p.wallet.transfersNet -= bond; t.wallet.transfersNet += bond;
    m.pushFeed('ACCUSE', 'falseAccuse', { by: p.name, target: t.name, bond: whole(bond) }, 'warn');
    m.markDirty(t.id);
    return { ok: true, data: { correct: false, bond: bond.toString() } };
  },
};
