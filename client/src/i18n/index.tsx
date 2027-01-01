/**
 * Internationalisation.
 *
 * 11 languages: the ten most spoken in the world plus German. `en` is the source of truth —
 * every other locale is typed as `Record<Key, string>`, so a missing translation fails the
 * typecheck. Arabic and Urdu switch the document to right-to-left.
 *
 * Strings use `{name}` placeholders. Number params are formatted for the active locale.
 * The server never sends prose: feed items, alerts, errors and ability reasons arrive as
 * keys + params and are rendered here.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { en, type Key } from './locales/en';
import { zh } from './locales/zh';
import { hi } from './locales/hi';
import { es } from './locales/es';
import { ar } from './locales/ar';
import { fr } from './locales/fr';
import { bn } from './locales/bn';
import { pt } from './locales/pt';
import { ru } from './locales/ru';
import { ur } from './locales/ur';
import { de } from './locales/de';
import { useRules } from '../lib/rules';
import type { FeedParams, GameRules } from '../../../shared/types';

export type { Key };
export type Lang = 'en' | 'zh' | 'hi' | 'es' | 'ar' | 'fr' | 'bn' | 'pt' | 'ru' | 'ur' | 'de';

export const LANGS: { code: Lang; name: string; dir: 'ltr' | 'rtl'; intl: string }[] = [
  { code: 'en', name: 'English', dir: 'ltr', intl: 'en-US' },
  { code: 'zh', name: '中文', dir: 'ltr', intl: 'zh-CN' },
  { code: 'hi', name: 'हिन्दी', dir: 'ltr', intl: 'hi-IN' },
  { code: 'es', name: 'Español', dir: 'ltr', intl: 'es-ES' },
  { code: 'ar', name: 'العربية', dir: 'rtl', intl: 'ar' },
  { code: 'fr', name: 'Français', dir: 'ltr', intl: 'fr-FR' },
  { code: 'bn', name: 'বাংলা', dir: 'ltr', intl: 'bn-BD' },
  { code: 'pt', name: 'Português', dir: 'ltr', intl: 'pt-BR' },
  { code: 'ru', name: 'Русский', dir: 'ltr', intl: 'ru-RU' },
  { code: 'ur', name: 'اردو', dir: 'rtl', intl: 'ur-PK' },
  { code: 'de', name: 'Deutsch', dir: 'ltr', intl: 'de-DE' },
];

const DICTS: Record<Lang, Record<Key, string>> = { en, zh, hi, es, ar, fr, bn, pt, ru, ur, de };
const STORAGE = 'sgammer:lang';

function detect(): Lang {
  const saved = localStorage.getItem(STORAGE) as Lang | null;
  if (saved && saved in DICTS) return saved;
  for (const l of navigator.languages ?? [navigator.language]) {
    const code = l.toLowerCase().split('-')[0] as Lang;
    if (code in DICTS) return code;
  }
  return 'en';
}

export type T = (key: Key | string, params?: FeedParams) => string;

/**
 * Game-rule numbers the texts mention ({minutes}, {start}, {refill}, {min}, {dead}, {fee}, {gas}). They come from
 * the server's rules (set by environment variables, see docs/development.md), so the texts always match the
 * game actually running. The defaults are the standard rules, used until /api/game answers.
 */
let ruleParams: FeedParams = { minutes: 15, start: 10_000, refill: 10_000, min: 10, dead: 5_000, fee: 1, gas: 0.05, bundleMin: 50 };
export function setRuleParams(r: GameRules) {
  ruleParams = {
    minutes: Math.round(r.roundSec / 60), start: r.startingBalance, refill: r.reliefAmount, min: r.minBalance,
    dead: r.deadMarketCap, fee: r.feeBps / 100, gas: r.gasBpsPerLevel / 100, bundleMin: r.bundleMinSgam,
  };
}

/** Pure translator (also used by tests): unknown keys fall back to English, then to the key itself. */
export function translate(lang: Lang, key: string, params?: FeedParams): string {
  const dict = DICTS[lang] as Record<string, string>;
  let s = dict[key] ?? (en as Record<string, string>)[key] ?? key;
  params = { ...ruleParams, ...params };
  {
    const info = LANGS.find((l) => l.code === lang)!;
    // In right-to-left text the bidi algorithm moves the neutral "$" to the other side
    // ("SWHALE$"). Isolate the ticker as a left-to-right run (invisible LRI … PDI marks).
    if (info.dir === 'rtl') s = s.replace(/\$\{symbol\}/g, '\u2066${symbol}\u2069');
    // Latin digits everywhere so prices read the same as the rest of the trading terminal.
    const nf = new Intl.NumberFormat(info.intl, { maximumFractionDigits: 2, numberingSystem: 'latn' });
    s = s.replace(/\{(\w+)\}/g, (_, k: string) => {
      const v = params[k];
      return v === undefined ? `{${k}}` : typeof v === 'number' ? nf.format(v) : v;
    });
  }
  return s;
}

/** Is there a translation for this key? (server error codes may be free text for rare paths) */
export const hasKey = (key: string) => key in en;

interface Ctx { lang: Lang; setLang(l: Lang): void; t: T; intl: string; dir: 'ltr' | 'rtl' }
const I18nCtx = createContext<Ctx>({ lang: 'en', setLang: () => {}, t: (k) => k, intl: 'en-US', dir: 'ltr' });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detect);
  const meta = LANGS.find((l) => l.code === lang)!;
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = meta.dir;
  }, [lang, meta.dir]);
  const setLang = useCallback((l: Lang) => { localStorage.setItem(STORAGE, l); setLangState(l); }, []);
  // Load the running game's rules once so texts show its real numbers (re-render when they arrive).
  const rules = useRules();
  if (rules) setRuleParams(rules);
  const t = useCallback<T>((key, params) => translate(lang, key, params), [lang, rules]);
  const value = useMemo(() => ({ lang, setLang, t, intl: meta.intl, dir: meta.dir }), [lang, setLang, t, meta]);
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}

export const useI18n = () => useContext(I18nCtx);
export const useT = () => useContext(I18nCtx).t;

/** Translate a server error code (`err.<CODE>`), keeping unknown free-text errors as they are. */
export function errText(t: T, e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const [code, json] = raw.split('|');
  const params = json ? (JSON.parse(json) as FeedParams) : undefined;
  if (code === 'ABILITY_UNAVAILABLE' && params?.reason) return t(`reason.${params.reason}`, params);
  return hasKey(`err.${code}`) ? t(`err.${code}`, params) : raw;
}

export function LanguagePicker({ className }: { className?: string }) {
  const { lang, setLang, t } = useI18n();
  return (
    <select aria-label={t('lang.label')} className={className ?? 'input w-auto py-1 text-sm'} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
      {LANGS.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
    </select>
  );
}
