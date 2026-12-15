import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PROJECT_DOCS_CREATE_METHOD,
  PROJECT_DOCS_DELETE_METHOD,
  PROJECT_DOCS_LIST_METHOD,
  PROJECT_DOCS_UPDATE_METHOD,
  PROJECT_FILES_LIST_METHOD,
  PROJECT_FILES_PICK_METHOD,
  PROJECT_FILES_REMOVE_METHOD,
  PROJECT_FOLDER_ENTRIES_METHOD,
  PROJECT_PINS_ADD_METHOD,
  PROJECT_PINS_LIST_METHOD,
  PROJECT_PINS_REMOVE_METHOD,
  RESOURCE_PREVIEW_METHOD,
  projectDocResultSchema,
  projectDocsListResultSchema,
  projectFilesListResultSchema,
  projectFilesPickResultSchema,
  projectFolderEntriesResultSchema,
  projectPinsListResultSchema,
  projectResourceKey,
  resourcePreviewResultSchema,
  type ArtifactSummary,
  type ProjectDTO,
  type ProjectDocDTO,
  type ProjectFileDTO,
  type ProjectPinDTO,
  type ProjectPinRef,
} from '@cas/protocol';
import { MarkdownBody } from '../../markdown';
import { formatBytes } from '../attachment-helpers';
import { Icon, type IconName } from '../icons';
import { Menu, type MenuEntry } from '../Menu';
import { relativeTime } from '../workspace/budget';
import { errorText, useRemote, type WorkspaceClient } from '../workspace/data';
import { Note, ProjectedDialog } from './ui';

/**
 * The project's Contexto tab (Claude Desktop structure): every resource the
 * project holds, in one honest list — incorporated files, documentation,
 * artifacts and the folders linked to the project — with pins, search,
 * filter, sort and a wide viewer that renders Markdown instead of raw text.
 *
 * Linked folders stay visibly theirs: clicking a row manages them in
 * Project Settings → Environment; the explicit browse action navigates inside
 * this panel. Browsing goes through the Core Host's PathGuard, so what is
 * listed is exactly what the person authorized. Nothing here is sent to the
 * model: seeing a resource is not consuming it.
 */

/** The native dialogs wait for the person, however long it takes. */
const DIALOG_TIMEOUT_MS = 30 * 60_000;

type View = { kind: 'root' } | { kind: 'folder'; folderId: string; path: string };
type Filter = 'all' | 'files' | 'docs' | 'artifacts' | 'folders';
type SortMode = 'name' | 'modified';

type ViewerTarget =
  | { kind: 'folderFile'; folderId: string; path: string; name: string }
  | { kind: 'projectFile'; file: ProjectFileDTO }
  | { kind: 'doc'; doc: ProjectDocDTO };

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'];
const CODE_EXTENSIONS = [
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rs', 'go', 'java', 'c', 'h', 'cpp', 'cs', 'rb', 'php', 'sh',
  'ps1', 'sql', 'html', 'css', 'scss', 'json', 'yaml', 'yml', 'toml', 'xml',
];
const DOC_EXTENSIONS = ['pdf', 'doc', 'docx', 'txt', 'rtf', 'odt'];

function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}

function iconForName(name: string): IconName {
  const ext = extOf(name);
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  if (CODE_EXTENSIONS.includes(ext)) return 'code';
  if (DOC_EXTENSIONS.includes(ext)) return 'doc';
  return 'file';
}

function basenameOf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] ?? trimmed;
}

/** The pin row as the protocol's reference shape (DTOs carry nullables). */
function pinRefOf(pin: ProjectPinDTO): ProjectPinRef {
  return {
    kind: pin.kind,
    ...(pin.folderId !== null ? { folderId: pin.folderId } : {}),
    ...(pin.path !== null ? { path: pin.path } : {}),
    ...(pin.docId !== null ? { docId: pin.docId } : {}),
    ...(pin.fileId !== null ? { fileId: pin.fileId } : {}),
  };
}

interface Row {
  key: string;
  name: string;
  icon: IconName;
  typeLabel: string;
  sizeBytes: number | null;
  modifiedAt: string | null;
  onOpen: () => void;
  menu: (anchor: HTMLElement) => void;
}

