/**
 * Phantom and Solflare on phones — sign in from Safari/Chrome without opening the wallet's
 * built-in browser (same approach as the KIERO project; see docs/authentication.md#phones).
 *
 * A phone browser has no wallet extension. Both wallets publish official "universal links":
 * the browser opens the wallet app, the player approves there, and the app sends them back to
 * SGAMMER with the answer encrypted for this page (NaCl box, X25519 keys made here). Two
 * approvals: connect (gives us the address), then sign the sign-in message.
 *
 * Every return loads SGAMMER again — often in a NEW tab — so the exchange state lives in
 * localStorage for at most 10 minutes. Back to the same tab: a new tab opened by the wallet
 * hands the answer over through localStorage and closes itself; the tab the player started
 * from picks it up as soon as it is visible again. If the browser refuses to close the new
 * tab, the sign-in simply continues there.
 *
 * No other server is involved: the links go straight to the wallet app, and the signature is
 * checked by our own /api/auth/verify like any other sign-in. Never a transaction.
 */
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { api } from './api';
import { BASE } from './base';

const STATE_KEY = 'sgammer.walletLink';
const ANSWER_KEY = 'sgammer.walletAnswer';
const STATE_MS = 10 * 60_000;
/** marker in the address the wallet sends the player back to */
const RETURN = 'wallet-return';

export type LinkWalletId = 'phantom' | 'solflare';
export const LINK_WALLETS: Record<LinkWalletId, { id: LinkWalletId; name: string; base: string; keyParam: string }> = {
  phantom: { id: 'phantom', name: 'Phantom', base: 'https://phantom.com/ul/v1', keyParam: 'phantom_encryption_public_key' },
  solflare: { id: 'solflare', name: 'Solflare', base: 'https://solflare.com/ul/v1', keyParam: 'solflare_encryption_public_key' },
};

interface LinkState {
  created: number;
  secret: string;
  publicKey: string;
  step: 'connect' | 'sign';
  wallet?: LinkWalletId;
  walletKey?: string;
  address?: string;
  nonce?: string;
}

/** A phone or tablet: no wallet extensions, wallets are separate apps. */
export function isPhone(): boolean {
  const ua = navigator.userAgent;
  return /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

const readJson = <T,>(key: string): T | null => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; } };
const readState = () => { const s = readJson<LinkState>(STATE_KEY); return s && s.created + STATE_MS > Date.now() ? s : null; };
const writeState = (s: LinkState) => { try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch { /* storage off: the link cannot finish */ } };
export const clearLinkState = () => { try { localStorage.removeItem(STATE_KEY); } catch { /* nothing stored */ } };
const returnUrl = (step: string) => `${location.origin}${BASE}/?${RETURN}=${step}`;

/** The wallet's answer handed to this tab (a query string), set by hand-off or take. */
let handed: string | null = null;

/**
 * Runs before the app renders. In a NEW tab opened by the wallet (nothing before it in this
 * tab's history, and a sign-in waiting in this browser): leave the answer for the tab the
 * player came from and close. Resolves only if this tab is still open after 0.6 s.
 */
export async function handOffWalletReturn(): Promise<void> {
  const search = location.search;
  if (!new URLSearchParams(search).has(RETURN) || history.length > 1 || !readState()) return;
  const at = Date.now();
  try { localStorage.setItem(ANSWER_KEY, JSON.stringify({ at, search })); } catch { return; }
  history.replaceState(history.state, '', location.pathname);
  handed = search;
  window.close();
  await new Promise((r) => setTimeout(r, 600));
  // Still open (the browser refused): take the answer back and finish here.
  if (readJson<{ at: number }>(ANSWER_KEY)?.at === at) { try { localStorage.removeItem(ANSWER_KEY); } catch { /* */ } }
}

/** In the tab the sign-in started from, once visible again: take a waiting answer. */
export function takeWalletReturn(): boolean {
  const waiting = readJson<{ at: number; search: string }>(ANSWER_KEY);
  if (!waiting || document.visibilityState !== 'visible') return false;
  try { localStorage.removeItem(ANSWER_KEY); } catch { /* */ }
  if (typeof waiting.search !== 'string' || waiting.at + STATE_MS < Date.now()) return false;
  handed = waiting.search;
  return true;
}

