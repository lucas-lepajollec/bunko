'use client';
import { useUniverse } from '@/lib/client/universe';
import { useViewState } from '@/lib/client/view-state';
import { useI18n } from '@/i18n/I18nProvider';
import { SlidingHighlight } from './sliding-highlight';
import { PageTitle, cx } from './ui';

/** Planning's search: accents and case do not count. */
export const foldTitle = (value: string) =>
  value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** The planning's two views, kept in the address. Seasons only exist where anime are shown. */
export function usePlanningView() {
  const { ready, enabled } = useUniverse();
  const seasons = !ready || enabled.includes('anime');
  const [view, setView] = useViewState<'week' | 'seasons'>('view', 'week', ['week', 'seasons']);
  return { view: seasons ? view : 'week', setView, seasons };
}

export function PlanningHeader({ aside }: { aside?: string }) {
  const { t } = useI18n();
  const { view, setView, seasons } = usePlanningView();
  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
      <PageTitle title={t('planning.title')} aside={aside} />
      {seasons && (
        <div
          className="toolbar-seg relative flex shrink-0 self-start rounded-full bg-white/[0.06] p-0.5 text-sm md:self-auto"
          role="group"
          aria-label={t('planning.view')}
        >
          <SlidingHighlight />
          {(['week', 'seasons'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cx(
                'h-9 rounded-full px-4 whitespace-nowrap',
                view === v ? 'bg-fg text-bg font-semibold' : 'text-mid hover:text-white',
              )}
            >
              {t(`planning.${v}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "My library only", in both views. */
export function MineToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={cx(
        'h-10 rounded-full px-4 text-sm whitespace-nowrap ring-1',
        on ? 'bg-fg/15 font-semibold ring-white/40' : 'text-mid ring-white/15 hover:text-white',
      )}
    >
      {t('planning.mine')}
    </button>
  );
}
