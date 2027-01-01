/**
 * Sign-In With Solana (SIWS-style, CAIP-122 message format).
 *
 * 1. Client asks for a challenge for its public key → server stores a one-time nonce + exact message.
 * 2. Wallet signs the message bytes (signMessage — NOT a transaction; no funds can move).
 * 3. Server verifies the ed25519 signature against the stored message, consumes the nonce
 *    atomically (replay protection) and issues a JWT session token. No cookies: the browser keeps
 *    the token in localStorage and sends it as `Authorization: Bearer` / Socket.IO `auth.token`.
 */
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { prisma } from '../db';
import { units } from '../../shared/units';
import { config, rules } from '../config';
import { avatarFor } from '../../shared/avatars';
import { isClean } from '../../shared/moderation';

/** Default name from the address; random letters can spell a rude word, then a neutral name is used. */
export function defaultName(address: string): string {
  const short = `${address.slice(0, 4)}…${address.slice(-4)}`;
  return isClean(short) ? short : `Trader ${[...address].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 10000, 7)}`;
}

export function isValidSolanaAddress(addr: unknown): addr is string {
  if (typeof addr !== 'string' || addr.length < 32 || addr.length > 44) return false;
  try { return bs58.decode(addr).length === 32; } catch { return false; }
}

export function buildMessage(domain: string, address: string, uri: string, nonce: string, issuedAt: Date, expiresAt: Date) {
  return [
    `${domain} wants you to sign in with your Solana account:`,
    address,
    '',
    'Sign in to SGAMMER. This signature only proves you own this wallet. It is NOT a transaction, costs no gas and cannot move any funds. All game balances are virtual.',
    '',
    `URI: ${uri}`,
    'Version: 1',
    'Chain ID: mainnet',
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt.toISOString()}`,
    `Expiration Time: ${expiresAt.toISOString()}`,
  ].join('\n');
}

export async function createChallenge(address: string, domain: string, uri: string) {
  const nonce = randomBytes(16).toString('hex');
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + config.nonceTtlMs);
  const message = buildMessage(domain, address, uri, nonce, issuedAt, expiresAt);
  await prisma.authNonce.create({ data: { nonce, address, message, expiresAt } });
  // opportunistic cleanup
  prisma.authNonce.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 3600_000) } } }).catch(() => {});
  return { nonce, message };
}

export function verifySignature(message: string, signatureB58: string, address: string): boolean {
  try {
    const sig = bs58.decode(signatureB58);
    const pk = bs58.decode(address);
    if (sig.length !== 64 || pk.length !== 32) return false;
    return nacl.sign.detached.verify(new TextEncoder().encode(message), sig, pk);
  } catch { return false; }
}

const COLORS = ['#22c55e', '#a855f7', '#f59e0b', '#38bdf8', '#ec4899', '#14b8a6', '#f97316', '#84cc16'];

/** Verify a signed challenge and sign in (creating the account with its one-time SGAM grant). */
export async function verifyAndLogin(address: string, nonce: string, signature: string, opts: { agent?: boolean } = {}) {
  const rec = await prisma.authNonce.findUnique({ where: { nonce } });
  if (!rec || rec.address !== address) throw new Error('Unknown or mismatched challenge');
  if (rec.usedAt) throw new Error('Challenge already used');
  if (rec.expiresAt.getTime() < Date.now()) throw new Error('Challenge expired');
  if (!verifySignature(rec.message, signature, address)) throw new Error('Invalid signature');
  // Atomic consume: only one concurrent request can flip usedAt from null.
  const consumed = await prisma.authNonce.updateMany({ where: { nonce, usedAt: null }, data: { usedAt: new Date() } });
  if (consumed.count !== 1) throw new Error('Challenge already used');

  const user = await prisma.user.upsert({
    where: { walletAddress: address },
    update: { lastSeenAt: new Date() },
    create: {
      walletAddress: address,
      displayName: defaultName(address),
      avatarColor: COLORS[bs58.decode(address)[0] % COLORS.length],
      avatar: avatarFor(bs58.decode(address)[1] ?? 0),
      isAgent: !!opts.agent,
      balance: units(rules.startingBalance),
      stats: { create: {} },
    },
  });
  return user;
}

export function signSession(userId: string): string {
  return jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: `${config.sessionDays}d`, algorithm: 'HS256' });
}

export function verifySession(token: string | undefined): string | null {
  if (!token) return null;
  try {
    const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as { sub?: string };
    return typeof p.sub === 'string' ? p.sub : null;
  } catch { return null; }
}

/** The token from an `Authorization: Bearer <token>` header. */
export function bearerToken(header: string | undefined): string | undefined {
  return header?.startsWith('Bearer ') ? header.slice(7) : undefined;
}

/**
 * The session token of a request: the browser sends `X-Session` (so `Authorization` stays free for the
 * site password on staging); agents and scripts may use `Authorization: Bearer`.
 */
export function sessionToken(headers: { authorization?: string; 'x-session'?: string | string[] }): string | undefined {
  const x = headers['x-session'];
  return (typeof x === 'string' && x) || bearerToken(headers.authorization);
}
