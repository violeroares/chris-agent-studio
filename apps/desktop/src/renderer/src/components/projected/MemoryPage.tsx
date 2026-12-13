import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  COMPACTIONS_LIST_METHOD,
  MEMORY_CREATE_METHOD,
  MEMORY_DELETE_METHOD,
  MEMORY_LIST_METHOD,
  MEMORY_UPDATE_METHOD,
  SETTINGS_GET_METHOD,
  SETTINGS_SET_METHOD,
  compactionsListResultSchema,
  contextCompactResultSchema,
  memoryListResultSchema,
  memoryResultSchema,
  settingsGetResultSchema,
  type CompactionDTO,
  type MemoryDTO,
  type ModelRef,
  type ThreadSummary,
} from '@cas/protocol';
import { CompactionProgress } from '../CompactionProgress';
import { compactionErrorText } from '../compaction-error';
import { Icon } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { SettingsRow } from '../SettingsRow';
import { BudgetCard } from '../workspace/budget';
import { compactContext, errorText, useContextPlan, useProjects, useRemote, useThreads, type WorkspaceClient } from '../workspace/data';
import { Chips, Note, ProjectedDialog, SelectSoon } from './ui';

function SelectRow({ name, description, value }: { name: string; description?: string; value?: string }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <SettingsRow name={t(name)} description={description === undefined ? undefined : t(description)} labelFor={id}>
      <SelectSoon id={id} label={name} {...(value === undefined ? {} : { value })} />
    </SettingsRow>
  );
}

/** Conversation picker; falls back to the most recent one. */
function useThreadChoice(client: WorkspaceClient | null) {
  const threads = useThreads(client).data?.threads ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  const thread = threads.find((candidate) => candidate.id === chosen) ?? threads[0] ?? null;
  return { threads, thread, choose: setChosen };
}

