/**
 * The running game's rules (GET /api/game), loaded once and shared. They come from the server's
 * environment variables, so the client never hardcodes a rule number (10 SGAM, 10,000 SGAM, …).
 */
import { useEffect, useState } from 'react';
import type { GameRules } from '../../../shared/types';
import { url } from './base';

let cached: GameRules | null = null;
let loading: Promise<GameRules | null> | null = null;

export function loadRules(): Promise<GameRules | null> {
  loading ??= fetch(url('/api/game')).then((r) => r.json()).then((d: { rules?: GameRules }) => (cached = d.rules ?? null)).catch(() => { loading = null; return null; });
  return loading;
}

export function useRules(): GameRules | null {
  const [rules, setRules] = useState(cached);
  useEffect(() => { if (!cached) void loadRules().then(setRules); }, []);
  return rules;
}
