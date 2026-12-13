import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Mode } from '../routes';
import { GENERAL_SUGGESTIONS, suggestionsForRole, type HomeSuggestion } from './agent-suggestions';
import { Icon } from './icons';
import { Logo } from './Logo';
import { RepositoryControls, WorkControls } from './WorkspaceControls';

const SUB_KEY: Record<Mode, string> = {
  chat: 'homeSubChat',
  work: 'homeSubWork',
  code: 'homeSubCode',
};

const SUGGESTIONS: Record<Mode, readonly HomeSuggestion[]> = {
  chat: GENERAL_SUGGESTIONS,
  work: [
    { icon: 'globe', labelKey: 'suggestResearch' },
    { icon: 'artifacts', labelKey: 'suggestReport' },
    { icon: 'table', labelKey: 'suggestTable' },
    { icon: 'clock', labelKey: 'suggestTask' },
  ],
  code: [
    { icon: 'branch', labelKey: 'suggestReview' },
    { icon: 'flask', labelKey: 'suggestTests' },
    { icon: 'alert', labelKey: 'suggestDebug' },
    { icon: 'server', labelKey: 'suggestServers' },
  ],
} as const satisfies Record<Mode, readonly HomeSuggestion[]>;

function greetingKey(hour: number): string {
  if (hour < 6 || hour >= 20) {
    return 'greetingNight';
  }
  return hour < 13 ? 'greetingMorning' : 'greetingAfternoon';
}

/** Welcome screen (NAVEGACION.md §5, DESIGN-SYSTEM.md §13): 80 px logo,
 * serif greeting by hour of day, mode subtitle and the tagline.
 * `noUsableModels` renders the honest §3.7 note with a settings deep link.
 * In Chat mode the suggestions follow the specialty of `agentRole`
 * (agent-suggestions.ts): a development agent offers development
 * suggestions instead of the general ones; any other role keeps them. */
export function Home({
  mode,
  noUsableModels = false,
  onOpenProviders,
  children,
  onSuggest,
  repository,
  greetingName = null,
  agentRole = '',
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
  /** Free-text role of the selected agent; '' (default) = general suggestions. */
  agentRole?: string;
}) {
  const { t } = useTranslation();
  const hour = new Date().getHours();
  const suggestions: readonly HomeSuggestion[] =
    mode === 'chat' ? suggestionsForRole(agentRole) : SUGGESTIONS[mode];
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
        <div className="home-suggestions" data-testid="home-suggestions">
          {suggestions.map(({ icon, labelKey }) => (
            <button key={labelKey} type="button" className="btn sec sm" disabled={mode !== 'chat'} onClick={() => onSuggest(t(labelKey))}>
              <Icon name={icon} size="sm" />
              {t(labelKey)}
            </button>
          ))}
        </div>
      )}
      <p className="faint tagline">{t('tagline')}</p>
    </div>
  );
}
