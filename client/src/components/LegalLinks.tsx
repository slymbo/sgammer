import { Link } from 'react-router-dom';
import { useT } from '../i18n';

/** The author's name — the license (LICENSE.md) requires keeping the copyright notice. */
export const AUTHOR = 'Slymbo';

/** Footer links to the legal pages and the author credit (used on every page, signed in or out). */
export function LegalLinks({ className = '' }: { className?: string }) {
  const t = useT();
  return (
    <nav className={`flex justify-center gap-4 text-xs text-muted ${className}`}>
      <Link className="hover:text-text" to="/privacy">{t('footer.privacy')}</Link>
      <Link className="hover:text-text" to="/terms">{t('footer.terms')}</Link>
      <a className="hover:text-text" href="https://github.com/slymbo/sgammer" target="_blank" rel="noopener noreferrer" data-testid="credit">{t('footer.credit', { name: AUTHOR })}</a>
    </nav>
  );
}
