import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { APPROVALS_DECIDE_METHOD, approvalsDecideResultSchema, type ApprovalDecision, type ApprovalDTO, type RulePattern } from '@cas/protocol';
import { localizeView } from './localize-view';
import { Icon } from '../icons';
import { errorText } from '../workspace/data';
import { formatRemaining, useNow, type ToolsClient } from './data';

export function describePattern(t: TFunction, pattern: RulePattern): string {
  switch (pattern.kind) {
    case 'fs_read':
      return t('r3_ruleFsRead', { folder: pattern.folder });
    case 'fs_write':
      return t('r3_ruleFsWrite', { folder: pattern.folder });
    case 'command':
      return t('r3_ruleCommand', { command: pattern.command ?? '', cwd: pattern.cwd ?? pattern.folder, shell: pattern.shell ?? '?', timeout: pattern.timeoutSeconds ?? '?' });
  }
}

/**
 * One permission request. The buttons send only the decision: the rule a
 * "session" or "always" choice creates is derived by the Core Host from the
 * operation shown here, never from anything this component sends.
 */
export function ApprovalCard({
  client,
  approval,
  projectName,
  onDecided,
}: {
  client: ToolsClient;
  approval: ApprovalDTO;
  projectName?: string | undefined;
  onDecided?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const pending = approval.status === 'pending';
  const canRule = approval.rulePattern !== null && approval.projectId !== null;

  const decide = async (decision: ApprovalDecision) => {
    setBusy(true);
    setFailure(null);
    try {
      approvalsDecideResultSchema.parse(await client.request(APPROVALS_DECIDE_METHOD, { approvalId: approval.id, decision }));
      onDecided?.();
    } catch (cause) {
      setFailure(t('r3_decisionFailed', { message: errorText(cause) }));
      setBusy(false);
    }
  };

  const view = localizeView(t, approval.view);
  const n2 = approval.trustLevel === 'N2';
  return (
    <section className="auth-it live" aria-label={t('r3_approvalRequest')} data-testid={`approval-${approval.id}`} data-trust={approval.trustLevel}>
      <div className="h">
        <Icon name={n2 ? 'terminal' : 'shield'} size="sm" />
        <b className="grow">{view.title}</b>
        <span className={`tag ${n2 ? 'warn' : 'info'}`} title={t(n2 ? 'r3_n2Help' : 'r3_n1Help')}>
          {t(n2 ? 'r3_n2' : 'r3_n1')}
        </span>
        {pending && <span className="tag dash">{t('r3_expiresIn', { time: formatRemaining(approval.expiresAt, now) })}</span>}
      </div>
      <p className="hint">{t(n2 ? 'r3_n2Help' : 'r3_n1Help')}</p>
      {projectName !== undefined && (
        <p className="muted">
          {t('r3_projectLabel')}: {projectName}
        </p>
      )}
      <div className="cmd" data-testid="approval-target">
        {view.target}
      </div>
      {(view.cwd !== null || view.lines.length > 0) && (
        <dl className="tool-lines">
          {view.cwd !== null && (
            <div>
              <dt>{t('r3_approvalCwd')}</dt>
              <dd className="mono">{view.cwd}</dd>
            </div>
          )}
          {view.lines.map((line) => (
            <div key={line.label}>
              <dt>{line.label}</dt>
              <dd className="mono">{line.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {view.preview !== null && (
        <details className="tool-preview">
          <summary>{t('r3_approvalPreview')}</summary>
          <pre className="tool-result mono">{view.preview}</pre>
        </details>
      )}
      {view.warnings.length > 0 && (
        <ul className="warn-list">
          {view.warnings.map((warning) => (
            <li key={warning}>
              <Icon name="alert" size="xs" />
              {t(`r3_warn_${warning}`)}
            </li>
          ))}
        </ul>
      )}
      {pending && (
        <>
          {canRule && approval.rulePattern !== null && (
            <p className="muted">{t('r3_rulePreview', { pattern: describePattern(t, approval.rulePattern) })}</p>
          )}
          {!canRule && <p className="muted">{t('r3_onceOnly')}</p>}
          <div className="row">
            <button type="button" className="btn pri sm" disabled={busy} data-testid="approval-allow-once" onClick={() => void decide('allow_once')}>
              {t('v24_allowOnce')}
            </button>
            {canRule && (
              <>
                <button type="button" className="btn sec sm" disabled={busy} data-testid="approval-allow-session" onClick={() => void decide('allow_session')}>
                  {t('v24_allowSession')}
                </button>
                <button type="button" className="btn sec sm" disabled={busy} data-testid="approval-allow-always" onClick={() => void decide('allow_always')}>
                  <Icon name="listCheck" size="xs" />
                  {t('r3_allowAlways')}
                </button>
              </>
            )}
            <button type="button" className="btn ghost sm" disabled={busy} data-testid="approval-deny" onClick={() => void decide('deny')}>
              {t('v24_deny')}
            </button>
          </div>
        </>
      )}
      {failure !== null && (
        <p className="note err" role="alert">
          <Icon name="alert" size="xs" />
          <span>{failure}</span>
        </p>
      )}
    </section>
  );
}
