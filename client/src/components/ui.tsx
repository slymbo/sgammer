/** Small shared UI primitives. */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { ROLE_COLORS, type Role } from '../../../shared/types';
import { useT } from '../i18n';
import { fmtPct } from '../../../shared/format';

/** The logo icon: a rising chart line ending in a dot (same drawing as favicon.svg and the brand files). */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={clsx('shrink-0 drop-shadow-[0_0_10px_rgba(34,255,136,.35)]', className)} role="img" aria-label="SGAMMER">
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="14" fill="#050505" stroke="#1b3a29" strokeWidth="1.5" />
      <path d="M12 44 L24 30 L32 38 L50 18" stroke="#22ff88" strokeWidth="6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="50" cy="18" r="5" fill="#22ff88" />
    </svg>
  );
}

export function Logo({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const s = { sm: 'text-lg gap-2', md: 'text-2xl gap-2.5', lg: 'text-5xl md:text-7xl gap-4 md:gap-5' }[size];
  const icon = { sm: 'h-7 w-7', md: 'h-9 w-9', lg: 'h-14 w-14 md:h-20 md:w-20' }[size];
  return (
    <span className={clsx('inline-flex items-center font-black tracking-tight select-none', s)}>
      <LogoMark className={icon} />
      {/* Small (header) logo on phones: the icon alone, so the menu keeps its room. */}
      <span className={size === 'sm' ? 'hidden sm:inline' : undefined}><span className="text-up glow-up">S</span>GAMMER</span>
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <span className={clsx('inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent', className)} />;
}

export function FullScreenLoader({ text }: { text?: string }) {
  const t = useT();
  text ??= t('common.loading');
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-muted">
      <Logo size="md" />
      <div className="flex items-center gap-2"><Spinner /> {text}</div>
    </div>
  );
}

export function RoleBadge({ role, className }: { role: Role | null | undefined; className?: string }) {
  const t = useT();
  if (!role) return null;
  const c = ROLE_COLORS[role];
  return <span className={clsx('chip', className)} style={{ background: c + '22', color: c, border: `1px solid ${c}55` }}>{t(`role.${role}`).toUpperCase()}</span>;
}

export function Pnl({ value, className }: { value: number; className?: string }) {
  return <span className={clsx('num', value > 0 ? 'text-up' : value < 0 ? 'text-down' : 'text-muted', className)}>{fmtPct(value)}</span>;
}

export function Modal({ open, onClose, children, wide }: { open: boolean; onClose?: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open || !onClose) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm" onClick={onClose}>
      <div className={clsx('panel rise max-h-[92vh] w-full overflow-y-auto p-5', wide ? 'max-w-4xl' : 'max-w-md')} onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}

// ── toasts ──
interface Toast { id: number; text: string; tone: 'good' | 'bad' | 'info' }
const ToastCtx = createContext<(text: string, tone?: Toast['tone']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex w-[min(92vw,420px)] -translate-x-1/2 flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className={clsx('rise rounded-xl border px-4 py-3 text-sm font-semibold shadow-2xl backdrop-blur',
            t.tone === 'good' && 'border-up/40 bg-up-dim/80 text-up', t.tone === 'bad' && 'border-down/40 bg-down-dim/80 text-white', t.tone === 'info' && 'border-line bg-panel-2/90')}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Signed SGAM amount, green/red. */
export function Money({ v, className, sign = true, digits = 2 }: { v: number; className?: string; sign?: boolean; digits?: number }) {
  const txt = (sign && v > 0 ? '+' : '') + v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return <span className={clsx('num', sign && (v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-muted'), className)}>{txt}</span>;
}

/** Re-render every `ms` (for countdowns). */
export function useNow(ms = 250, offset = 0) {
  const [now, setNow] = useState(Date.now() + offset);
  useEffect(() => { const i = setInterval(() => setNow(Date.now() + offset), ms); return () => clearInterval(i); }, [ms, offset]);
  return now;
}
