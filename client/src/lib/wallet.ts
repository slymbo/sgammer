/**
 * Solana wallet sign-in (Phantom, Solflare, Backpack) via the injected providers.
 * We only ever call `connect` and `signMessage` — never `signTransaction` — so the
 * wallet cannot move funds. The signature proves ownership of the address.
 */
import bs58 from 'bs58';
import { api } from './api';
import type { UserPublic } from '../../../shared/types';
import { setToken } from './session';

/** Hand the signed challenge to the server; keep the session token it returns. */
export async function finishSignIn(address: string, nonce: string, signature: string): Promise<UserPublic> {
  const { user, token } = await api<{ user: UserPublic; token: string }>('/auth/verify', { body: { address, nonce, signature } });
  setToken(token);
  return user;
}

interface SolanaProvider {
  isPhantom?: boolean; isSolflare?: boolean; isBackpack?: boolean;
  publicKey?: { toString(): string } | null;
  connect(): Promise<{ publicKey: { toString(): string } } | void>;
  disconnect?(): Promise<void>;
  signMessage(msg: Uint8Array, encoding?: string): Promise<{ signature: Uint8Array } | Uint8Array>;
}

export interface WalletOption { id: 'phantom' | 'solflare' | 'backpack'; name: string; installUrl: string; provider: SolanaProvider | null }

export function detectWallets(): WalletOption[] {
  const w = window as any;
  return [
    { id: 'phantom', name: 'Phantom', installUrl: 'https://phantom.com/download', provider: w.phantom?.solana?.isPhantom ? w.phantom.solana : w.solana?.isPhantom ? w.solana : null },
    { id: 'solflare', name: 'Solflare', installUrl: 'https://solflare.com/download', provider: w.solflare?.isSolflare ? w.solflare : null },
    { id: 'backpack', name: 'Backpack', installUrl: 'https://backpack.app/download', provider: w.backpack?.isBackpack ? w.backpack : null },
  ];
}

export async function signInWithWallet(opt: WalletOption): Promise<UserPublic> {
  const p = opt.provider;
  if (!p) throw new Error(`${opt.name} is not installed`);
  const res = await p.connect();
  const pk = (res && 'publicKey' in res ? res.publicKey : p.publicKey)?.toString();
  if (!pk) throw new Error('Wallet did not return a public key');
  const { nonce, message } = await api<{ nonce: string; message: string }>('/auth/challenge', { body: { address: pk } });
  const signed = await p.signMessage(new TextEncoder().encode(message), 'utf8');
  const sigBytes = signed instanceof Uint8Array ? signed : signed.signature;
  return finishSignIn(pk, nonce, bs58.encode(sigBytes));
}
