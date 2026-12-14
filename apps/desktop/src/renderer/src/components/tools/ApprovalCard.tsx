import { CommandLine } from './CommandLine';
import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { APPROVALS_CONTENT_METHOD, approvalsContentResultSchema, APPROVALS_DECIDE_METHOD, approvalsDecideResultSchema, type ApprovalDecision, type ApprovalDTO } from '@cas/protocol';
import { localizeView } from './localize-view';
import { Icon } from '../icons';
import { errorText } from '../workspace/data';
import { formatRemaining, useNow, type ToolsClient } from './data';

/** A permission rule in words; what the user typed is shown as it is. */
export function describeRule(t: TFunction, rule: string): string {
  if (rule === 'Edit') return t('r3_ruleEdit');
  if (rule === 'Read') return t('r3_ruleRead');
  const command = /^Terminal\(([\s\S]+)\)$/.exec(rule)?.[1];
  return command === undefined ? rule : t('r3_ruleCommand', { command: command.replace(/\\\*/g, '*') });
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
  const [whole, setWhole] = useState<string | null>(null);
  const showWhole = async () => {
    setFailure(null);
    try {
      const { content } = approvalsContentResultSchema.parse(await client.request(APPROVALS_CONTENT_METHOD, { approvalId: approval.id }));
      setWhole(content ?? t('r3_fullGone'));
    } catch (cause) {
      setFailure(errorText(cause));
    }
  };
  const canRule = approval.rule !== null && approval.projectId !== null;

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
        {approval.toolName === 'terminal.run' ? (
          view.target.length > 180 ? (
            <details>
              <summary><code>{view.target.slice(0, 110)}…</code></summary>
              <CommandLine command={view.target} />
            </details>
          ) : <CommandLine command={view.target} />
        ) : view.target}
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
      {pending && approval.view.previewTruncated === true && (
        <div className="tool-full">
          {whole === null ? (
            <button type="button" className="btn" data-testid="approval-full" onClick={() => void showWhole()}>
              {t('r3_fullShow')}
            </button>
          ) : (
            <pre className="tool-result mono tool-full-text" data-testid="approval-full-text" tabIndex={0}>
              {whole}
            </pre>
          )}
        </div>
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
          {canRule && approval.rule !== null && (
            <p className="muted">{t('r3_rulePreview', { pattern: describeRule(t, approval.rule) })}</p>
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
