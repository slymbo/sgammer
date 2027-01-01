/**
 * Phone sign-in through Phantom's universal links (client/src/lib/walletLink.ts), end to end
 * against a simulated Phantom app: connect → encrypted answer → sign request → encrypted
 * signature, plus the same-tab hand-off. Browser globals are stubbed (Node test environment).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

const store = new Map<string, string>();
const page = { search: '', pathname: '/', closed: false, historyLength: 1, visible: 'visible' };
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
});
vi.stubGlobal('location', { get search() { return page.search; }, get pathname() { return page.pathname; }, origin: 'https://sgammer.example', href: 'https://sgammer.example/' });
vi.stubGlobal('history', { get length() { return page.historyLength; }, state: null, replaceState: () => { page.search = ''; } });
vi.stubGlobal('window', { close: () => { page.closed = true; } });
vi.stubGlobal('document', { get visibilityState() { return page.visible; } });
vi.stubGlobal('navigator', { userAgent: 'iPhone', maxTouchPoints: 5 });

const CHALLENGE = 'sgammer.example wants you to sign in with your Solana account:\n…\nNonce: 0123456789abcdef0123456789abcdef';
vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
  expect(url).toBe('/api/auth/challenge');
  return new Response(JSON.stringify({ nonce: '0123456789abcdef0123456789abcdef', message: CHALLENGE, echo: JSON.parse(init.body) }), { status: 200 });
});

const wl = await import('../client/src/lib/walletLink');

/** A pretend Phantom app: its own X25519 key for the session, an ed25519 wallet key. */
function phantom() {
  const box = nacl.box.keyPair();
  const wallet = nacl.sign.keyPair();
  const address = bs58.encode(wallet.publicKey);
  const seal = (obj: unknown, dappPub: Uint8Array) => {
    const nonce = nacl.randomBytes(24);
    return { nonce: bs58.encode(nonce), data: bs58.encode(nacl.box(new TextEncoder().encode(JSON.stringify(obj)), nonce, dappPub, box.secretKey)) };
  };
  return { box, wallet, address, seal };
}

beforeEach(() => { store.clear(); page.search = ''; page.closed = false; page.historyLength = 1; });

describe('Phantom phone sign-in (universal links)', () => {
  it('connect → sign → a signature the server can verify', async () => {
    const links = wl.prepareConnectLinks();
    const connect = new URL(links.phantom);
    expect(connect.origin + connect.pathname).toBe('https://phantom.com/ul/v1/connect');
    expect(connect.searchParams.get('redirect_link')).toBe('https://sgammer.example/?wallet-return=connect-phantom');
    expect(connect.searchParams.get('cluster')).toBe('mainnet-beta');
    const dappPub = bs58.decode(connect.searchParams.get('dapp_encryption_public_key')!);

    // 1. Phantom approves the connection and sends the player back
    const app = phantom();
    const c = app.seal({ public_key: app.address, session: 'phantom-session-1' }, dappPub);
    page.search = `?wallet-return=connect-phantom&phantom_encryption_public_key=${bs58.encode(app.box.publicKey)}&nonce=${c.nonce}&data=${c.data}`;
    const step1 = await wl.readWalletReturn();
    expect(step1?.step).toBe('sign');
    if (step1?.step !== 'sign') throw new Error();
    expect(step1.address).toBe(app.address);
    expect(page.search).toBe(''); // answer removed from the address bar

    // 2. Phantom opens the sign request: it must contain our challenge and its session
    const sign = new URL(step1.href);
    expect(sign.pathname).toBe('/ul/v1/signMessage');
    const opened = nacl.box.open(bs58.decode(sign.searchParams.get('payload')!), bs58.decode(sign.searchParams.get('nonce')!), dappPub, app.box.secretKey)!;
    const req = JSON.parse(new TextDecoder().decode(opened));
    expect(req.session).toBe('phantom-session-1');
    expect(new TextDecoder().decode(bs58.decode(req.message))).toBe(CHALLENGE);

    // 3. Phantom signs and answers; we get exactly what /api/auth/verify needs
    const sig = nacl.sign.detached(new TextEncoder().encode(CHALLENGE), app.wallet.secretKey);
    const s = app.seal({ signature: bs58.encode(sig) }, dappPub);
    page.search = `?wallet-return=sign-phantom&nonce=${s.nonce}&data=${s.data}`;
    const step2 = await wl.readWalletReturn();
    expect(step2).toEqual({ step: 'done', wallet: 'Phantom', address: app.address, nonce: '0123456789abcdef0123456789abcdef', signature: bs58.encode(sig) });
    expect(nacl.sign.detached.verify(new TextEncoder().encode(CHALLENGE), bs58.decode(step2?.step === 'done' ? step2.signature : ''), app.wallet.publicKey)).toBe(true);
    expect(store.has('sgammer.walletLink')).toBe(false); // one-time keys forgotten
  });

  it('a cancelled, forged or replayed answer fails cleanly', async () => {
    wl.prepareConnectLinks();
    page.search = '?wallet-return=connect-phantom&errorCode=4001&errorMessage=User%20rejected';
    expect(await wl.readWalletReturn()).toEqual({ step: 'failed', wallet: 'Phantom' });

    const links = wl.prepareConnectLinks();
    const dappPub = bs58.decode(new URL(links.phantom).searchParams.get('dapp_encryption_public_key')!);
    const app = phantom(), mallory = phantom();
    const c = mallory.seal({ public_key: app.address, session: 'x' }, dappPub); // sealed by another key
    page.search = `?wallet-return=connect-phantom&phantom_encryption_public_key=${bs58.encode(app.box.publicKey)}&nonce=${c.nonce}&data=${c.data}`;
    expect((await wl.readWalletReturn())?.step).toBe('failed');

    page.search = `?wallet-return=sign-phantom&nonce=${c.nonce}&data=${c.data}`; // no exchange in progress any more
    expect((await wl.readWalletReturn())?.step).toBe('failed');
  });

  it('a new tab opened by the wallet hands the answer to the original tab and closes', async () => {
    wl.prepareConnectLinks();
    page.search = '?wallet-return=connect-phantom&nonce=n&data=d';
    page.historyLength = 1;
    const handing = wl.handOffWalletReturn();
    expect(page.closed).toBe(true);
    // meanwhile the original tab becomes visible again and takes the answer
    expect(store.has('sgammer.walletAnswer')).toBe(true);
    expect(wl.takeWalletReturn()).toBe(true);
    expect(store.has('sgammer.walletAnswer')).toBe(false);
    await handing;
  });

  it('a tab with history (the wallet reused it) is never closed', async () => {
    wl.prepareConnectLinks();
    page.search = '?wallet-return=connect-phantom&nonce=n&data=d';
    page.historyLength = 3;
    await wl.handOffWalletReturn();
    expect(page.closed).toBe(false);
  });
});
