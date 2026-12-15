import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ThreadSummary } from '@cas/protocol';
import { Icon } from './icons';
import { Menu, type MenuEntry } from './Menu';
import { useProjects, type WorkspaceClient } from './workspace/data';

export type ThreadAction =
  | { readonly kind: 'rename' }
  | { readonly kind: 'delete' }
  | { readonly kind: 'pin'; readonly value: boolean }
  | { readonly kind: 'archive'; readonly value: boolean }
  | { readonly kind: 'move'; readonly projectId: string | null };

export interface ConversationListProps {
  readonly client: WorkspaceClient | null;
  readonly threads: ThreadSummary[] | null;
  readonly activeThreadId: string | null;
  readonly liveThreadIds: ReadonlySet<string>;
  readonly awaitingThreadIds?: ReadonlySet<string> | undefined;
  readonly onOpenThread: (threadId: string) => void;
  readonly onThreadAction?: ((thread: ThreadSummary, action: ThreadAction) => void) | undefined;
}

/** The conversations of the sidebar: pinned, by project, the rest and the archived ones (V2.5 E8). */
export function ConversationList({ client, threads, activeThreadId, liveThreadIds, awaitingThreadIds, onOpenThread, onThreadAction }: ConversationListProps) {
  const { t } = useTranslation();
  const projects = useProjects(client);
  const { reload } = projects;
  // A project created or renamed since the last read shows up with its conversations.
  useEffect(() => reload(), [threads, reload]);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set(['archived']));
  const [menu, setMenu] = useState<{ anchor: HTMLElement; thread: ThreadSummary } | null>(null);
  const projectList = projects.data?.projects ?? [];

  const all = threads ?? [];
  const current = all.filter((thread) => thread.archived !== true);
  const pinned = current.filter((thread) => thread.pinned === true);
  const rest = current.filter((thread) => thread.pinned !== true);
  const groups = projectList
    .map((project) => ({ project, items: rest.filter((thread) => thread.projectId === project.id) }))
    .filter((group) => group.items.length > 0);
  const loose = rest.filter((thread) => !groups.some((group) => group.project.id === thread.projectId));
  const archived = all.filter((thread) => thread.archived === true);

  const row = (thread: ThreadSummary) => (
    <div className={`cv-row${thread.id === activeThreadId ? ' cv-row-act' : ''}`} key={thread.id}>
      <button
        type="button"
        className={`cv-item${thread.id === activeThreadId ? ' act' : ''}`}
        data-testid={`thread-${thread.id}`}
        aria-current={thread.id === activeThreadId ? 'true' : undefined}
        title={thread.title}
        onClick={() => onOpenThread(thread.id)}
      >
        <span className="cv-title">{thread.title}</span>
      </button>
      {/* 0.0.16 (dogfooding): the reserved right-edge slot (Claude Desktop
          parity). The activity dot lives where the three-dot menu lives and
          yields to it on hover/focus, so the menu stays reachable while a run
          goes on; the slot is always present and fixed, so nothing shifts when
          the state changes or the pointer moves. */}
      <span className="cv-tail">
        {awaitingThreadIds?.has(thread.id) === true && (
          <span className="dot warn" role="status" aria-label={t('r3_awaitingApproval')} title={t('r3_awaitingApproval')} data-testid={`thread-awaiting-${thread.id}`} />
        )}
        {liveThreadIds.has(thread.id) && awaitingThreadIds?.has(thread.id) !== true && (
          <span className="dot run" role="status" aria-label={t('generatingAria')} title={t('generatingLabel')} data-testid={`thread-generating-${thread.id}`} />
        )}
        {onThreadAction !== undefined && (
          <button
            type="button"
            className="ib sm cv-more"
            data-testid={`thread-menu-${thread.id}`}
            aria-haspopup="menu"
            aria-label={t('conv_actions', { name: thread.title })}
            onClick={(event) => setMenu({ anchor: event.currentTarget, thread })}
          >
            <Icon name="more" size="xs" />
          </button>
        )}
      </span>
    </div>
  );

  const section = (id: string, label: ReactNode, items: readonly ThreadSummary[]) => (
    <div key={id} data-testid={`conversations-${id}`}>
      <button
        type="button"
        className="sb-sec sb-fold"
        aria-expanded={!folded.has(id)}
        onClick={() =>
          setFolded((previous) => {
            const next = new Set(previous);
            if (!next.delete(id)) next.add(id);
            return next;
          })
        }
      >
        <span>{label}</span>
        <Icon name={folded.has(id) ? 'chevR' : 'chevD'} size="xs" />
      </button>
      {!folded.has(id) && items.map(row)}
    </div>
  );

  const entries: MenuEntry[] = [];
  if (menu !== null && onThreadAction !== undefined) {
    const { thread } = menu;
    const item = (id: string, label: string, icon: 'edit' | 'trash' | 'pin' | 'folder' | 'history', action: ThreadAction): MenuEntry => ({
      id,
      label,
      icon,
      onSelect: () => onThreadAction(thread, action),
    });
    entries.push(
      item('conv-rename', t('conv_rename'), 'edit', { kind: 'rename' }),
      item('conv-pin', t(thread.pinned === true ? 'conv_unpin' : 'conv_pin'), 'pin', { kind: 'pin', value: thread.pinned !== true }),
      item('conv-archive', t(thread.archived === true ? 'conv_restore' : 'conv_archive'), 'history', { kind: 'archive', value: thread.archived !== true }),
    );
    const targets = [
      ...projectList.map((project) => ({ id: project.id as string | null, name: project.name })),
      { id: null, name: t('r2_noProject') },
    ].filter((target) => target.id !== (thread.projectId ?? null));
    if (targets.length > 0) {
      entries.push({ kind: 'header', id: 'conv-move', label: t('conv_moveTo') });
      for (const target of targets) {
        entries.push(item(`conv-move-${target.id ?? 'none'}`, target.name, 'folder', { kind: 'move', projectId: target.id }));
      }
    }
    entries.push({ kind: 'divider', id: 'conv-div' }, item('conv-delete', t('conv_delete'), 'trash', { kind: 'delete' }));
  }

  return (
    <div className="sb-scroll" aria-label={t('conversations')}>
      {pinned.length > 0 && section('pinned', t('conv_pinned'), pinned)}
      {groups.map((group) => section(group.project.id, group.project.name, group.items))}
      {/* The loose group is drawn only when it has conversations: an empty
          «Conversaciones» header is noise. It reappears as soon as one is
          loose again (the list is derived from `threads` on every render). */}
      {loose.length > 0 && section('loose', t('conversations'), loose)}
      {threads !== null && current.length === 0 && <p className="sb-empty muted">{t('noConversations')}</p>}
      {archived.length > 0 && section('archived', t('conv_archived', { count: archived.length }), archived)}
      <Menu anchorEl={menu?.anchor ?? null} entries={entries} width={240} ariaLabel={t('conv_menu')} onClose={() => setMenu(null)} />
    </div>
  );
}