function ContextRow({ row, menuLabel }: { row: Row; menuLabel: string }): ReactNode {
  const { i18n } = useTranslation();
  return (
    <div className="project-context-row" data-testid="project-context-row">
      <button type="button" className="project-context-row-open" onClick={row.onOpen}>
        <Icon name={row.icon} size="sm" />
        <span className="project-context-row-name">{row.name}</span>
        <span className="project-context-row-meta">
          <span className="project-context-type">{row.typeLabel}</span>
          {row.sizeBytes !== null && <span>{formatBytes(row.sizeBytes)}</span>}
        </span>
        {row.modifiedAt !== null && (
          <time dateTime={row.modifiedAt} title={row.modifiedAt}>
            {relativeTime(row.modifiedAt, i18n.language)}
          </time>
        )}
      </button>
      <button
        type="button"
        className="ib sm"
        aria-label={menuLabel}
        aria-haspopup="menu"
        onClick={(event) => row.menu(event.currentTarget)}
      >
        <Icon name="more" size="sm" />
      </button>
    </div>
  );
}

function SectionHead({
  icon,
  title,
  action,
}: {
  icon: IconName;
  title: string;
  action?: { readonly label: string; readonly icon: IconName; readonly onClick: () => void } | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div className="project-context-section-head">
      <Icon name={icon} size="xs" />
      <h3>{t(title)}</h3>
      {action !== undefined && (
        <button
          type="button"
          className="ib sm"
          aria-label={t(action.label)}
          title={t(action.label)}
          onClick={action.onClick}
        >
          <Icon name={action.icon} size="xs" />
        </button>
      )}
    </div>
  );
}

