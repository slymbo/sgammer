/**
 * Small fetch wrapper for the REST API. The session token goes in the X-Session header (no cookies), so
 * the Authorization header stays free for a password-protected site (HTTP basic auth on staging).
 */
import { currentToken } from './session';
import { url } from './base';

export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = currentToken();
  const res = await fetch(url(`/api${path}`), {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    // same-origin (not omit): the browser must resend the site password on staging. The app sets no cookies.
    credentials: 'same-origin',
    headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'X-Session': token } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}
