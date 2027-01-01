/**
 * Privacy and Terms pages. Reachable signed in or out (/privacy, /terms), linked from every
 * footer. They describe what the code really does — update them whenever data handling changes
 * (docs/privacy.md lists every stored item and where it lives).
 * There is deliberately no contact address: everything a player can ask for (deleting the
 * account) they can do themselves on their profile page.
 */
import { Link } from 'react-router-dom';
import { Shell } from '../components/Shell';
import { useT } from '../i18n';

const PAGES = {
  privacy: ['none', 'wallet', 'stored', 'public', 'browser', 'ip', 'wallets', 'delete', 'changes'],
  terms: ['game', 'rugs', 'fair', 'wallet', 'service'],
} as const;

export const LEGAL_UPDATED = '2027-01-01';

export default function Legal({ page }: { page: keyof typeof PAGES }) {
  const t = useT();
  return (
    <Shell>
      <article className="mx-auto max-w-3xl" data-testid={`legal-${page}`}>
        <h1 className="text-3xl font-black">{t(`${page}.title`)}</h1>
        <p className="mt-1 text-xs text-muted">{t('legal.updated', { date: LEGAL_UPDATED })}</p>
        <p className="mt-4 leading-relaxed">{t(`${page}.intro`)}</p>
        <div className="mt-4 grid gap-3">
          {PAGES[page].map((s) => (
            <section key={s} className="panel p-4">
              <h2 className="mb-1 font-black">{t(`${page}.${s}.h`)}</h2>
              <p className="text-sm leading-relaxed text-muted">{t(`${page}.${s}.p`)}</p>
            </section>
          ))}
        </div>
        <p className="mt-4 text-sm text-muted">
          <Link className="underline hover:text-text" to={page === 'privacy' ? '/terms' : '/privacy'}>{t(page === 'privacy' ? 'footer.terms' : 'footer.privacy')}</Link>
        </p>
      </article>
    </Shell>
  );
}
