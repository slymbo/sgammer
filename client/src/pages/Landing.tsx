/** Signed-out landing page: the live round, the pitch and Solana wallet sign-in. */
import { useEffect, useMemo, useState } from 'react';
import { detectWallets, finishSignIn, type WalletOption } from '../lib/wallet';
import { isPhone, prepareConnectLinks, readWalletReturn, takeWalletReturn, clearLinkState, LINK_WALLETS, type LinkWalletId, type WalletReturn } from '../lib/walletLink';
import { api } from '../lib/api';
import { useAuth } from '../state/auth';
import { useT, LanguagePicker } from '../i18n';
import { fmtClock } from '../../../shared/format';
import { Logo, Spinner, useToast, useNow } from '../components/ui';
import { LegalLinks } from '../components/LegalLinks';

interface GameSummary { round: { number: number; status: string; coin: { name: string; symbol: string }; endsAt: number | null; nextRoundAt: number | null; counts: { players: number } } | null }

export default function Landing() {
  const t = useT();
  const { signIn, setUser } = useAuth();
  const toast = useToast();
  const now = useNow(1000);
  const [wallets, setWallets] = useState<WalletOption[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [game, setGame] = useState<GameSummary | null>(null);
  // Wallet extensions inject their providers shortly after page load
  useEffect(() => { setWallets(detectWallets()); const x = setTimeout(() => setWallets(detectWallets()), 600); return () => clearTimeout(x); }, []);
  useEffect(() => { const load = () => api<GameSummary>('/game').then(setGame).catch(() => {}); void load(); const i = setInterval(load, 10_000); return () => clearInterval(i); }, []);
  const installed = wallets.filter((w) => w.provider);
  // Phones: no extensions. Phantom/Solflare connect links open the app and come back here (lib/walletLink.ts).
  const phone = useMemo(isPhone, []);
  const [links, setLinks] = useState<Record<LinkWalletId, string> | null>(null);
  const [pending, setPending] = useState<{ wallet: string; address: string; href: string } | null>(null);
  const useLinks = phone && installed.length === 0;
  // Only after this load's possible wallet answer has been read: new links mean new keys,
  // which would make the answer unreadable.
  const [checked, setChecked] = useState(false);
  useEffect(() => { if (checked && useLinks && !pending && !links) setLinks(prepareConnectLinks()); }, [checked, useLinks, pending, links]);

  const onReturn = async (r: WalletReturn | null) => {
    if (!r) return;
    if (r.step === 'sign') { setPending({ wallet: r.wallet, address: r.address, href: r.href }); return; }
    setPending(null);
    setLinks(null); // fresh keys for a retry
    if (r.step === 'failed') { toast(t('landing.phoneFailed', { wallet: r.wallet || 'Wallet' }), 'bad'); return; }
    setBusy(r.wallet);
    try { setUser(await finishSignIn(r.address, r.nonce, r.signature)); }
    catch (e) { toast((e as Error).message, 'bad'); }
    finally { setBusy(null); }
  };
  // This page load may be the wallet's answer; or the answer arrives in this tab when it is shown again.
  useEffect(() => {
    void readWalletReturn().then(onReturn).finally(() => setChecked(true));
    const onShow = () => { if (takeWalletReturn()) void readWalletReturn().then(onReturn); };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('focus', onShow);
    onShow();
    return () => { document.removeEventListener('visibilitychange', onShow); window.removeEventListener('focus', onShow); };
  }, []);
  const r = game?.round;

  const go = async (w: WalletOption) => {
    setBusy(w.id);
    try { await signIn(w); } catch (e) { toast((e as Error).message.includes('User rejected') ? t('landing.rejected') : (e as Error).message, 'bad'); }
    finally { setBusy(null); }
  };

  return (
    <div className="relative min-h-full overflow-hidden bg-grid">
      <div className="absolute end-4 top-4 z-10"><LanguagePicker /></div>
      <div className="pointer-events-none absolute -start-40 top-20 h-96 w-96 rounded-full bg-up/10 blur-3xl" />
      <div className="pointer-events-none absolute -end-40 bottom-0 h-96 w-96 rounded-full bg-down/10 blur-3xl" />
      <div className="relative mx-auto flex min-h-full max-w-5xl flex-col items-center justify-center gap-7 px-4 py-16 text-center">
        <Logo size="lg" />
        <div className="text-2xl font-black tracking-[0.2em] text-down glow-down md:text-4xl">{t('landing.slogan')}</div>
        <p className="max-w-2xl text-muted md:text-lg">{t('landing.pitch')}</p>

        {r && (
          <div className="panel flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 py-2 text-sm" data-testid="live-round">
            <span className="chip bg-down/20 text-down">● LIVE</span>
            <span>{t('top.round', { n: r.number })}</span>
            <b>{r.coin.name} <span className="text-up" dir="ltr">${r.coin.symbol}</span></b>
            <span className="text-muted">{t('landing.traders', { n: r.counts.players })}</span>
            <span className="num">{r.status === 'LIVE' ? fmtClock((r.endsAt ?? now) - now) : `${t('top.nextIn')} ${fmtClock((r.nextRoundAt ?? now) - now)}`}</span>
          </div>
        )}

        <div className="panel w-full max-w-md p-5">
          <div className="panel-title mb-3">{t('landing.signIn')}</div>
          <div className="grid gap-2">
            {useLinks && links && (Object.keys(LINK_WALLETS) as LinkWalletId[]).map((id) => (
              // Same window, no target: the wallet app opens and sends the player back to this tab.
              <a key={id} className="btn btn-up w-full py-3 text-base" href={links[id]} data-testid={`link-${id}`}>
                {busy === LINK_WALLETS[id].name ? <Spinner /> : null} {t('landing.connect', { wallet: LINK_WALLETS[id].name })}
              </a>
            ))}
            {useLinks && <p className="text-xs text-muted">{t('landing.phoneHint')}</p>}
            {!useLinks && wallets.map((w) => w.provider ? (
              <button key={w.id} className="btn btn-up w-full py-3 text-base" disabled={!!busy} onClick={() => go(w)}>
                {busy === w.id ? <Spinner /> : null} {t('landing.connect', { wallet: w.name })}
              </button>
            ) : (
              <a key={w.id} className="btn btn-ghost w-full" href={w.installUrl} target="_blank" rel="noreferrer">{t('landing.install', { wallet: w.name })} ↗</a>
            ))}
          </div>
          {installed.length === 0 && !useLinks && <p className="mt-3 text-xs text-warn">{t('landing.noWallet')}</p>}
          <p className="mt-3 text-[11px] leading-relaxed text-muted">{t('landing.safe')}</p>
        </div>

        <div className="grid w-full gap-3 text-start sm:grid-cols-3">
          {[['🪙', 'f1'], ['💰', 'f2'], ['🕵️', 'f3']].map(([i, k]) => (
            <div key={k} className="panel p-4"><div className="text-2xl">{i}</div><div className="mt-1 font-bold">{t(`landing.${k}.title`)}</div><div className="text-sm text-muted">{t(`landing.${k}.body`)}</div></div>
          ))}
        </div>
        {pending && (
          <div className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-panel p-5 shadow-2xl" role="dialog" data-testid="phone-sign">
            <div className="mx-auto max-w-md text-start">
              <div className="font-black">{t('landing.phoneSignTitle', { wallet: pending.wallet })}</div>
              <div className="num mt-1 text-xs text-muted" dir="ltr">{pending.address.slice(0, 4)}…{pending.address.slice(-4)}</div>
              <ol className="mt-2 list-inside list-decimal text-sm text-muted">
                <li className="text-up">{t('landing.phoneStep1')}</li>
                <li>{t('landing.phoneStep2')}</li>
              </ol>
              <a className="btn btn-up mt-3 w-full py-3 text-base" href={pending.href}>{t('landing.phoneSignButton', { wallet: pending.wallet })}</a>
              <button className="btn btn-ghost mt-2 w-full" onClick={() => { clearLinkState(); setPending(null); setLinks(null); }}>{t('landing.cancel')}</button>
            </div>
          </div>
        )}
        <footer className="text-center text-xs text-muted">{t('footer.disclaimer')}<LegalLinks className="mt-2" /></footer>
      </div>
    </div>
  );
}
