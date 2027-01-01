/** Header + navigation for the pages around the game (ranking, profile, rules). */
import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { useAuth } from '../state/auth';
import { useT, LanguagePicker } from '../i18n';
import { Logo } from './ui';
import { LegalLinks } from './LegalLinks';
import { UserChip } from './UserChip';

export function Shell({ children }: { children: ReactNode }) {
  const t = useT();
  const { user, signOut } = useAuth();
  const nav = useNavigate();
  const links: [string, string][] = [['/', t('nav.home')], ['/play', t('nav.play')], ['/leaderboard', t('nav.leaderboard')], ['/rules', t('nav.rules')]];
  return (
    <div className="min-h-full bg-grid">
      <header className="sticky top-0 z-20 border-b border-line bg-black/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <button onClick={() => nav('/')}><Logo size="sm" /></button>
          <nav className="order-3 flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto">
            {links.map(([to, label]) => (
              <NavLink key={to} to={to} end className={({ isActive }) => clsx('whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition', isActive ? 'bg-white/5 text-text' : 'text-muted hover:text-text')}>{label}</NavLink>
            ))}
          </nav>
          <div className="ms-auto flex items-center gap-3">
            <LanguagePicker className="input w-auto px-2 py-1.5 text-xs" />
            {user && (
              <>
                <UserChip user={user} />
                <button className="text-xs text-muted hover:text-text" onClick={() => void signOut()}>{t('nav.signOut')}</button>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
      <footer className="mx-auto max-w-6xl px-4 pb-8 text-center text-xs text-muted">{t('footer.disclaimer')}<LegalLinks className="mt-2" /></footer>
    </div>
  );
}
