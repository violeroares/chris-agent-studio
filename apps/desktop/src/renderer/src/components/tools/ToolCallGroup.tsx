import { useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { ToolCallDTO } from '@cas/protocol';
import { Icon } from '../icons';
import { localizeView } from './localize-view';
import { CommandLine, Diff, hideSecrets } from './CommandLine';
import { fileChanges, fileName, totals } from './changes';
import { LineCounts } from './FileChanges';

const wireKey = (name: string): string => name.replace(/\./g, '_');

type Kind = 'read' | 'search' | 'list' | 'create' | 'edit' | 'command' | 'other';
const KINDS: readonly Kind[] = ['read', 'search', 'list', 'create', 'edit', 'command', 'other'];
const KIND_LABEL: Readonly<Record<Kind, string>> = {
  read: 'r3_toolsFilterReads',
  search: 'r3_toolsFilterSearches',
  list: 'r3_toolsFilterLists',
  create: 'r3_toolsFilterCreates',
  edit: 'r3_toolsFilterEdits',
  command: 'r3_toolsFilterCommands',
  other: 'r3_toolsFilterOther',
};
/** File kinds come from the view title (the stored English one, never localized). */
const kindOf = (call: ToolCallDTO): Kind =>
  call.toolName === 'terminal.run'
    ? 'command'
    : call.toolName === 'fs.write_file'
      ? call.view?.title === 'Create file'
        ? 'create'
        : 'edit'
      : call.toolName === 'fs.edit'
        ? 'edit'
        : call.toolName === 'fs.read_file'
        ? 'read'
        : call.toolName === 'fs.search'
          ? 'search'
          : call.toolName === 'fs.list'
            ? 'list'
            : 'other';

/** Rows drawn at first, and how many more each request for earlier ones adds. */
const LATEST_ROWS = 30;
const EARLIER_ROWS = 50;

/**
 * Whether each group is open, as the user left it. Kept outside the component: a run's group
 * is drawn again elsewhere when its answer arrives.
 */
const openByGroup = new Map<string, boolean>();

const repeatKey = (call: ToolCallDTO): string => `${call.toolName}\n${call.inputSummary}`;

function CallRow({ call, repeats }: { call: ToolCallDTO; repeats: number }) {
  const { t, i18n } = useTranslation();
  // Past tense only once it really ran; waiting, denied or cancelled calls use the infinitive.
  const verbKey = `${call.status === 'succeeded' || call.status === 'failed' || call.status === 'unknown' ? 'r3_verb' : 'r3_verbNow'}_${wireKey(call.toolName)}`;
  const verb = i18n.exists(verbKey) ? t(verbKey) : call.toolName;
  const view = call.view === null ? null : localizeView(t, call.view);
  const command = call.toolName === 'terminal.run';
  const recorded = call.view?.target ?? call.inputSummary;
  const target = command ? hideSecrets(recorded) : recorded;
  // Searches say what was looked for, not only where: the row shows the
  // term (and the file-name pattern) next to the folder, never the path alone.
  const query = call.view?.lines.find((line) => line.label === 'query')?.value;
  const glob = call.view?.lines.find((line) => line.label === 'glob')?.value;
  const globSuffix = glob === undefined || glob === '' ? '' : t('r3_searchGlob', { glob });
  const searched =
    call.toolName === 'fs.search' && query !== undefined && query !== ''
      ? `${shortTarget(target)} · ${t('r3_searchedFor', { query: query.length > 60 ? `${query.slice(0, 57)}…` : query, globSuffix })}`
      : null;
  const error = call.errorCode !== null ? t(`r3_err_${call.errorCode}`) : null;
  const [change] = fileChanges([call]);
  const failed = call.status === 'failed' || call.status === 'denied' || call.status === 'unknown';
  return (
    <details className="tool-row" data-testid={`tool-call-${call.id}`} data-status={call.status}>
      <summary>
        <span className="tool-verb">{verb}</span>
        {searched !== null ? (
          <span className="tool-target" title={target}>
            {searched}
          </span>
        ) : (
          <span className={`tool-target${command ? ' mono' : ''}`} title={target}>
            {command ? target : call.view !== null && /^([A-Za-z]:\\|\/)/.test(target) ? fileName(target) : shortTarget(target)}
          </span>
        )}
        {repeats > 1 && (
          <span className="tool-note" title={t('r3_toolsRepeated', { n: repeats })}>
            ×{repeats}
          </span>
        )}
        {change !== undefined && <LineCounts {...change} />}
        {call.status !== 'succeeded' && <span className={`tool-note${failed ? ' err' : ''}`}>{t(`r3_status_${call.status}`)}</span>}
        <Icon name="chevR" size="xs" />
      </summary>
      <div className="tool-detail">
        {command ? (
          <CommandLine command={target} />
        ) : (
          <p className="tool-path mono" data-testid="tool-path">
            {target}
          </p>
        )}
        {view !== null && (view.lines.length > 0 || view.cwd !== null) && (
          <p className="tool-facts">
            {view.lines.map((line) => `${line.label}: ${line.value}`).concat(view.cwd === null ? [] : [`${t('r3_approvalCwd')}: ${view.cwd}`]).join(' · ')}
          </p>
        )}
        {call.trustLevel === 'N2' && <p className="tool-facts">{t('toolN2')}</p>}
        {error !== null && <p className="tool-error">{error}</p>}
        {call.checkpointId !== null && (
          <p className="tool-facts">
            <Icon name="history" size="xs" /> {t('r3_checkpointSaved')}
          </p>
        )}
        {call.toolName === 'fs.edit' && call.view?.preview != null && <Diff text={call.view.preview} />}
        {call.resultText !== null && (
          <>
            <pre className="tool-result mono" aria-label={t('r3_resultLabel')}>{call.resultText}</pre>
            {call.resultTruncated && <p className="tool-facts">{t('r3_resultTruncated')}</p>}
            <p className="tool-facts">{t('r3_untrustedNote')}</p>
          </>
        )}
      </div>
    </details>
  );
}

type Action = 'read' | 'list' | 'search' | 'create' | 'write' | 'command' | 'other';
const ACTION_OF: Readonly<Record<string, Action>> = {
  'fs.read_file': 'read',
  'fs.list': 'list',
  'fs.search': 'search',
  'fs.write_file': 'write',
  'fs.edit': 'write',
  'terminal.run': 'command',
};

/**
 * One line saying what happened, in the order it first happened. Only what really ran is counted as
 * done; what failed, was refused or is still going is said apart.
 */
function summarize(t: ReturnType<typeof useTranslation>['t'], calls: readonly ToolCallDTO[]): string {
  const done = new Map<Action, number>();
  let failed = 0;
  let pending = 0;
  let awaiting = 0;
  for (const call of calls) {
    if (call.status === 'succeeded') {
      const action = call.view?.title === 'Create file' ? 'create' : (ACTION_OF[call.toolName] ?? 'other');
      done.set(action, (done.get(action) ?? 0) + 1);
    } else if (call.status === 'pending_approval') {
      awaiting += 1;
    } else if (call.status === 'planned' || call.status === 'running') {
      pending += 1;
    } else {
      failed += 1;
    }
  }
  const parts = [...done].map(([action, count]) => t(`r3_did_${action}`, { count }));
  if (pending > 0) parts.push(t('r3_didPending', { count: pending }));
  if (awaiting > 0) parts.push(t('r3_didAwaiting', { count: awaiting }));
  if (failed > 0) parts.push(t('r3_didFailed', { count: failed }));
  const text = parts.join(', ');
  return text === '' ? '' : text[0]!.toUpperCase() + text.slice(1);
}

/** A long absolute path is shortened to its end; the full one is in the detail of the call. */
export function shortTarget(target: string): string {
  if (!/^([A-Za-z]:\\|\\\\|\/)/.test(target) || target.length <= 48) return target;
  return `…\\${target.split(/[\\/]/).filter((part) => part !== '').slice(-2).join('\\')}`;
}

/** Consecutive tool activity of a run, as one quiet line that opens into its operations. */
export function ToolCallGroup({ calls }: { calls: readonly ToolCallDTO[] }) {
  const { t } = useTranslation();
  // Groups of one run are told apart by where in the answer they happened.
  const runId = `${calls[0]?.runId ?? ''}:${calls[0]?.textOffset ?? ''}`;
  const [choice, setChoice] = useState<{ runId: string; open: boolean } | null>(null);
  const [filter, setFilter] = useState<Kind | null>(null);
  /** First row drawn once the user asked for earlier ones; until then the latest are followed. */
  const [from, setFrom] = useState<number | null>(null);
  if (calls.length === 0) return null;
  // Never opened by itself: what waits for the user has its own card.
  const open = (choice?.runId === runId ? choice.open : openByGroup.get(runId)) ?? false;
  const toggle = (event: MouseEvent): void => {
    event.preventDefault();
    openByGroup.set(runId, !open);
    setChoice({ runId, open: !open });
  };

  const counts = new Map<Kind, number>();
  const repeats = new Map<string, number>();
  for (const call of calls) {
    counts.set(kindOf(call), (counts.get(kindOf(call)) ?? 0) + 1);
    repeats.set(repeatKey(call), (repeats.get(repeatKey(call)) ?? 0) + 1);
  }
  const shown = filter === null ? calls : calls.filter((call) => kindOf(call) === filter);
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
        <span className="tool-summary">{summarize(t, calls)}</span>
        <LineCounts {...totals(fileChanges(calls))} />
        <Icon name={open ? 'chevD' : 'chevR'} size="xs" />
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
