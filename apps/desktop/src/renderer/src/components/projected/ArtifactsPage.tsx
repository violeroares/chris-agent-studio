import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { useTranslation } from 'react-i18next';
import {
  ARTIFACT_KINDS,
  ARTIFACTS_GET_METHOD,
  ARTIFACTS_LIST_METHOD,
  ARTIFACTS_PIN_METHOD,
  ARTIFACTS_REMOVE_METHOD,
  artifactsGetResultSchema,
  artifactsListResultSchema,
  type ArtifactDetail,
  type ArtifactKind,
  type ArtifactSummary,
} from '@cas/protocol';
import { MarkdownBody } from '../../markdown';
import { Icon, type IconName } from '../icons';
import type { WorkspaceClient } from '../workspace/data';
import { useProjects } from '../workspace/data';
import { Chips, EmptyState, PageHeader } from './ui';

export const ARTIFACT_ICONS: Record<ArtifactKind, IconName> = { document: 'doc', code: 'code', data: 'table' };

/** The library of saved results (V2.5 E12, UX-22). */
export function ArtifactsPage({
  client,
  openSearch,
  onOpenThread,
  onCreate,
}: {
  client: WorkspaceClient | null;
  openSearch: () => void;
  onOpenThread: (threadId: string) => void;
  /** Starts a conversation asking the agent for one of these. */
  onCreate: (draft: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<ArtifactSummary[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [project, setProject] = useState('');
  const [order, setOrder] = useState<'recent' | 'title'>('recent');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [open, setOpen] = useState<ArtifactDetail | null>(null);
  const [deleting, setDeleting] = useState<ArtifactSummary | null>(null);
  const projects = useProjects(client).data?.projects ?? [];

  const call = useCallback(
    async (method: string, params: unknown): Promise<unknown> => {
      if (client === null) return undefined;
      setFailure(null);
      try {
        return await client.request(method, params);
      } catch (cause) {
        setFailure(cause instanceof Error ? cause.message : String(cause));
        return undefined;
      }
    },
    [client],
  );
  const load = useCallback(async () => {
    const parsed = artifactsListResultSchema.safeParse(await call(ARTIFACTS_LIST_METHOD, {}));
    if (parsed.success) setItems(parsed.data.artifacts);
  }, [call]);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const show = async (id: string): Promise<void> => {
    const parsed = artifactsGetResultSchema.safeParse(await call(ARTIFACTS_GET_METHOD, { id }));
    if (parsed.success) setOpen(parsed.data);
  };
  const projectName = (id: string | null): string | undefined => projects.find((entry) => entry.id === id)?.name;
  const date = (value: string): string => new Date(value).toLocaleDateString(i18n.language);
  const needle = query.trim().toLocaleLowerCase();
  const visible = (items ?? [])
    .filter((item) => filter === 'all' || `artifact_${item.kind}` === filter)
    .filter((item) => project === '' || item.projectId === project)
    .filter((item) => needle === '' || `${item.title}\n${item.preview}`.toLocaleLowerCase().includes(needle))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (order === 'title' ? a.title.localeCompare(b.title, i18n.language) : b.updatedAt.localeCompare(a.updatedAt)));

  if (open !== null) {
    const { artifact, content } = open;
    return (
      <div className="page art-view" data-testid="artifact-view">
        <div className="row">
          <button type="button" className="btn ghost sm" onClick={() => setOpen(null)}>
            <Icon name="chevL" size="sm" />
            {t('artifacts')}
          </button>
          <span className="grow" />
          <button type="button" className="btn sec sm" onClick={() => void navigator.clipboard?.writeText(content).catch(() => undefined)}>
            {t('copyResponse')}
          </button>
          {artifact.threadId !== null && (
            <button type="button" className="btn sec sm" onClick={() => onOpenThread(artifact.threadId!)}>
              {t('artifact_openThread')}
            </button>
          )}
        </div>
        <h2>{artifact.title}</h2>
        {/* Shown as text: nothing in an artifact is ever run. */}
        {artifact.kind === 'document' ? <MarkdownBody text={content} /> : <pre className="art-code">{content}</pre>}
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title="artifacts"
        description="artifact_intro"
        actions={
          <button type="button" className="btn sec" onClick={openSearch}>
            <Icon name="search" size="sm" />
            {t('search')}
          </button>
        }
      />
      <div className="art-new">
        {ARTIFACT_KINDS.map((kind) => (
          <button key={kind} type="button" className="btn sec sm" data-testid={`artifact-new-${kind}`} onClick={() => onCreate(t(`artifact_ask_${kind}`))}>
            <Icon name={ARTIFACT_ICONS[kind]} size="sm" />
            {t(`artifact_new_${kind}`)}
          </button>
        ))}
      </div>
      <Chips items={['all', ...ARTIFACT_KINDS.map((kind) => `artifact_${kind}`)]} value={filter} onChange={setFilter} />
      <div className="art-tools">
        <input className="inp" type="search" data-testid="artifact-search" aria-label={t('artifact_search')} placeholder={t('artifact_search')} value={query} onChange={(event) => setQuery(event.target.value)} />
        <select className="inp" aria-label={t('wsProject')} value={project} onChange={(event) => setProject(event.target.value)}>
          <option value="">{t('artifact_allProjects')}</option>
          {projects.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
        <select className="inp" aria-label={t('artifact_order')} value={order} onChange={(event) => setOrder(event.target.value === 'title' ? 'title' : 'recent')}>
          <option value="recent">{t('artifact_recent')}</option>
          <option value="title">{t('artifact_byTitle')}</option>
        </select>
        <button type="button" className="btn ghost sm" aria-pressed={view === 'list'} onClick={() => setView(view === 'grid' ? 'list' : 'grid')}>
          {t(view === 'grid' ? 'artifact_asList' : 'artifact_asGrid')}
        </button>
      </div>
      {failure !== null && <p className="note err" role="alert">{failure}</p>}
      {items !== null && visible.length === 0 && <EmptyState art="artifacts" text={items.length === 0 ? 'v24_artifactsEmpty' : 'projectedEmptyArtifactType'} />}
      <ul className={view === 'grid' ? 'art-lib grid' : 'art-lib'}>
        {visible.map((item) => (
          <li key={item.id}>
            <button type="button" className="art-open" onClick={() => void show(item.id)}>
              <Icon name={ARTIFACT_ICONS[item.kind]} />
              <span className="art-meta">
                <b>{item.title}</b>
                <small>
                  {[t(`artifact_${item.kind}`), projectName(item.projectId), date(item.updatedAt), item.pinned ? t('artifact_pinned') : undefined].filter(Boolean).join(' · ')}
                </small>
                {view === 'grid' && <span className="art-preview">{item.preview}</span>}
              </span>
            </button>
            <span className="art-actions">
              <button type="button" className="ib sm" title={t(item.pinned ? 'artifact_unpin' : 'artifact_pin')} aria-label={t(item.pinned ? 'artifact_unpin' : 'artifact_pin')} aria-pressed={item.pinned} onClick={() => void call(ARTIFACTS_PIN_METHOD, { id: item.id, pinned: !item.pinned }).then(load)}>
                <Icon name="pin" size="sm" />
              </button>
              <button
                type="button"
                className="ib sm"
                title={t('artifact_delete')}
                aria-label={t('artifact_delete')}
                onClick={() => {
                  setDeleting(item);
                }}
              >
                <Icon name="trash" size="sm" />
              </button>
            </span>
          </li>
        ))}
      </ul>
      {deleting !== null && (
        <ConfirmDialog
          title={t('artifact_delete')}
          message={t('artifact_deleteConfirm', { title: deleting.title })}
          confirm={t('artifact_delete')}
          onConfirm={() => {
            void call(ARTIFACTS_REMOVE_METHOD, { id: deleting.id }).then(load);
            setDeleting(null);
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
