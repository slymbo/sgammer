/** How to play — every rule here is enforced by the server exactly as written. */
import { Shell } from '../components/Shell';
import { useT } from '../i18n';

const SECTIONS = ['game', 'rugs', 'bundles', 'money', 'curve', 'pnl', 'survival', 'roles', 'signals', 'agents'] as const;

export default function Rules() {
  const t = useT();
  return (
    <Shell>
      <h1 className="mb-4 text-3xl font-black">{t('rules.title')}</h1>
      <div className="grid gap-3 md:grid-cols-2">
        {SECTIONS.map((s) => (
          <section key={s} className="panel p-4">
            <h2 className="mb-1 font-black">{t(`rules.${s}.title`)}</h2>
            <p className="text-sm leading-relaxed text-muted">{t(`rules.${s}.body`)}</p>
          </section>
        ))}
      </div>
    </Shell>
  );
}
