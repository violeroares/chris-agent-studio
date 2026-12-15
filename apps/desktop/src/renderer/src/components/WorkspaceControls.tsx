import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Mode } from '../routes';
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

export interface ConversationToolsProps {
  readonly mode: Mode;
  readonly onOpenPanel?: ((target: 'ctx' | 'files' | 'browser') => void) | undefined;
  readonly onOpenTerminal?: (() => void) | undefined;
  /** The repository of the conversation; without it, that there is none. */
  readonly repository?: ReactNode;
}

/** Actions of an open conversation (prototype `convHead`). The caller shows
 * this strip only for Code sessions outside the embedded project view (E1
 * fix): inside the project space it never renders, whatever session is open,
 * and it never keys off the selected mode. Code adds the repository context
 * and the panel actions; the team entry stays in the sidebar navigation
 * (agents) for both modes. */
export function ConversationTools({ mode, onOpenPanel, onOpenTerminal, repository }: ConversationToolsProps) {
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
      {action('v24_contextAndMemory', 'gauge', onOpenPanel && (() => onOpenPanel('ctx')), 'conv-open-context')}
    </div>
  );
}
