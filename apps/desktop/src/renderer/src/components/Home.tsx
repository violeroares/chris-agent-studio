import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Mode } from '../routes';
import { Icon, type IconName } from './icons';
import { Logo } from './Logo';
import { RepositoryControls, WorkControls } from './WorkspaceControls';

const SUB_KEY: Record<Mode, string> = {
  chat: 'homeSubChat',
  work: 'homeSubWork',
  code: 'homeSubCode',
};

const SUGGESTIONS = {
  chat: [['doc', 'suggestSummary'], ['chat', 'suggestMeeting'], ['bulb', 'suggestConcept'], ['edit', 'suggestEmail']],
  work: [['globe', 'suggestResearch'], ['artifacts', 'suggestReport'], ['table', 'suggestTable'], ['clock', 'suggestTask']],
  code: [['branch', 'suggestReview'], ['flask', 'suggestTests'], ['alert', 'suggestDebug'], ['server', 'suggestServers']],
} as const satisfies Record<Mode, readonly (readonly [IconName, string])[]>;

function greetingKey(hour: number): string {
  if (hour < 6 || hour >= 20) {
    return 'greetingNight';
  }
  return hour < 13 ? 'greetingMorning' : 'greetingAfternoon';
}

/** Welcome screen (NAVEGACION.md §5, DESIGN-SYSTEM.md §13): 80 px logo,
 * serif greeting by hour of day, mode subtitle and the tagline.
 * `noUsableModels` renders the honest §3.7 note with a settings deep link. */
export function Home({
  mode,
  noUsableModels = false,
  onOpenProviders,
  children,
  onSuggest,
  repository,
  greetingName = null,
}: {
  mode: Mode;
  noUsableModels?: boolean;
  onOpenProviders?: () => void;
  children?: ReactNode;
  onSuggest?: (message: string) => void;
  /** What Code shows about the repository; without it, that there is none. */
  repository?: ReactNode;
  /** null greets without a name. */
  greetingName?: string | null;
}) {
  const { t } = useTranslation();
  const hour = new Date().getHours();
  return (
    <div className="home" data-testid="home">
      <Logo className="logo-big" />
      <h1>
        {t(greetingKey(hour))}
        {greetingName === null ? '' : `, ${greetingName}`}
      </h1>
      <p className="sub">{t(SUB_KEY[mode])}</p>
      {noUsableModels && onOpenProviders !== undefined && (
        <div className="row home-row" data-testid="home-no-models">
          <span className="note err">
            <Icon name="alert" size="xs" />
            <span>{t('homeNoModels')}</span>
            <button
              type="button"
              className="btn ghost sm"
              data-testid="home-open-providers"
              onClick={onOpenProviders}
            >
              {t('providersAndModels')}
            </button>
          </span>
        </div>
      )}
      {mode === 'work' && <WorkControls />}
      {mode === 'work' && (
        <div className="row home-row" data-testid="home-work-note">
          <span className="note">
            <Icon name="agents" size="xs" />
            {t('workHomeNote')}
          </span>
        </div>
      )}
      {mode === 'code' && (
        <div className="row home-row" data-testid="home-code-repos">
          {repository ?? <RepositoryControls />}
        </div>
      )}
      {children}
      {onSuggest !== undefined && (
        <div className="home-suggestions">
          {SUGGESTIONS[mode].map(([icon, label]) => (
            <button key={label} type="button" className="btn sec sm" disabled={mode !== 'chat'} onClick={() => onSuggest(t(label))}>
              <Icon name={icon} size="sm" />
              {t(label)}
            </button>
          ))}
        </div>
      )}
      <p className="faint tagline">{t('tagline')}</p>
    </div>
  );
}
