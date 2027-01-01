/**
 * The break after a coin is finished: "$COIN IS FINISHED", then the results. The player chooses
 * Play again (joins the next coin when it opens) or Home. Nobody is put into a new coin without asking.
 * Shows:
 * winner, your placement and P&L (already in your balance), XP, achievements, the
 * settlement, and the top of the table with every role revealed.
 */
import clsx from 'clsx';
import { toNum, units } from '../../../shared/units';
import { fmtPrice, fmtCompact, fmtClock } from '../../../shared/format';
import { ACHIEVEMENTS } from '../../../shared/achievements';
import type { RoundResults } from '../../../shared/types';
import { useT } from '../i18n';
import { TraderName } from './TraderName';
import { useRules } from '../lib/rules';
import { Modal, Money, Pnl, RoleBadge, useNow } from './ui';

export function Results({ number, results, nextRoundAt, offset, onClose, onPlayAgain, onHome, waiting }: {
  number: number; results: RoundResults; nextRoundAt: number | null; offset: number;
  onClose(): void; onPlayAgain(): void; onHome(): void;
  /** the player chose Play again and is waiting for the next coin */
  waiting: boolean;
}) {
  const t = useT();
  const rules = useRules();
  const now = useNow(500, offset);
  const mine = results.mine ?? null;
  const won = mine?.rank === 1;
  const s = results.stats;
  const next = nextRoundAt ? Math.max(0, Math.ceil((nextRoundAt - now) / 1000)) : null;
  return (
    <Modal open onClose={onClose} wide>
      <div className="text-center" data-testid="results">
        <div className="text-2xl font-black tracking-wide text-warn md:text-4xl" data-testid="finished">{t('res.finished', { symbol: results.coin.symbol })}</div>
        <div className="panel-title mt-1">{t('res.title', { n: number, coin: results.coin.name, symbol: results.coin.symbol })}</div>
        {/* How the coin ended: rugged by its dev (95% of coins) or survived the full round (5%) */}
        <div className={clsx('mx-auto mt-2 w-fit rounded-full px-3 py-1 text-xs font-black', results.endReason === 'RUGGED' ? 'bg-down/20 text-down' : 'bg-up/15 text-up')} data-testid="end-reason">
          {results.endReason === 'RUGGED'
            ? t('res.rugged', { symbol: results.coin.symbol, time: fmtClock(s.durationMs), mcap: fmtCompact(toNum(results.finalMarketCap)) })
            : t('res.survived', { symbol: results.coin.symbol, mcap: fmtCompact(toNum(results.finalMarketCap)) })}
        </div>
        {results.ruggedBy && <RuggedBy name={results.ruggedBy} />}
        <div className={clsx('mt-2 text-3xl font-black md:text-5xl', won ? 'text-up glow-up' : 'text-text')}>{won ? t('res.youWon') : t('res.winner', { name: results.winnerName ?? '—' })}</div>
        {mine && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-4 text-sm">
            <span>{t('res.rank', { rank: mine.rank, n: results.players })}</span>
            <span>{t('res.pnl')}: <b><Money v={toNum(mine.pnl)} /> SGAM</b> <Pnl value={mine.pnlPct} /></span>
            <span className="chip bg-warn/15 text-warn">+{mine.xpGained} XP</span>
            <RoleBadge role={mine.role} />
          </div>
        )}
        {mine && <div className="mt-1 text-xs text-muted">{t('res.kept', { balance: toNum(mine.finalValue) })}</div>}
        {/* broke → the server refills the wallet to 10,000 SGAM at the bell (server/game/refill.ts) */}
        {mine && rules && BigInt(mine.finalValue) < units(rules.minBalance) && <div className="mt-1 text-sm font-bold text-up" data-testid="refill-note">{t('res.refill')}</div>}
        {mine && mine.achievements.length > 0 && (
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {mine.achievements.map((a) => <span key={a} className="chip bg-panel-2 text-text ring-1 ring-line" title={t(`ach.${a}.desc`)}>{ACHIEVEMENTS[a]?.icon} {t(`ach.${a}.name`)}</span>)}
          </div>
        )}
        <div className="mt-3 text-xs text-muted">{t('res.settlement', { reserve: Math.round(toNum(results.settlement.reserve)), holders: results.settlement.holders, symbol: results.coin.symbol })}</div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 text-xs md:grid-cols-4">
        {[[t('res.finalPrice'), fmtPrice(s.finalPrice)], [t('res.peak'), fmtPrice(s.peakPrice)], [t('res.trades'), String(s.totalTrades)], [t('res.volume'), `${fmtCompact(toNum(s.totalVolume))} SGAM`], [t('res.rugs'), String(s.rugPulls)], [t('res.exposed'), String(s.scammersExposed)], [t('res.players'), String(results.players)]].map(([k, v]) => (
          <div key={k} className="rounded-lg bg-black/30 p-2"><div className="text-muted">{k}</div><div className="num font-bold">{v}</div></div>
        ))}
      </div>
      <div className="mt-4 max-h-[40vh] overflow-auto">
        <table className="w-full text-sm">
          <thead className="text-start text-xs text-muted"><tr><th className="w-8 py-1 pe-2 text-start">#</th><th className="pe-2 text-start">{t('res.player')}</th><th className="pe-2 text-start">{t('res.role')}</th><th className="hidden pe-3 text-end sm:table-cell">{t('res.final')}</th><th className="text-end">P&L</th><th className="hidden text-end md:table-cell">{t('res.trades')}</th></tr></thead>
          <tbody>
            {results.rankings.slice(0, 50).map((r) => (
              <tr key={r.participantId} className={clsx('border-t border-line/50', r.participantId === mine?.participantId && 'bg-up/[.06]', r.status === 'ELIMINATED' && 'opacity-60')}>
                <td className="num w-8 py-1.5 pe-2">{r.status === 'ELIMINATED' ? '💀' : r.rank}</td>
                <td className="pe-2 font-semibold"><TraderName name={r.name} />{r.kind === 'BOT' && r.personality && <span className="ms-1 hidden text-xs text-muted sm:inline">{t(`personality.${r.personality}`)}</span>}{r.exposed && <span className="chip ms-1 bg-down/20 text-down">{t('res.exposedTag')}</span>}</td>
                <td className="pe-2"><RoleBadge role={r.role} /></td>
                <td className="num hidden pe-3 text-end sm:table-cell">{fmtCompact(toNum(r.finalValue))}</td>
                <td className="text-end"><Pnl value={r.pnlPct} /></td>
                <td className="num hidden text-end md:table-cell">{r.trades}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
        {waiting
          ? <span className="chip bg-up/10 px-3 py-1.5 text-sm text-up" data-testid="waiting-next">{t('res.waitingNext', { s: next ?? 0 })}</span>
          : <>
              {next !== null && <span className="chip bg-up/10 px-3 py-1.5 text-sm text-up">{t('res.nextIn', { s: next })}</span>}
              <button className="btn btn-up px-6" onClick={onPlayAgain} data-testid="play-again">{t('home.playAgainBtn')}</button>
            </>}
        <button className="btn btn-ghost px-6" onClick={onHome} data-testid="go-home">{t('res.home')}</button>
        <button className="btn btn-ghost px-4 text-muted" onClick={onClose}>{t('common.close')}</button>
      </div>
    </Modal>
  );
}

/**
 * "Got rugged by NAME", the name in red — and a reminder that the name stays red in later rounds
 * (devs come back, see server/game/devs.ts). The name is put into the translated sentence, not
 * concatenated, so word order works in every language.
 */
function RuggedBy({ name }: { name: string }) {
  const t = useT();
  const MARK = '\u0000';
  const [before, after = ''] = t('res.ruggedBy', { dev: MARK }).split(MARK);
  return (
    <div className="mx-auto mt-3 max-w-xl rounded-xl border border-down/40 bg-down/10 px-4 py-3" data-testid="rugged-by">
      <div className="text-xl font-black md:text-2xl">{before}<span className="text-down" dir="ltr">☠ {name}</span>{after}</div>
      <div className="mt-1 text-xs text-muted">{t('res.remember')}</div>
    </div>
  );
}