/**
 * New key pair for this exchange and the connect link for each wallet. Links must exist
 * before the tap: a phone opens an app only for a link the player tapped directly.
 */
export function prepareConnectLinks(): Record<LinkWalletId, string> {
  const keys = nacl.box.keyPair();
  const state: LinkState = { created: Date.now(), secret: bs58.encode(keys.secretKey), publicKey: bs58.encode(keys.publicKey), step: 'connect' };
  writeState(state);
  const link = (w: LinkWalletId) => `${LINK_WALLETS[w].base}/connect?${new URLSearchParams({
    app_url: location.origin + BASE, dapp_encryption_public_key: state.publicKey, redirect_link: returnUrl(`connect-${w}`), cluster: 'mainnet-beta',
  })}`;
  return { phantom: link('phantom'), solflare: link('solflare') };
}

const open = (state: LinkState, walletKey: string, data: string, nonce: string) => {
  const opened = nacl.box.open(bs58.decode(data), bs58.decode(nonce), bs58.decode(walletKey), bs58.decode(state.secret));
  if (!opened) throw new Error('decrypt');
  return JSON.parse(new TextDecoder().decode(opened)) as Record<string, unknown>;
};

export type WalletReturn =
  | { step: 'sign'; wallet: string; address: string; href: string }
  | { step: 'done'; wallet: string; address: string; nonce: string; signature: string }
  | { step: 'failed'; wallet: string };

/**
 * If this page load (or a handed-over answer) is a wallet's answer: read it, clean the address
 * bar and say what comes next. null = not a wallet answer.
 */
export async function readWalletReturn(): Promise<WalletReturn | null> {
  const fromHandOff = handed;
  handed = null;
  const params = new URLSearchParams(fromHandOff ?? location.search);
  const marker = params.get(RETURN);
  if (!marker) return null;
  if (!fromHandOff) history.replaceState(history.state, '', location.pathname);

  const [step, walletId] = marker.split('-') as [string, LinkWalletId];
  const w = LINK_WALLETS[walletId];
  const state = readState();
  const data = params.get('data'), nonce = params.get('nonce');
  if (!w || !state || params.has('errorCode') || !data || !nonce) { clearLinkState(); return { step: 'failed', wallet: w?.name ?? '' }; }
  try {
    if (step === 'connect') {
      const walletKey = params.get(w.keyParam) ?? '';
      const answer = open(state, walletKey, data, nonce);
      if (typeof answer.public_key !== 'string' || typeof answer.session !== 'string') throw new Error('answer');
      const address = answer.public_key;
      // The sign-in challenge names the address, so it is fetched now that we know it.
      const ch = await api<{ nonce: string; message: string }>('/auth/challenge', { body: { address } });
      Object.assign(state, { step: 'sign', wallet: w.id, walletKey, address, nonce: ch.nonce });
      writeState(state);
      const n = nacl.randomBytes(24);
      const payload = JSON.stringify({ message: bs58.encode(new TextEncoder().encode(ch.message)), session: answer.session, display: 'utf8' });
      const sealed = nacl.box(new TextEncoder().encode(payload), n, bs58.decode(walletKey), bs58.decode(state.secret));
      const query = new URLSearchParams({ dapp_encryption_public_key: state.publicKey, nonce: bs58.encode(n), redirect_link: returnUrl(`sign-${w.id}`), payload: bs58.encode(sealed) });
      return { step: 'sign', wallet: w.name, address, href: `${w.base}/signMessage?${query}` };
    }
    if (step === 'sign' && state.step === 'sign' && state.wallet === w.id && state.walletKey && state.address && state.nonce) {
      const answer = open(state, state.walletKey, data, nonce);
      if (typeof answer.signature !== 'string') throw new Error('answer');
      clearLinkState();
      return { step: 'done', wallet: w.name, address: state.address, nonce: state.nonce, signature: answer.signature };
    }
  } catch { /* unreadable, replayed or expired answer */ }
  clearLinkState();
  return { step: 'failed', wallet: w.name };
}
