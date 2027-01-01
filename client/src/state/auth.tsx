/** Session state: who is signed in. The session token lives in localStorage (lib/session.ts) — no cookies. */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { connectSocket, disconnectSocket } from '../lib/socket';
import { clearToken, currentToken, SESSION_KEY } from '../lib/session';
import { signInWithWallet, type WalletOption } from '../lib/wallet';
import type { UserPublic } from '../../../shared/types';

interface AuthCtx {
  user: UserPublic | null;
  loading: boolean;
  signIn(opt: WalletOption): Promise<void>;
  signOut(): Promise<void>;
  refresh(): Promise<void>;
  setUser(u: UserPublic): void;
}

const Ctx = createContext<AuthCtx>(null!);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const { user } = currentToken() ? await api<{ user: UserPublic | null }>('/auth/me') : { user: null };
      if (!user) clearToken(); // expired or revoked token
      setUser(user);
    }
    catch { setUser(null); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  // Signing in or out in another tab of this browser applies here too.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === SESSION_KEY) { disconnectSocket(); void refresh(); } };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [refresh]);
  useEffect(() => { if (user) connectSocket(); else disconnectSocket(); }, [user?.id]);

  const signIn = async (opt: WalletOption) => { setUser(await signInWithWallet(opt)); };
  const signOut = async () => { clearToken(); disconnectSocket(); setUser(null); };

  return <Ctx.Provider value={{ user, loading, signIn, signOut, refresh, setUser }}>{children}</Ctx.Provider>;
}
