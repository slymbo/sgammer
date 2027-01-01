/**
 * The folder the site runs in: '' at the root of a domain, '/staging' when the proxy serves it from
 * https://example.com/staging/. The server writes it into index.html (<meta name="sgammer-base">) at
 * request time, so the same build runs in any folder. Every URL the client makes goes through it.
 */
// typeof check: unit tests import this without a real page.
export const BASE = (typeof document !== 'undefined' && typeof document.querySelector === 'function'
  ? document.querySelector('meta[name="sgammer-base"]')?.getAttribute('content') ?? '' : '').replace(/\/+$/, '');

/** A path on this site, e.g. url('/api/game') → '/staging/api/game'. */
export const url = (path: string) => `${BASE}${path}`;