function ThreadSelect({ threads, thread, onChange }: {
  threads: readonly ThreadSummary[];
  thread: ThreadSummary | null;
  onChange: (id: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <>
      <label className="lbl-s" htmlFor={id}>
        {t('v24_conversation')}
      </label>
      <select id={id} className="sel wide" value={thread?.id ?? ''} disabled={threads.length === 0} onChange={(e) => onChange(e.target.value)}>
        {threads.length === 0 && <option value="">{t('r2_noConversations')}</option>}
        {threads.map((item) => (
          <option key={item.id} value={item.id}>
            {item.title}
          </option>
        ))}
      </select>
    </>
  );
}

function Context({ client, modelRef }: { client: WorkspaceClient | null; modelRef: ModelRef | null }) {
  const { t } = useTranslation();
  const { threads, thread, choose } = useThreadChoice(client);
  const context = useContextPlan(client, thread?.id ?? null, modelRef);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ text: string; error: boolean } | null>(null);

  const compact = async () => {
    if (client === null || thread === null || modelRef === null) return;
    setBusy(true);
    setOutcome(null);
    try {
      const { compaction } = contextCompactResultSchema.parse(
        await compactContext(client, thread.id, modelRef),
      );
      setOutcome({ text: t(compaction === null ? 'r2_nothingToCompact' : 'r2_compacted'), error: false });
      context.reload();
    } catch (cause) {
      setOutcome({ text: compactionErrorText(cause, t), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="section-row">
        <ThreadSelect
          threads={threads}
          thread={thread}
          onChange={(id) => {
            setOutcome(null);
            choose(id);
          }}
        />
        <span className="push">
          <button
            type="button"
            className="btn sec sm"
            data-testid="context-compact"
            disabled={busy || thread === null || modelRef === null}
            onClick={() => void compact()}
          >
            <Icon name="compress" size="xs" />
            {t(busy ? 'r2_compacting' : 'projectedCompactNow')}
          </button>
          {busy && client !== null && thread !== null && <CompactionProgress client={client} threadId={thread.id} />}
        </span>
      </div>
      {modelRef === null && <p className="muted">{t('r2_chooseModel')}</p>}
      {context.error !== undefined && <p className="note err" role="alert">{context.error}</p>}
      {outcome !== null && (
        <p className={`note${outcome.error ? ' err' : ''}`} role={outcome.error ? 'alert' : 'status'}>
          {outcome.text}
        </p>
      )}
      <BudgetCard plan={context.data?.plan} updatedAt={context.updatedAt} />
      <Note text="r2_reservesLater" />
      <SelectRow name="projectedResponseReserve" description="v24_responseReserveHelp" />
      <SelectRow name="projectedReasoningReserve" description="v24_reasoningReserveHelp" />
      <SettingsRow name={t('setAutoCompact')} description={t('r2_autoCompactHelp')}>
        <span className="tag">{t('r2_alwaysOn')}</span>
      </SettingsRow>
    </>
  );
}

function GlobalInstructions({ client }: { client: WorkspaceClient | null }) {
  const { t } = useTranslation();
  const id = useId();
  const stored = useRemote(client, SETTINGS_GET_METHOD, GLOBAL_KEY, settingsGetResultSchema);
  const [text, setText] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const value = text ?? (typeof stored.data?.value === 'string' ? stored.data.value : '');
  const save = async () => {
    try {
      await client?.request(SETTINGS_SET_METHOD, { ...GLOBAL_KEY, value });
      setOutcome(t('r2_saved'));
    } catch (cause) {
      setOutcome(errorText(cause));
    }
  };
  return (
    <>
      <div className="field spaced">
        <label htmlFor={id}>{t('v24_globalInstructions')}</label>
        <textarea
          id={id}
          data-testid="global-instructions"
          className="inp"
          rows={3}
          maxLength={20000}
          disabled={client === null || stored.data === undefined}
          value={value}
          onChange={(e) => {
            setText(e.target.value);
            setOutcome(null);
          }}
        />
      </div>
      <button type="button" className="btn pri sm" data-testid="global-instructions-save" disabled={text === null} onClick={() => void save()}>
        {t('v24_saveInstructions')}
      </button>
      {outcome !== null && <span className="note" role="status">{outcome}</span>}
    </>
  );
}

const GLOBAL_KEY = { key: 'globalInstructions' };
const SCOPE_FILTERS = ['all', 'projectedGlobal', 'projects'] as const;
const titleOf = (content: string) => content.split('\n')[0]!.trim().slice(0, 80);

function Memories({ client }: { client: WorkspaceClient | null }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [target, setTarget] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [editing, setEditing] = useState<MemoryDTO | null>(null);
  const [removing, setRemoving] = useState<MemoryDTO | null>(null);
  const projects = useProjects(client).data?.projects ?? [];
  const params = {
    ...(filter === 'projectedGlobal' ? { scope: 'global' } : filter === 'projects' ? { scope: 'project' } : {}),
    ...(query.trim() === '' ? {} : { query: query.trim() }),
  };
  const memories = useRemote(client, MEMORY_LIST_METHOD, params, memoryListResultSchema);
  const list = memories.data?.memories;

  const run = async (action: () => Promise<unknown>) => {
    setFailure(null);
    try {
      await action();
      memories.reload();
      return true;
    } catch (cause) {
      setFailure(errorText(cause));
      return false;
    }
  };

  const add = async () => {
    const content = draft.trim();
    if (client === null || content === '') return;
    const added = await run(async () =>
      memoryResultSchema.parse(
        await client.request(MEMORY_CREATE_METHOD, {
          ...(target === '' ? { scope: 'global' } : { scope: 'project', projectId: target }),
          title: titleOf(content),
          content,
        }),
      ),
    );
    if (added) setDraft('');
  };

  return (
    <>
      <Chips items={SCOPE_FILTERS} value={filter} onChange={setFilter} />
      <input className="inp" type="search" maxLength={200} aria-label={t('r2_searchMemory')} placeholder={t('r2_searchMemory')} value={query} onChange={(e) => setQuery(e.target.value)} />
      {(failure ?? memories.error) != null && <p className="note err" role="alert">{failure ?? memories.error}</p>}
      {(client === null || list?.length === 0) && <p className="muted">{t(query.trim() === '' ? 'wsEmptyMemory' : 'r2_noMatches')}</p>}
      <div className="list">
        {list?.map((memory) => (
          <div className="li" key={memory.id}>
            <span className="grow">
              <span className="t prewrap">{memory.content}</span>
              <span className="s">
                <span className="tag">
                  {memory.scope === 'global'
                    ? t('projectedGlobal')
                    : (projects.find((project) => project.id === memory.projectId)?.name ?? t('wsProject'))}
                </span>
                {memory.status === 'suggested' && <span className="tag warn">{t('r2_suggested')}</span>}
              </span>
            </span>
            {memory.status === 'suggested' && (
              <button
                type="button"
                className="btn sec sm"
                aria-label={t('r2_approveNamed', { name: memory.title })}
                onClick={() => void run(async () => client?.request(MEMORY_UPDATE_METHOD, { memoryId: memory.id, status: 'active' }))}
              >
                <Icon name="check" size="xs" />
                {t('r2_approve')}
              </button>
            )}
            <button type="button" className="ib sm" aria-label={t('r2_editNamed', { name: memory.title })} title={t('v24_editMemory')} onClick={() => setEditing(memory)}>
              <Icon name="edit" size="xs" />
            </button>
            <button type="button" className="ib sm" aria-label={t('r2_deleteNamed', { name: memory.title })} title={t('delete')} onClick={() => setRemoving(memory)}>
              <Icon name="trash" size="xs" />
            </button>
          </div>
        ))}
      </div>
      <div className="add-row">
        <input
          className="inp"
          data-testid="memory-new"
          maxLength={4000}
          placeholder={t('v24_memoryAddHint')}
          aria-label={t('v24_newMemory')}
          value={draft}
          disabled={client === null}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add();
          }}
        />
        <select className="sel auto" aria-label={t('projectedScope')} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">{t('projectedGlobal')}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
        <button type="button" className="btn sec" data-testid="memory-add" disabled={client === null || draft.trim() === ''} onClick={() => void add()}>
          {t('v24_add')}
        </button>
      </div>
      <GlobalInstructions client={client} />
      {editing !== null && client !== null && (
        <EditMemoryDialog client={client} memory={editing} onSaved={memories.reload} onClose={() => setEditing(null)} />
      )}
      {removing !== null && client !== null && (
        <ProjectedDialog
          title="r2_deleteMemory"
          submitLabel="delete"
          testId="dialog-delete-memory"
          onClose={() => setRemoving(null)}
          onSubmit={async () => {
            await client.request(MEMORY_DELETE_METHOD, {
              memoryId: removing.id,
              ...(removing.status === 'suggested' ? { reject: true } : {}),
            });
            memories.reload();
          }}
        >
          <p className="prewrap">{removing.content}</p>
        </ProjectedDialog>
      )}
    </>
  );
}

function EditMemoryDialog({ client, memory, onSaved, onClose }: {
  client: WorkspaceClient;
  memory: MemoryDTO;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [content, setContent] = useState(memory.content);
  return (
    <ProjectedDialog
      title="v24_editMemory"
      submitLabel="r2_save"
      testId="dialog-edit-memory"
      onClose={onClose}
      canSubmit={content.trim() !== ''}
      onSubmit={async () => {
        memoryResultSchema.parse(
          await client.request(MEMORY_UPDATE_METHOD, { memoryId: memory.id, title: titleOf(content.trim()), content: content.trim() }),
        );
        onSaved();
      }}
    >
      <div className="field">
        <label htmlFor={id}>{t('memory')}</label>
        <textarea id={id} className="inp" rows={4} maxLength={4000} value={content} onChange={(e) => setContent(e.target.value)} />
      </div>
    </ProjectedDialog>
  );
}

function Decisions() {
  const { t } = useTranslation();
  const id = useId();
  return (
    <>
      <Note text="r2_decisionsLater" />
      <div className="section-row">
        <label className="lbl-s" htmlFor={id}>
          {t('wsProject')}
        </label>
        <SelectSoon id={id} label="wsProject" />
      </div>
      {(
        [
          ['v24_projectDecisions', 'flag', 'projectedEmptyDecisions'],
          ['v24_pendingTasks', 'clock', 'v24_noTodos'],
          ['v24_summaries', 'compress', 'v24_noSummaries'],
        ] as const
      ).map(([title, icon, empty]) => (
        <section key={title}>
          <h2 className="sec">{t(title)}</h2>
          <div className="dec">
            <Icon name={icon} size="sm" />
            <span className="grow">{t(empty)}</span>
          </div>
        </section>
      ))}
    </>
  );
}

const SUMMARY_LISTS = [
  ['goals', 'r2_goals'],
  ['decisions', 'projectedDecisions'],
  ['constraints', 'r2_constraints'],
  ['facts', 'r2_facts'],
  ['files', 'v24_citedFiles'],
  ['pendingTasks', 'v24_pendingTasks'],
  ['openQuestions', 'r2_openQuestions'],
] as const;

function CompactionRow({ compaction }: { compaction: CompactionDTO }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const format = new Intl.NumberFormat(i18n.language);
  return (
    <>
      <div className="li">
        <span className="tile">
          <Icon name="compress" />
        </span>
        <span className="grow">
          <span className="t">
            {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(compaction.createdAt))}
          </span>
          <span className="s">
            {format.format(compaction.tokensBefore)} → {format.format(compaction.tokensAfter)} {t('projectedTokens')}
            {compaction.supersededBy !== null && <> · {t('r2_superseded')}</>}
          </span>
        </span>
        <button type="button" className="btn ghost sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t('v24_seeSummary')}
        </button>
      </div>
      {open && (
        <div className="summary">
          <p className="prewrap">{compaction.summary.narrative}</p>
          {SUMMARY_LISTS.map(([field, label]) =>
            compaction.summary[field].length === 0 ? null : (
              <section key={field}>
                <h3>{t(label)}</h3>
                <ul>
                  {compaction.summary[field].map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            ),
          )}
        </div>
      )}
    </>
  );
}

function Compaction({ client }: { client: WorkspaceClient | null }) {
  const { t } = useTranslation();
  const { threads, thread, choose } = useThreadChoice(client);
  const history = useRemote(client, COMPACTIONS_LIST_METHOD, thread === null ? null : { threadId: thread.id }, compactionsListResultSchema);
  const list = history.data?.compactions;
  return (
    <>
      <p className="muted">{t('r2_originalKept')}</p>
      <h2 className="sec">{t('v24_compactionHistory')}</h2>
      <div className="section-row">
        <ThreadSelect threads={threads} thread={thread} onChange={choose} />
      </div>
      {history.error !== undefined && <p className="note err" role="alert">{history.error}</p>}
      {(thread === null || list?.length === 0) && <p className="muted">{t('r2_noCompactions')}</p>}
      <div className="list">
        {list?.map((compaction) => (
          <CompactionRow key={compaction.id} compaction={compaction} />
        ))}
      </div>
      <h2 className="sec">{t('v24_retention')}</h2>
      <SelectRow name="v24_keepConversations" description="v24_keepConversationsHelp" />
      <SelectRow name="v24_unusedMemories" description="v24_unusedMemoriesHelp" />
    </>
  );
}

export function MemoryPage({ client, modelRef }: { client: WorkspaceClient | null; modelRef: ModelRef | null }) {
  const { t } = useTranslation();
  return (
    <div className="page narrow">
      <header className="ph">
        <div>
          <h1>{t('v24_memoryTitle')}</h1>
          <p>{t('v24_memoryIntro')}</p>
        </div>
      </header>
      <SectionTabs items={['contextTitle', 'memory', 'projectedDecisions', 'projectedCompaction']}>
        {(tab) =>
          tab === 'memory' ? (
            <Memories client={client} />
          ) : tab === 'projectedDecisions' ? (
            <Decisions />
          ) : tab === 'projectedCompaction' ? (
            <Compaction client={client} />
          ) : (
            <Context client={client} modelRef={modelRef} />
          )
        }
      </SectionTabs>
    </div>
  );
}
