/** Single Socket.IO connection, authenticated with the session token (`auth.token`, read on every (re)connect). */
import { io, Socket } from 'socket.io-client';
import type { Ack } from '../../../shared/types';
import { currentToken } from './session';
import { url } from './base';

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    socket = io({ path: url('/socket.io'), transports: ['websocket', 'polling'], autoConnect: false, auth: (cb) => cb({ token: currentToken() }) });
  }
  return socket;
}

export function connectSocket() { const s = getSocket(); if (!s.connected) s.connect(); return s; }
export function disconnectSocket() { socket?.disconnect(); socket = null; }

/**
 * Emit with acknowledgement → Promise. Rejects with an Error whose message is the server's
 * error code (plus `|{params}` JSON when present) — translate it with `errText()`.
 */
export function emit<T = unknown>(event: string, payload?: unknown, timeoutMs = 10_000): Promise<T> {
  const s = getSocket();
  return new Promise((resolve, reject) => {
    s.timeout(timeoutMs).emit(event, payload ?? {}, (err: Error | null, res: Ack<T>) => {
      if (err) return reject(new Error('TIMEOUT'));
      if (!res?.ok) {
        const e = res && 'error' in res ? res : { error: 'SERVER_ERROR', params: undefined };
        return reject(new Error(e.params ? `${e.error}|${JSON.stringify(e.params)}` : e.error));
      }
      resolve(res.data as T);
    });
  });
}
