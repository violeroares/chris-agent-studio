import { useTranslation } from 'react-i18next';
import type { ToolCallDTO } from '@cas/protocol';
import { Icon, type IconName } from '../icons';
import { localizeView } from './localize-view';

const TOOL_ICON: Record<string, IconName> = {
  'fs.list': 'folder',
  'fs.read_file': 'file',
  'fs.search': 'search',
  'fs.write_file': 'edit',
  'fs.edit': 'edit',
  'terminal.run': 'terminal',
};

const wireKey = (name: string): string => name.replace(/\./g, '_');

/** Open while something still needs the user or is running. */
const ACTIVE = new Set<ToolCallDTO['status']>(['pending_approval', 'running']);

function statusClass(status: ToolCallDTO['status']): string {
  switch (status) {
    case 'succeeded':
      return 'ok';
    case 'failed':
    case 'denied':
    case 'unknown':
      return 'err';
    case 'pending_approval':
      return 'warn';
    default:
      return 'dash';
  }
}

function CallRow({ call }: { call: ToolCallDTO }) {
  const { t, i18n } = useTranslation();
  // Past tense only once it really ran; waiting, denied or cancelled calls use the infinitive.
  const verbKey = `${call.status === 'succeeded' || call.status === 'failed' || call.status === 'unknown' ? 'r3_verb' : 'r3_verbNow'}_${wireKey(call.toolName)}`;
  const verb = i18n.exists(verbKey) ? t(verbKey) : call.toolName;
  const view = call.view === null ? null : localizeView(t, call.view);
  const target = call.view?.target ?? call.inputSummary;
  const error = call.errorCode !== null ? t(`r3_err_${call.errorCode}`) : null;
  return (
    <details className="tool-row" data-testid={`tool-call-${call.id}`} data-status={call.status}>
      <summary>
        <Icon name={TOOL_ICON[call.toolName] ?? 'tools'} size="sm" />
        <span className="tool-verb">{verb}</span>
        <span className="tool-target mono" title={target}>
          {target}
        </span>
        {call.trustLevel === 'N2' && <span className="tag warn">N2</span>}
        <span className={`tag ${statusClass(call.status)}`}>{t(`r3_status_${call.status}`)}</span>
      </summary>
      <div className="tool-detail">
        {view !== null && view.lines.length > 0 && (
          <dl className="tool-lines">
            {view.lines.map((line) => (
              <div key={line.label}>
                <dt>{line.label}</dt>
                <dd className="mono">{line.value}</dd>
              </div>
            ))}
            {view.cwd !== null && (
              <div>
                <dt>{t('r3_approvalCwd')}</dt>
                <dd className="mono">{view.cwd}</dd>
              </div>
            )}
          </dl>
        )}
        {error !== null && <p className="tool-error">{error}</p>}
        {call.checkpointId !== null && (
          <p className="muted">
            <Icon name="history" size="xs" /> {t('r3_checkpointSaved')}
          </p>
        )}
        {call.resultText !== null && (
          <>
            <span className="lbl-s">{t('r3_resultLabel')}</span>
            <pre className="tool-result mono">{call.resultText}</pre>
            {call.resultTruncated && <p className="muted">{t('r3_resultTruncated')}</p>}
            <p className="muted">{t('r3_untrustedNote')}</p>
          </>
        )}
      </div>
    </details>
  );
}

/** The tool activity of one run, grouped like the V2.4 prototype's tools block. */
export function ToolCallGroup({ calls }: { calls: readonly ToolCallDTO[] }) {
  const { t } = useTranslation();
  if (calls.length === 0) return null;
  const files = calls.filter((call) => call.toolName.startsWith('fs.')).length;
  const commands = calls.filter((call) => call.toolName === 'terminal.run').length;
  const open = calls.some((call) => ACTIVE.has(call.status));
  return (
    <details className="tool-group" open={open || undefined} data-testid="tool-group">
      <summary>
        <Icon name="tools" size="sm" />
        <b>{t('r3_toolsGroup')}</b>
        <span className="muted">
          {[files > 0 ? t('r3_toolsSummaryFiles', { n: files }) : null, commands > 0 ? t('r3_toolsSummaryCommands', { n: commands }) : null]
            .filter((part) => part !== null)
            .join(' · ')}
        </span>
        <Icon name="chevD" size="xs" />
      </summary>
      <div className="tool-rows">
        {calls.map((call) => (
          <CallRow key={call.id} call={call} />
        ))}
      </div>
    </details>
  );
}
