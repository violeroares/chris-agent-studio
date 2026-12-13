import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from './icons';

function UnavailablePill({ icon, label }: { icon: IconName; label: string }) {
  const { t } = useTranslation();
  return (
    <button type="button" className="pill outline" disabled>
      <Icon name={icon} size="sm" />
      <span>{t(label)}</span>
      <Icon name="chevD" size="xs" />
    </button>
  );
}

export function RepositoryControls() {
  return (
    <div className="row">
      <UnavailablePill icon="folder" label="codeHomeNoRepo" />
      <UnavailablePill icon="branch" label="wsBranch" />
    </div>
  );
}

/** Work home context: project, agent and team, none selectable yet. */
export function WorkControls() {
  const { t } = useTranslation();
  return (
    <section className="work-controls" data-testid="work-controls" aria-label={t('work')}>
      <UnavailablePill icon="projects" label="wsProject" />
      <UnavailablePill icon="agents" label="wsAgent" />
      <UnavailablePill icon="layers" label="wsTeam" />
    </section>
  );
}

export interface ConversationToolsProps {
  readonly mode: 'work' | 'code';
  readonly onOpenPanel?: ((target: 'ctx' | 'files' | 'browser') => void) | undefined;
  readonly onOpenTerminal?: (() => void) | undefined;
  readonly onOpenTeam?: (() => void) | undefined;
  /** The repository of the conversation; without it, that there is none. */
  readonly repository?: ReactNode;
}

/** Mode-specific actions of an open conversation (prototype `convHead`). */
export function ConversationTools({ mode, onOpenPanel, onOpenTerminal, onOpenTeam, repository }: ConversationToolsProps) {
  const { t } = useTranslation();
  const action = (label: string, icon: IconName, run: (() => void) | undefined, testId: string) => (
    <button type="button" className="ib" aria-label={t(label)} title={t(label)} data-testid={testId}
      disabled={run === undefined} onClick={run}>
      <Icon name={icon} size="sm" />
    </button>
  );
  return (
    <div className="conv-tools" data-testid={`${mode}-conversation-controls`}>
      {mode === 'code' &&
        (repository ?? (
          <>
            <span className="tag dash">
              <Icon name="folder" size="xs" />
              {t('codeHomeNoRepo')}
            </span>
            <span className="tag dash">
              <Icon name="branch" size="xs" />
              {t('wsBranch')}
            </span>
          </>
        ))}
      <span className="grow" />
      {mode === 'code' && (
        <>
          {action('v24_explorerAndEditor', 'folder', onOpenPanel && (() => onOpenPanel('files')), 'conv-open-files')}
          {action('v24_browserPreview', 'globe', onOpenPanel && (() => onOpenPanel('browser')), 'conv-open-browser')}
          {action('panelTabTerminal', 'terminal', onOpenTerminal, 'conv-open-terminal')}
        </>
      )}
      {mode === 'work' && (
        <button type="button" className="btn ghost sm" data-testid="conv-open-team" disabled={onOpenTeam === undefined} onClick={onOpenTeam}>
          <Icon name="agents" size="sm" />
          {t('wsTeam')}
        </button>
      )}
      {action('v24_contextAndMemory', 'gauge', onOpenPanel && (() => onOpenPanel('ctx')), 'conv-open-context')}
    </div>
  );
}