/** Editing a project document (RF-PROJ-10): the same dialog the list used. */
function DocDialog({
  client,
  projectId,
  doc,
  onSaved,
  onClose,
}: {
  client: WorkspaceClient;
  projectId: string;
  doc: ProjectDocDTO | null;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [title, setTitle] = useState(doc?.title ?? '');
  const [content, setContent] = useState(doc?.content ?? '');
  const save = async () => {
    const input = { title: title.trim(), content };
    projectDocResultSchema.parse(
      doc === null
        ? await client.request(PROJECT_DOCS_CREATE_METHOD, { projectId, ...input })
        : await client.request(PROJECT_DOCS_UPDATE_METHOD, { docId: doc.id, ...input }),
    );
    onSaved();
  };
  return (
    <ProjectedDialog
      title={doc === null ? 'r2_newDoc' : 'r2_editDoc'}
      submitLabel="r2_save"
      testId="dialog-doc"
      wide
      onClose={onClose}
      onSubmit={save}
      canSubmit={title.trim() !== ''}
    >
      <div className="field">
        <label htmlFor={`${id}-title`}>{t('wsName')}</label>
        <input
          id={`${id}-title`}
          data-testid="doc-title"
          className="inp"
          maxLength={160}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-content`}>{t('r2_docContent')}</label>
        <textarea
          id={`${id}-content`}
          data-testid="doc-content"
          className="inp mono"
          rows={12}
          maxLength={200000}
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
      </div>
      <Note text="r2_docNote" />
    </ProjectedDialog>
  );
}

export function ProjectContext({
  client,
  project,
  artifacts,
  onOpenArtifact,
  onOpenArtifactThread,
  onEditProject,
  onManageEnvironment,
}: {
  client: WorkspaceClient;
  project: ProjectDTO;
  artifacts: readonly ArtifactSummary[];
  /** Opens the existing artifact dialog (the viewer the project already has). */
  onOpenArtifact: (id: string) => void;
  /** Follows a real artifact → conversation link, when it exists. */
  onOpenArtifactThread: (threadId: string) => void;
  onEditProject: () => void;
  onManageEnvironment: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<View>({ kind: 'root' });
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<SortMode>('name');
  const [menu, setMenu] = useState<{ anchor: HTMLElement; entries: MenuEntry[]; id: string } | null>(null);
  const [viewer, setViewer] = useState<ViewerTarget | null>(null);
  const [removingFile, setRemovingFile] = useState<ProjectFileDTO | null>(null);
  const [removingDoc, setRemovingDoc] = useState<ProjectDocDTO | null>(null);
  const [editingDoc, setEditingDoc] = useState<ProjectDocDTO | 'new' | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pins = useRemote(client, PROJECT_PINS_LIST_METHOD, { projectId: project.id }, projectPinsListResultSchema);
  const files = useRemote(client, PROJECT_FILES_LIST_METHOD, { projectId: project.id }, projectFilesListResultSchema);
  const docs = useRemote(client, PROJECT_DOCS_LIST_METHOD, { projectId: project.id }, projectDocsListResultSchema);
  const folder = view.kind === 'folder' ? project.folders.find((entry) => entry.id === view.folderId) : undefined;
  const entries = useRemote(
    client,
    PROJECT_FOLDER_ENTRIES_METHOD,
    view.kind === 'folder' && folder !== undefined ? { projectId: project.id, folderId: view.folderId, path: view.path } : null,
    projectFolderEntriesResultSchema,
  );
  const previewParams =
    viewer === null
      ? null
      : viewer.kind === 'doc'
        ? null
        : viewer.kind === 'projectFile'
          ? { projectId: project.id, fileId: viewer.file.id }
          : { projectId: project.id, folderId: viewer.folderId, path: viewer.path };
  const preview = useRemote(client, RESOURCE_PREVIEW_METHOD, previewParams, resourcePreviewResultSchema);

  const pinList = pins.data?.pins ?? [];
  const fileList = files.data?.files ?? [];
  const docList = docs.data?.docs ?? [];
  const error = pins.error ?? files.error ?? docs.error ?? entries.error ?? preview.error ?? undefined;

  const navigate = (next: View): void => {
    setView(next);
    setFilter('all');
    setQuery('');
  };
  const explore = (folderId: string): void => navigate({ kind: 'folder', folderId, path: '' });

  const run = (action: () => Promise<unknown>): void => {
    void action().then(
      () => setWarning(null),
      (cause) => setWarning(errorText(cause)),
    );
  };

  const togglePin = (ref: ProjectPinRef): void => {
    const key = projectResourceKey(ref);
    const existing = pinList.find((pin) => projectResourceKey(pinRefOf(pin)) === key);
    run(async () => {
      if (existing !== undefined) {
        await client.request(PROJECT_PINS_REMOVE_METHOD, { pinId: existing.id });
      } else {
        await client.request(PROJECT_PINS_ADD_METHOD, {
          projectId: project.id,
          kind: ref.kind,
          ...(ref.folderId !== undefined ? { folderId: ref.folderId } : {}),
          ...(ref.path !== undefined ? { path: ref.path } : {}),
          ...(ref.docId !== undefined ? { docId: ref.docId } : {}),
          ...(ref.fileId !== undefined ? { fileId: ref.fileId } : {}),
        });
      }
      pins.reload();
    });
  };
  const pinFor = (ref: ProjectPinRef): ProjectPinDTO | undefined => {
    const key = projectResourceKey(ref);
    return pinList.find((pin) => projectResourceKey(pinRefOf(pin)) === key);
  };
  const pinMenuEntry = (ref: ProjectPinRef): MenuEntry => ({
    id: 'pin',
    label: t(pinFor(ref) === undefined ? 'ctxPin' : 'ctxUnpin'),
    icon: 'pin',
    onSelect: () => togglePin(ref),
  });

  const incorporate = (): void => {
    run(async () => {
      const result = projectFilesPickResultSchema.parse(
        await client.request(PROJECT_FILES_PICK_METHOD, { projectId: project.id }, { timeoutMs: DIALOG_TIMEOUT_MS }),
      );
      files.reload();
      setNotice(result.skipped > 0 ? t('ctxPickSkipped', { count: result.skipped }) : null);
    });
  };

  const matches = (name: string): boolean =>
    query.trim() === '' ||
    name.toLocaleLowerCase(i18n.language).includes(query.trim().toLocaleLowerCase(i18n.language));
  const bySort = <T extends { name: string; modifiedAt: string | null }>(rows: T[]): T[] =>
    [...rows].sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name, i18n.language)
        : (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '') || a.name.localeCompare(b.name, i18n.language),
    );

  // ---------------------------------------------------------------- root rows

  const fileRows: Row[] = bySort(
    fileList
      .filter((file) => matches(file.name))
      .map((file) => ({
        key: file.id,
        name: file.name,
        icon: iconForName(file.name),
        typeLabel: extOf(file.name).toUpperCase() || t('ctxTypeFile'),
        sizeBytes: file.sizeBytes,
        modifiedAt: file.createdAt,
        onOpen: () => setViewer({ kind: 'projectFile', file }),
        menu: (anchor) =>
          setMenu({
            anchor,
            id: 'row',
            entries: [
              { id: 'open', label: t('ctxOpen'), icon: 'eye', onSelect: () => setViewer({ kind: 'projectFile', file }) },
              pinMenuEntry({ kind: 'projectFile', fileId: file.id }),
              { kind: 'divider', id: 'sep' },
              {
                id: 'remove',
                label: t('ctxRemoveFile'),
                icon: 'trash',
                danger: true,
                onSelect: () => setRemovingFile(file),
              },
            ],
          }),
      })),
  );

  const docRows: Row[] = bySort(
    docList
      .filter((doc) => matches(doc.title))
      .map((doc) => ({
        key: doc.id,
        name: doc.title,
        icon: 'md' as IconName,
        typeLabel: 'MD',
        sizeBytes: null,
        modifiedAt: doc.updatedAt,
        onOpen: () => setViewer({ kind: 'doc', doc }),
        menu: (anchor) =>
          setMenu({
            anchor,
            id: 'row',
            entries: [
              { id: 'edit', label: t('edit'), icon: 'edit', onSelect: () => setEditingDoc(doc) },
              pinMenuEntry({ kind: 'doc', docId: doc.id }),
              { kind: 'divider', id: 'sep' },
              { id: 'remove', label: t('delete'), icon: 'trash', danger: true, onSelect: () => setRemovingDoc(doc) },
            ],
          }),
      })),
  );

  const artifactRows: Row[] = bySort(
    artifacts
      .filter((artifact) => matches(artifact.title))
      .map((artifact) => ({
        key: artifact.id,
        name: artifact.title,
        icon: 'artifacts' as IconName,
        typeLabel: t('ctxTypeArtifact'),
        sizeBytes: null,
        modifiedAt: artifact.updatedAt,
        onOpen: () => onOpenArtifact(artifact.id),
        menu: (anchor) =>
          setMenu({
            anchor,
            id: 'row',
            entries: [
              { id: 'open', label: t('ctxOpen'), icon: 'eye', onSelect: () => onOpenArtifact(artifact.id) },
              ...(artifact.threadId === null
                ? []
                : [
                    {
                      id: 'thread',
                      label: t('ctxOpenThread'),
                      icon: 'chat' as IconName,
                      onSelect: () => onOpenArtifactThread(artifact.threadId as string),
                    },
                  ]),
            ],
          }),
      })),
  );

  const pinnedRows: Row[] = pinList
    .map((pin): Row | null => {
      const unpin: MenuEntry = {
        id: 'unpin',
        label: t('ctxUnpin'),
        icon: 'pin',
        onSelect: () => togglePin(pinRefOf(pin)),
      };
      switch (pin.kind) {
        case 'folder': {
          const target = project.folders.find((entry) => entry.id === pin.folderId);
          if (target === undefined) return null;
          return {
            key: pin.id,
            name: basenameOf(target.path),
            icon: target.kind === 'repo' ? 'branch' : 'folder',
            typeLabel: t('ctxTypeFolder'),
            sizeBytes: null,
            modifiedAt: null,
            onOpen: () => explore(target.id),
            menu: (anchor) => setMenu({ anchor, id: 'row', entries: [unpin] }),
          };
        }
        case 'file': {
          const path = pin.path ?? '';
          return {
            key: pin.id,
            name: basenameOf(path),
            icon: iconForName(path),
            typeLabel: extOf(path).toUpperCase() || t('ctxTypeFile'),
            sizeBytes: null,
            modifiedAt: null,
            onOpen: () =>
              setViewer({ kind: 'folderFile', folderId: pin.folderId ?? '', path, name: basenameOf(path) }),
            menu: (anchor) => setMenu({ anchor, id: 'row', entries: [unpin] }),
          };
        }
        case 'doc': {
          const target = docList.find((doc) => doc.id === pin.docId);
          if (target === undefined) return null;
          return {
            key: pin.id,
            name: target.title,
            icon: 'md',
            typeLabel: 'MD',
            sizeBytes: null,
            modifiedAt: target.updatedAt,
            onOpen: () => setViewer({ kind: 'doc', doc: target }),
            menu: (anchor) => setMenu({ anchor, id: 'row', entries: [unpin] }),
          };
        }
        case 'projectFile': {
          const target = fileList.find((file) => file.id === pin.fileId);
          if (target === undefined) return null;
          return {
            key: pin.id,
            name: target.name,
            icon: iconForName(target.name),
            typeLabel: extOf(target.name).toUpperCase() || t('ctxTypeFile'),
            sizeBytes: target.sizeBytes,
            modifiedAt: target.createdAt,
            onOpen: () => setViewer({ kind: 'projectFile', file: target }),
            menu: (anchor) => setMenu({ anchor, id: 'row', entries: [unpin] }),
          };
        }
      }
    })
    .filter((row): row is Row => row !== null);

  const entryRows: Row[] = bySort(
    (entries.data?.entries ?? [])
      .filter((entry) => matches(entry.name))
      .filter((entry) => filter === 'all' || (filter === 'files' ? entry.kind === 'file' : entry.kind === 'folder'))
      .map((entry) => ({
        key: entry.path,
        name: entry.name,
        icon: entry.kind === 'folder' ? ('folder' as IconName) : iconForName(entry.name),
        typeLabel:
          entry.kind === 'folder' ? t('ctxTypeFolder') : extOf(entry.name).toUpperCase() || t('ctxTypeFile'),
        sizeBytes: entry.sizeBytes,
        modifiedAt: entry.modifiedAt,
        onOpen: () =>
          entry.kind === 'folder'
            ? navigate({ kind: 'folder', folderId: view.kind === 'folder' ? view.folderId : '', path: entry.path })
            : setViewer({
                kind: 'folderFile',
                folderId: view.kind === 'folder' ? view.folderId : '',
                path: entry.path,
                name: entry.name,
              }),
        menu: (anchor) =>
          setMenu({
            anchor,
            id: 'row',
            entries:
              entry.kind === 'folder'
                ? [
                    {
                      id: 'open',
                      label: t('ctxOpen'),
                      icon: 'eye',
                      onSelect: () => navigate({ kind: 'folder', folderId: view.kind === 'folder' ? view.folderId : '', path: entry.path }),
                    },
                    pinMenuEntry({ kind: 'file', folderId: view.kind === 'folder' ? view.folderId : '', path: entry.path }),
                  ]
                : [
                    {
                      id: 'open',
                      label: t('ctxOpen'),
                      icon: 'eye',
                      onSelect: () =>
                        setViewer({
                          kind: 'folderFile',
                          folderId: view.kind === 'folder' ? view.folderId : '',
                          path: entry.path,
                          name: entry.name,
                        }),
                    },
                    pinMenuEntry({ kind: 'file', folderId: view.kind === 'folder' ? view.folderId : '', path: entry.path }),
                  ],
          }),
      })),
  );

  // ---------------------------------------------------------------- viewer

  const viewerName =
    viewer === null
      ? ''
      : viewer.kind === 'doc'
        ? viewer.doc.title
        : viewer.kind === 'projectFile'
          ? viewer.file.name
          : viewer.name;
  const viewerIsMarkdown =
    viewer !== null && (viewer.kind === 'doc' || (viewer.kind === 'folderFile' && extOf(viewer.name) === 'md'));

  const previewBody = (): ReactNode => {
    if (viewer === null) return null;
    if (viewer.kind === 'doc') return <MarkdownBody text={viewer.doc.content} />;
    if (preview.error !== undefined) {
      return (
        <p className="note err" role="alert">
          {preview.error}
        </p>
      );
    }
    const data = preview.data;
    if (data === undefined) return <p className="muted">…</p>;
    if (data.kind === 'image') {
      return <img className="project-context-viewer-img" src={data.dataUrl} alt={viewerName} />;
    }
    if (data.kind === 'text') {
      return (
        <>
          {data.truncated && <Note icon="info" text="ctxPreviewTruncated" />}
          {viewerIsMarkdown ? <MarkdownBody text={data.text} /> : <pre className="project-context-viewer-pre">{data.text}</pre>}
        </>
      );
    }
    if (data.kind === 'none') {
      if (data.reason === 'too_large') {
        return (
          <p className="note">
            <Icon name="info" size="xs" />
            <span>{t('ctxPreviewTooLarge', { size: formatBytes(data.sizeBytes) })}</span>
          </p>
        );
      }
      return (
        <p className="note">
          <Icon name="info" size="xs" />
          <span>{data.reason === 'missing' ? t('ctxPreviewMissing') : t('ctxPreviewUnsupported')}</span>
        </p>
      );
    }
    return null;
  };

  // ------------------------------------------------------------- rendering

  const addMenu: MenuEntry[] = [
    { id: 'incorporate', label: t('ctxIncorporateFiles'), icon: 'upload', onSelect: incorporate },
    { id: 'link', label: t('ctxLinkFolder'), icon: 'folder', onSelect: onManageEnvironment },
  ];
  const filterEntries: MenuEntry[] = (view.kind === 'folder'
    ? (['all', 'files', 'folders'] as const)
    : (['all', 'files', 'docs', 'artifacts', 'folders'] as const)
  ).map((value) => ({
    id: value,
    label: t(value === 'all' ? 'ctxFilterAll' : value === 'files' ? 'ctxProjectFiles' : value === 'docs' ? 'v24_documentation' : value === 'artifacts' ? 'artifacts' : 'ctxFilterFolders'),
    checked: filter === value,
    onSelect: () => setFilter(value),
  }));
  const sortEntries: MenuEntry[] = [
    { id: 'name', label: t('ctxSortName'), checked: sort === 'name', onSelect: () => setSort('name') },
    { id: 'modified', label: t('ctxSortModified'), checked: sort === 'modified', onSelect: () => setSort('modified') },
  ];

  const showSection = (wanted: Filter): boolean => filter === 'all' || filter === wanted;
  const nothingShown =
    view.kind === 'root' &&
    pinnedRows.length === 0 &&
    (showSection('files') ? fileRows.length : 0) +
      (showSection('docs') ? docRows.length : 0) +
      (showSection('artifacts') ? artifactRows.length : 0) +
      (showSection('folders') ? project.folders.length : 0) ===
      0;

  return (
    <div className="project-context" data-testid="project-context">
      <header className="project-context-head">
        {view.kind === 'root' ? (
          <h2>{t('ctxAllFiles')}</h2>
        ) : (
          <nav className="project-context-crumbs" aria-label={t('ctxAllFiles')}>
            <button type="button" onClick={() => navigate({ kind: 'root' })}>
              <Icon name="chevL" size="xs" />
              {t('ctxAllFiles')}
            </button>
            {folder !== undefined && (
              <>
                <Icon name="chevR" size="xs" />
                <button type="button" onClick={() => navigate({ kind: 'folder', folderId: view.folderId, path: '' })}>
                  {basenameOf(folder.path)}
                </button>
              </>
            )}
            {view.kind === 'folder' &&
              view.path
                .split('/')
                .filter((segment) => segment !== '')
                .map((segment, index, segments) => (
                  <span className="project-context-crumb" key={`${index}-${segment}`}>
                    <Icon name="chevR" size="xs" />
                    <button
                      type="button"
                      onClick={() => navigate({ kind: 'folder', folderId: view.folderId, path: segments.slice(0, index + 1).join('/') })}
                    >
                      {segment}
                    </button>
                  </span>
                ))}
          </nav>
        )}
        <span className="grow" />
        <div className="project-context-actions">
          {view.kind === 'root' && (
            <button
              type="button"
              className="ib sm"
              aria-label={t('ctxAddResource')}
              title={t('ctxAddResource')}
              aria-haspopup="menu"
              aria-expanded={menu?.id === 'add'}
              onClick={(event) => setMenu({ anchor: event.currentTarget, id: 'add', entries: addMenu })}
            >
              <Icon name="plus" size="sm" />
            </button>
          )}
          <button
            type="button"
            className="ib sm"
            aria-label={t('ctxSearchFiles')}
            title={t('ctxSearchFiles')}
            aria-pressed={searchOpen}
            onClick={() => {
              setSearchOpen(!searchOpen);
              if (searchOpen) setQuery('');
            }}
          >
            <Icon name="search" size="sm" />
          </button>
          <button
            type="button"
            className="ib sm"
            aria-label={t('ctxFilter')}
            title={t('ctxFilter')}
            aria-haspopup="menu"
            aria-expanded={menu?.id === 'filter'}
            onClick={(event) => setMenu({ anchor: event.currentTarget, id: 'filter', entries: filterEntries })}
          >
            <Icon name="filter" size="sm" />
          </button>
          <button
            type="button"
            className="ib sm"
            aria-label={t('projectedSort')}
            title={t('projectedSort')}
            aria-haspopup="menu"
            aria-expanded={menu?.id === 'sort'}
            onClick={(event) => setMenu({ anchor: event.currentTarget, id: 'sort', entries: sortEntries })}
          >
            <Icon name="sort" size="sm" />
          </button>
        </div>
      </header>

      {searchOpen && (
        <label className="project-search-field">
          <Icon name="search" size="sm" />
          <input
            autoFocus
            type="search"
            aria-label={t('ctxSearchFiles')}
            placeholder={t('ctxSearchFiles')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      )}

      {error !== undefined && (
        <p className="note err" role="alert">
          {error}
        </p>
      )}
      {warning !== null && (
        <p className="note err" role="alert">
          {warning}
        </p>
      )}
      {notice !== null && (
        <p className="note">
          <Icon name="info" size="xs" />
          <span>{notice}</span>
          <button type="button" className="ib sm" aria-label={t('v24_close')} onClick={() => setNotice(null)}>
            <Icon name="x" size="xs" />
          </button>
        </p>
      )}

      {view.kind === 'root' ? (
        <>
          {project.description !== '' && <p className="project-description">{project.description}</p>}
          <section className="project-context-instructions" aria-label={t('ctxInstructions')}>
            <div className="project-context-instructions-head">
              <Icon name="md" size="sm" />
              <h3>{t('ctxInstructions')}</h3>
              <span className="grow" />
              <button
                type="button"
                className="ib sm"
                aria-label={t('projectEditInstructions')}
                title={t('projectEditInstructions')}
                onClick={onEditProject}
              >
                <Icon name="edit" size="sm" />
              </button>
            </div>
            {project.instructions.trim() !== '' ? (
              <p className="prewrap">{project.instructions}</p>
            ) : (
              <p className="muted">{t('ctxInstructionsEmpty')}</p>
            )}
          </section>

          {pinnedRows.length > 0 && (
            <section className="project-context-section" aria-label={t('projectPinnedHeading')}>
              <SectionHead icon="pin" title="projectPinnedHeading" />
              {pinnedRows.map((row) => (
                <ContextRow key={row.key} row={row} menuLabel={t('ctxUnpin')} />
              ))}
            </section>
          )}

          {showSection('files') && (
            <section className="project-context-section" aria-label={t('ctxProjectFiles')}>
              <SectionHead icon="file" title="ctxProjectFiles" />
              {fileRows.length === 0 && <p className="muted">{t('ctxNoFiles')}</p>}
              {fileRows.map((row) => (
                <ContextRow key={row.key} row={row} menuLabel={t('projectActions')} />
              ))}
            </section>
          )}

          {showSection('docs') && (
            <section className="project-context-section" aria-label={t('v24_documentation')}>
              <SectionHead
                icon="md"
                title="v24_documentation"
                action={{ label: 'r2_newDoc', icon: 'plus', onClick: () => setEditingDoc('new') }}
              />
              {docRows.length === 0 && <p className="muted">{t('v24_noDocs')}</p>}
              {docRows.map((row) => (
                <ContextRow key={row.key} row={row} menuLabel={t('projectActions')} />
              ))}
            </section>
          )}

          {showSection('artifacts') && (
            <section className="project-context-section" aria-label={t('artifacts')}>
              <SectionHead icon="artifacts" title="artifacts" />
              {artifactRows.length === 0 && <p className="muted">{t('ctxNoFiles')}</p>}
              {artifactRows.map((row) => (
                <ContextRow key={row.key} row={row} menuLabel={t('projectActions')} />
              ))}
            </section>
          )}

          {showSection('folders') && (
            <section className="project-context-section" aria-label={t('ctxLocalFolders')}>
              <SectionHead
                icon="laptop"
                title="ctxLocalFolders"
                action={{ label: 'ctxManageEnvironment', icon: 'gear', onClick: onManageEnvironment }}
              />
              {project.folders.length === 0 && <p className="muted">{t('ctxNoFiles')}</p>}
              {project.folders
                .filter((entry) => matches(basenameOf(entry.path)))
                .map((entry) => (
                  <div className="project-context-folder-row" key={entry.id}>
                    <button
                      type="button"
                      className="project-context-folder-open"
                      title={entry.path}
                      onClick={onManageEnvironment}
                    >
                      <Icon name={entry.kind === 'repo' ? 'branch' : 'folder'} size="sm" />
                      <span className="project-context-row-name">{basenameOf(entry.path)}</span>
                      <span className="project-context-row-meta">
                        <span className="project-context-type mono">{entry.path}</span>
                        <span>
                          {t(
                            !entry.trusted
                              ? 'v26_untrusted'
                              : entry.access === 'write'
                                ? 'r3_accessWrite'
                                : 'r3_accessRead',
                          )}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ib sm"
                      aria-label={`${t('ctxExplore')}: ${basenameOf(entry.path)}`}
                      title={t('ctxExplore')}
                      onClick={() => explore(entry.id)}
                    >
                      <Icon name="eye" size="sm" />
                    </button>
                    <button
                      type="button"
                      className="ib sm"
                      aria-label={t('projectActions')}
                      aria-haspopup="menu"
                      onClick={(event) =>
                        setMenu({
                          anchor: event.currentTarget,
                          id: 'row',
                          entries: [
                            { id: 'explore', label: t('ctxExplore'), icon: 'eye', onSelect: () => explore(entry.id) },
                            pinMenuEntry({ kind: 'folder', folderId: entry.id }),
                            { kind: 'divider', id: 'sep' },
                            { id: 'manage', label: t('ctxManageEnvironment'), icon: 'gear', onSelect: onManageEnvironment },
                          ],
                        })
                      }
                    >
                      <Icon name="more" size="sm" />
                    </button>
                  </div>
                ))}
            </section>
          )}

          {nothingShown && <p className="muted">{t('ctxNoFiles')}</p>}
        </>
      ) : (
        <section className="project-context-section" aria-label={folder === undefined ? '' : basenameOf(folder.path)}>
          {folder === undefined ? (
            <div className="project-context-folder-gone">
              <p className="note err" role="alert">
                {t('ctxFolderGone')}
              </p>
              <button type="button" className="btn ghost sm" onClick={() => navigate({ kind: 'root' })}>
                <Icon name="chevL" size="xs" />
                {t('ctxAllFiles')}
              </button>
            </div>
          ) : (
            <>
              {entries.error !== undefined && (
                <p className="note err" role="alert">
                  {entries.error}
                </p>
              )}
              {(entries.data?.entries.length ?? 0) === 0 && entries.data !== undefined && (
                <p className="muted">{t('ctxEmptyFolder')}</p>
              )}
              {entries.data?.truncated === true && <Note icon="info" text="ctxListTruncated" />}
              {entryRows.map((row) => (
                <ContextRow key={row.key} row={row} menuLabel={t('projectActions')} />
              ))}
            </>
          )}
        </section>
      )}

      <Menu
        anchorEl={menu?.anchor ?? null}
        entries={menu?.entries ?? []}
        onClose={() => setMenu(null)}
        width={216}
        ariaLabel={t('projectActions')}
      />

      {viewer !== null && (
        <ProjectedDialog
          title="ctxViewer"
          submitLabel="v24_close"
          testId="project-context-viewer"
          wide
          readOnly
          onClose={() => setViewer(null)}
        >
          <h3 className="project-context-viewer-title">{viewerName}</h3>
          {previewBody()}
        </ProjectedDialog>
      )}

      {removingFile !== null && (
        <ProjectedDialog
          title="ctxRemoveFile"
          submitLabel="delete"
          testId="dialog-remove-project-file"
          onClose={() => setRemovingFile(null)}
          onSubmit={async () => {
            await client.request(PROJECT_FILES_REMOVE_METHOD, { fileId: removingFile.id });
            files.reload();
            pins.reload();
            setRemovingFile(null);
          }}
        >
          <p>{t('ctxRemoveFileConfirm', { name: removingFile.name })}</p>
          <Note text="ctxRemoveFileNote" />
        </ProjectedDialog>
      )}

      {removingDoc !== null && (
        <ProjectedDialog
          title="r2_deleteDoc"
          submitLabel="delete"
          testId="dialog-delete-doc"
          onClose={() => setRemovingDoc(null)}
          onSubmit={async () => {
            await client.request(PROJECT_DOCS_DELETE_METHOD, { docId: removingDoc.id });
            docs.reload();
            pins.reload();
            setRemovingDoc(null);
          }}
        >
          <p>{t('r2_deleteDocConfirm', { name: removingDoc.title })}</p>
        </ProjectedDialog>
      )}

      {editingDoc !== null && (
        <DocDialog
          client={client}
          projectId={project.id}
          doc={editingDoc === 'new' ? null : editingDoc}
          onSaved={() => {
            docs.reload();
            setEditingDoc(null);
          }}
          onClose={() => setEditingDoc(null)}
        />
      )}
    </div>
  );
}