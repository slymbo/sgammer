/**
 * The sign-in session, kept in this browser's localStorage — SGAMMER sets no cookies.
 *
 * The server signs a token after the wallet signature is verified; the browser sends it as
 * `Authorization: Bearer` (REST) and `auth.token` (Socket.IO). Signing out forgets it.
 * Other tabs notice through the `storage` event (see AuthProvider).
 */
export const SESSION_KEY = 'sgammer.session';

export function getToken(): string | null {
  try { return localStorage.getItem(SESSION_KEY); } catch { return null; }
}
export function setToken(token: string) {
  try { localStorage.setItem(SESSION_KEY, token); } catch { /* storage disabled: the session lasts this page only */ memo = token; }
}
export function clearToken() {
  memo = null;
  try { localStorage.removeItem(SESSION_KEY); } catch { /* nothing stored */ }
}
/** Fallback when localStorage is blocked (private modes): the token lives as long as the page. */
let memo: string | null = null;
export const currentToken = () => getToken() ?? memo;
