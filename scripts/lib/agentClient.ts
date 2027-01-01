/**
 * Minimal client for automated trading agents (used by scripts/agent.ts and scripts/load-test.ts).
 *
 * An agent is a normal player whose wallet signed in with `agent: true`:
 *   1. POST /api/auth/challenge {address}            → {nonce, message}
 *   2. sign `message` with the wallet's ed25519 key
 *   3. POST /api/auth/verify {address, nonce, signature, agent: true} → {user, token}
 *   4. connect Socket.IO with `auth: { token }` (or send `Authorization: Bearer <token>` to REST)
 * The token is a normal session (valid 7 days) — sign in once, reuse it.
 * Agents are labelled AGENT in every ranking and play by exactly the same rules as humans.
 */
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { io, type Socket } from 'socket.io-client';
import type { Ack, RoundSnapshot, TradeRequest } from '../../shared/types';

export interface Agent { address: string; userId: string; token: string; sock: Socket }

export async function signInAgent(base: string, name: string, secretKey?: Uint8Array): Promise<Omit<Agent, 'sock'>> {
  const kp = secretKey ? nacl.sign.keyPair.fromSecretKey(secretKey) : nacl.sign.keyPair();
  const address = bs58.encode(kp.publicKey);
  const post = async (path: string, body: unknown, token?: string) => {
    const r = await fetch(`${base}/api${path}`, {
      method: path === '/profile' ? 'PATCH' : 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`${path}: ${r.status} ${j.error ?? ''}`);
    return j;
  };
  const ch = await post('/auth/challenge', { address });
  const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(ch.message), kp.secretKey));
  const v = await post('/auth/verify', { address, nonce: ch.nonce, signature, agent: true });
  if (v.user.displayName !== name) await post('/profile', { displayName: name }, v.token);
  return { address, userId: v.user.id, token: v.token };
}

export function connectAgent(base: string, a: Omit<Agent, 'sock'>): Promise<Agent> {
  const sock = io(base, { transports: ['websocket'], auth: { token: a.token }, reconnection: true });
  return new Promise((res, rej) => {
    sock.once('connect', () => res({ ...a, sock }));
    sock.once('connect_error', rej);
  });
}

export function call<T = unknown>(a: Agent, event: string, payload: unknown = {}, timeoutMs = 10_000): Promise<Ack<T>> {
  return new Promise((res) => a.sock.timeout(timeoutMs).emit(event, payload, (err: Error | null, r: Ack<T>) => res(err ? { ok: false, error: 'TIMEOUT' } : r)));
}

export const join = (a: Agent) => call<RoundSnapshot>(a, 'game:join');
export const view = (a: Agent) => call<RoundSnapshot>(a, 'game:view');

let seq = 0;
export function trade(a: Agent, side: 'buy' | 'sell', amount: bigint, minOut = 0n) {
  const req: TradeRequest = { side, amount: amount.toString(), minOut: minOut.toString(), clientId: `ag-${a.userId.slice(-6)}-${Date.now().toString(36)}-${(seq++).toString(36)}` };
  return call(a, 'game:trade', req);
}
