import { useState, type MouseEvent } from 'react';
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

type Kind = 'read' | 'search' | 'list' | 'other';
const KINDS: readonly Kind[] = ['read', 'search', 'list', 'other'];
const KIND_LABEL: Readonly<Record<Kind, string>> = {
  read: 'r3_toolsFilterReads',
  search: 'r3_toolsFilterSearches',
  list: 'r3_toolsFilterLists',
  other: 'r3_toolsFilterOther',
};
const kindOf = (name: string): Kind =>
  name === 'fs.read_file' ? 'read' : name === 'fs.search' ? 'search' : name === 'fs.list' ? 'list' : 'other';

/** Rows drawn at first, and how many more each request for earlier ones adds. */
const LATEST_ROWS = 30;
const EARLIER_ROWS = 50;

/**
 * Whether each run's group is open, as the user left it. Kept outside the component: a run's group
 * is drawn again elsewhere when its answer arrives.
 */
const openByRun = new Map<string, boolean>();

const repeatKey = (call: ToolCallDTO): string => `${call.toolName}\n${call.inputSummary}`;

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

function CallRow({ call, repeats }: { call: ToolCallDTO; repeats: number }) {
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
        {repeats > 1 && (
          <span className="tag dash" title={t('r3_toolsRepeated', { n: repeats })}>
            ×{repeats}
          </span>
        )}
        {call.trustLevel === 'N2' && <span className="tag warn">N2</span>}
        <span className={`tag ${statusClass(call.status)}`}>{t(`r3_status_${call.status}`)}</span>
      </summary>
      <div className="tool-detail">
        <p className="tool-path mono" data-testid="tool-path">
          {target}
        </p>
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
  const runId = calls[0]?.runId ?? '';
  const [choice, setChoice] = useState<{ runId: string; open: boolean } | null>(null);
  const [filter, setFilter] = useState<Kind | null>(null);
  /** First row drawn once the user asked for earlier ones; until then the latest are followed. */
  const [from, setFrom] = useState<number | null>(null);
  if (calls.length === 0) return null;
  const files = calls.filter((call) => call.toolName.startsWith('fs.')).length;
  const commands = calls.filter((call) => call.toolName === 'terminal.run').length;
  // Something that waits for the user opens the group once; nothing closes it but the user.
  const waiting = calls.some((call) => call.status === 'pending_approval');
  if (waiting && !openByRun.has(runId)) openByRun.set(runId, true);
  const open = (choice?.runId === runId ? choice.open : openByRun.get(runId)) ?? false;
  const toggle = (event: MouseEvent): void => {
    event.preventDefault();
    openByRun.set(runId, !open);
    setChoice({ runId, open: !open });
  };

  const counts = new Map<Kind, number>();
  const repeats = new Map<string, number>();
  for (const call of calls) {
    counts.set(kindOf(call.toolName), (counts.get(kindOf(call.toolName)) ?? 0) + 1);
    repeats.set(repeatKey(call), (repeats.get(repeatKey(call)) ?? 0) + 1);
  }
  const shown = filter === null ? calls : calls.filter((call) => kindOf(call.toolName) === filter);
  const start = Math.min(from ?? Math.max(0, shown.length - LATEST_ROWS), shown.length);
  const choose = (kind: Kind | null): void => {
    setFilter(kind);
    setFrom(null);
  };
  const chip = (kind: Kind | null, label: string, count: number) => (
    <button
      key={kind ?? 'all'}
      type="button"
      className="btn ghost sm"
      aria-pressed={filter === kind}
      data-testid={`tool-filter-${kind ?? 'all'}`}
      onClick={() => choose(kind)}
    >
      {label} {count}
    </button>
  );
  return (
    <details className="tool-group" open={open} data-testid="tool-group">
      <summary onClick={toggle}>
        <Icon name="tools" size="sm" />
        <b>{t('r3_toolsGroup')}</b>
        <span className="muted">
          {[files > 0 ? t('r3_toolsSummaryFiles', { n: files }) : null, commands > 0 ? t('r3_toolsSummaryCommands', { n: commands }) : null]
            .filter((part) => part !== null)
            .join(' · ')}
        </span>
        <Icon name="chevD" size="xs" />
      </summary>
      {counts.size > 1 && (
        <div className="tool-filters" role="group" aria-label={t('r3_toolsFilter')}>
          {chip(null, t('r3_toolsFilterAll'), calls.length)}
          {KINDS.filter((kind) => counts.has(kind)).map((kind) => chip(kind, t(KIND_LABEL[kind]), counts.get(kind)!))}
        </div>
      )}
      <div className="tool-rows">
        {start > 0 && (
          <button
            type="button"
            className="btn ghost sm tool-earlier"
            data-testid="tool-earlier"
            onClick={() => setFrom(Math.max(0, start - EARLIER_ROWS))}
          >
            {t('r3_toolsShowEarlier', { n: start })}
          </button>
        )}
        {shown.slice(start).map((call) => (
          <CallRow key={call.id} call={call} repeats={repeats.get(repeatKey(call))!} />
        ))}
      </div>
    </details>
  );
}
