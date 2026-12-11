import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ModelRef, ProjectDTO, ThreadSummary } from '@cas/protocol';
import { highlightParts, recentsOrder, relativeTime, snippetFor, titleMatches } from '../search';
import { Illustration } from './Illustrations';
import { Icon, type IconName } from './icons';

export type SearchPhase = 'idle' | 'loading' | 'ready' | 'error';

const CATEGORY_INFO = {
  all: { label: 'all', icon: null },
  convs: { label: 'conversations', icon: 'chat' },
  projects: { label: 'projects', icon: 'projects' },
  artifacts: { label: 'artifacts', icon: 'artifacts' },
  code: { label: 'code', icon: 'modeCode' },
  tasks: { label: 'tasks', icon: 'tasks' },
} as const satisfies Record<string, { label: string; icon: IconName | null }>;
type CategoryId = keyof typeof CATEGORY_INFO;
const CATEGORIES = Object.keys(CATEGORY_INFO) as CategoryId[];

interface SearchItem {
  readonly icon: IconName;
  readonly title: string;
  readonly sub: string | null;
  readonly subIsSnippet: boolean;
  readonly when: string | null;
  readonly kbd: string | null;
  readonly run: (() => void) | null;
}

interface SearchGroup {
  readonly label: string;
  readonly count: number | null;
  readonly viewAll: CategoryId | null;
  readonly startIndex: number;
  readonly items: SearchItem[];
}

export interface SearchModalProps {
  readonly threads: readonly ThreadSummary[];
  readonly recentIds: readonly string[];
  readonly query: string;
  readonly phase: SearchPhase;
  readonly results: readonly ThreadSummary[];
  readonly contents: ReadonlyMap<string, string>;
  readonly modelRefs: ReadonlyMap<string, ModelRef | null>;
  readonly modelNames: ReadonlyMap<string, string>;
  readonly themeIsDark: boolean;
  readonly onQueryChange: (query: string) => void;
  readonly onOpenThread: (threadId: string) => void;
  readonly projects?: readonly ProjectDTO[];
  readonly onOpenProject?: (projectId: string) => void;
  readonly onNewChat: () => void;
  /** Opens the existing agent creation dialog (R2). */
  readonly onNewAgent?: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenProviders: () => void;
  readonly onCycleTheme: () => void;
  readonly onClose: () => void;
  readonly onRetry: () => void;
}

/**
 * Global search modal (B.4, HANDOFF-R1-UX.md §2): categories «Todo»,
 * «Conversaciones» and, since R2, «Proyectos» have data; recents + quick actions without a query; grouped
 * results with title/content highlighting afterwards. The combobox keeps the
 * focus while the listbox navigates (aria-activedescendant); Escape closes and
 * restores the opener focus; the scrim click closes. Projected categories and
 * the prototype «Estado» selector never render (§9).
 */
export function SearchModal(props: SearchModalProps): ReactElement {
  const {
    threads,
    recentIds,
    query,
    phase,
    results,
    contents,
    modelRefs,
    modelNames,
    themeIsDark,
    onQueryChange,
    onOpenThread,
    projects = [],
    onOpenProject,
    onNewChat,
    onNewAgent,
    onOpenSettings,
    onOpenProviders,
    onCycleTheme,
    onClose,
    onRetry,
  } = props;
  const { t } = useTranslation();
  const [cat, setCat] = useState<CategoryId>('all');
  const [sel, setSel] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const catsRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();
    return () => {
      restoreFocusRef.current?.focus();
    };
  }, []);

  const q = query.trim();
  // Relative dates are snapshotted once per modal session (react-hooks/
  // purity: no Date.now() during render); labels stay stable while open.
  const [now] = useState(() => Date.now());

  const threadItem = (thread: ThreadSummary): SearchItem => {
    const modelRef = modelRefs.get(thread.id) ?? null;
    const modelName =
      modelRef !== null ? modelNames.get(`${modelRef.providerId}:${modelRef.modelId}`) ?? null : null;
    const contentMatch = q !== '' && !titleMatches(thread.title, q);
    const snippet = contentMatch ? snippetFor(contents.get(thread.id) ?? '', q) : null;
    return {
      icon: 'chat',
      title: thread.title,
      sub: contentMatch ? snippet : modelName,
      subIsSnippet: snippet !== null,
      when: thread.lastMessageAt ?? thread.updatedAt,
      kbd: null,
      run: () => {
        onOpenThread(thread.id);
        onClose();
      },
    };
  };

  const projectItem = (project: ProjectDTO): SearchItem => {
    const snippet = q !== '' && !titleMatches(project.name, q) ? snippetFor(project.description, q) : null;
    return {
      icon: 'projects',
      title: project.name,
      sub: snippet ?? t('wsProject'),
      subIsSnippet: snippet !== null,
      when: null,
      kbd: null,
      run: () => {
        onOpenProject?.(project.id);
        onClose();
      },
    };
  };
  const matchingProjects =
    q === ''
      ? projects
      : projects.filter((project) => titleMatches(project.name, q) || titleMatches(project.description, q));

  const actions: SearchItem[] = [
    {
      icon: 'plus',
      title: t('newChat'),
      sub: null,
      subIsSnippet: false,
      when: null,
      kbd: 'Ctrl+N',
      run: () => {
        onNewChat();
        onClose();
      },
    },
    {
      icon: 'sliders',
      title: t('searchActionSettings'),
      sub: null,
      subIsSnippet: false,
      when: null,
      kbd: 'Ctrl+,',
      run: () => {
        onOpenSettings();
        onClose();
      },
    },
    {
      icon: 'cloud',
      title: t('providersAndModels'),
      sub: null,
      subIsSnippet: false,
      when: null,
      kbd: null,
      run: () => {
        onOpenProviders();
        onClose();
      },
    },
    {
      icon: themeIsDark ? 'sun' : 'moon',
      title: t('cycleTheme'),
      sub: null,
      subIsSnippet: false,
      when: null,
      kbd: 'Ctrl+Shift+L',
      run: () => {
        onCycleTheme();
        onClose();
      },
    },
    {
      icon: 'agents',
      title: t('searchFutureAgent'),
      sub: null,
      subIsSnippet: false,
      when: null,
      kbd: null,
      run:
        onNewAgent === undefined
          ? null
          : () => {
              onNewAgent();
              onClose();
            },
    },
  ];

  const projectedActions: SearchItem[] = [
    { icon: 'tasks', title: t('searchFutureTask'), sub: t('searchFutureUnavailable'), subIsSnippet: false, when: null, kbd: null, run: null },
  ];
  const conversationCategory = cat === 'all' || cat === 'convs';
  const contentPhase = conversationCategory ? phase : 'ready';

  const projectCategory = cat === 'projects';
  // Artifacts, code and scheduled tasks have no data source yet.
  const groups: SearchGroup[] = [];
  const pushGroup = (
    label: string,
    count: number | null,
    viewAll: CategoryId | null,
    items: SearchItem[],
  ): void => {
    groups.push({
      label,
      count,
      viewAll,
      startIndex: groups.reduce((sum, group) => sum + group.items.length, 0),
      items,
    });
  };
  if (contentPhase !== 'error') {
    if (q === '') {
      if (conversationCategory) {
        const recent = recentsOrder(recentIds, threads, cat === 'all' ? 5 : 20);
        if (recent.length > 0) {
          pushGroup(t('searchRecents'), null, null, recent.map(threadItem));
        }
      }
      if (projectCategory && projects.length > 0) {
        pushGroup(t('projects'), null, null, projects.slice(0, 20).map(projectItem));
      }
      if (cat === 'all') {
        pushGroup(t('searchQuickActions'), null, null, [...actions, ...projectedActions]);
      }
    } else {
      if (conversationCategory && results.length > 0) {
        const shown = cat === 'all' ? results.slice(0, 5) : results;
        pushGroup(
          t('conversations'),
          results.length,
          cat === 'all' && results.length > 5 ? 'convs' : null,
          shown.map(threadItem),
        );
      }
      if ((cat === 'all' || projectCategory) && matchingProjects.length > 0) {
        const shown = cat === 'all' ? matchingProjects.slice(0, 5) : matchingProjects;
        pushGroup(
          t('projects'),
          matchingProjects.length,
          cat === 'all' && matchingProjects.length > 5 ? 'projects' : null,
          shown.map(projectItem),
        );
      }
      const matching = cat === 'all'
        ? [...actions, ...projectedActions].filter((action) => action.title.toLowerCase().includes(q.toLowerCase()))
        : [];
      if (matching.length > 0) {
        pushGroup(t('searchQuickActions'), null, null, matching);
      }
    }
  }

  const items = groups.flatMap((group) => group.items);
  const selIdx = Math.min(sel, Math.max(0, items.length - 1));

  useEffect(() => {
    const row = dialogRef.current?.querySelector(`[data-sel-idx="${String(selIdx)}"]`);
    if (row instanceof HTMLElement && typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'nearest' });
    }
  }, [selIdx, items.length]);

  const relativeLabel = (iso: string): string => {
    const rel = relativeTime(iso, now);
    if (rel.key === 'relNow') return t('relNow');
    if (rel.key === 'relYesterday') return t('relYesterday');
    return t(rel.key, { count: rel.count });
  };

  const renderParts = (text: string): ReactNode[] =>
    highlightParts(text, q).map((part, index) =>
      part.match ? (
        <mark key={String(index)}>{part.text}</mark>
      ) : (
        <Fragment key={String(index)}>{part.text}</Fragment>
      ),
    );

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const enabled = items.flatMap((item, index) => item.run === null ? [] : [index]);
    const count = enabled.length;
    const current = enabled.indexOf(selIdx);
    if (event.key === 'ArrowDown') {
      setSel(count > 0 ? (enabled[(current + 1) % count] ?? 0) : 0);
      event.preventDefault();
    } else if (event.key === 'ArrowUp') {
      setSel(count > 0 ? (enabled[(Math.max(0, current) - 1 + count) % count] ?? 0) : 0);
      event.preventDefault();
    } else if (event.key === 'Home' && event.ctrlKey) {
      setSel(0);
      event.preventDefault();
    } else if (event.key === 'End' && event.ctrlKey) {
      setSel(enabled.at(-1) ?? 0);
      event.preventDefault();
    } else if (event.key === 'Enter') {
      items[selIdx]?.run?.();
      event.preventDefault();
    } else if (event.key === 'Tab' && !event.shiftKey) {
      catsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
      event.preventDefault();
    }
  };

  const onCatsKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const index = CATEGORIES.indexOf(cat);
    if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? CATEGORIES.length - 1
            : (index + (event.key === 'ArrowRight' ? 1 : -1) + CATEGORIES.length) % CATEGORIES.length;
      setCat(CATEGORIES[next] ?? 'all');
      setSel(0);
      event.preventDefault();
    } else if (event.key === 'ArrowDown' || event.key === 'Tab') {
      inputRef.current?.focus();
      event.preventDefault();
    }
  };

  const onContainerKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === 'Tab') {
      const dialog = dialogRef.current;
      if (dialog !== null && !dialog.contains(document.activeElement)) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    }
  };

  const liveText =
    q === ''
      ? ''
      : items.length === 0
        ? t('searchNoResultsLive')
        : items.length === 1
          ? t('searchResultOne', { count: 1 })
          : t('searchResults', { count: items.length });

  return (
    <div
      className="gs-scrim"
      data-testid="search-scrim"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="gs"
        role="dialog"
        aria-modal="true"
        aria-label={t('search')}
        ref={dialogRef}
        data-testid="search-modal"
        onKeyDown={onContainerKeyDown}
      >
        <div className="gs-in">
          <Icon name="search" />
          <input
            ref={inputRef}
            data-testid="search-input"
            type="text"
            value={query}
            placeholder={t('searchPlaceholder')}
            aria-label={t('search')}
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-expanded="true"
            aria-controls="gs-res"
            aria-autocomplete="list"
            aria-activedescendant={items.length > 0 ? `gs-o${String(selIdx)}` : ''}
            onChange={(event) => {
              onQueryChange(event.target.value);
              setSel(0);
            }}
            onKeyDown={onInputKeyDown}
          />
          <span className="spin" hidden={phase !== 'loading'} data-testid="search-spin" />
          {q !== '' && (
            <button
              type="button"
              className="ib sm"
              data-testid="search-clear"
              aria-label={t('searchClear')}
              onClick={() => {
                onQueryChange('');
                setSel(0);
                inputRef.current?.focus();
              }}
            >
              <Icon name="x" size="sm" />
            </button>
          )}
        </div>
        <div
          className="gs-cats"
          role="tablist"
          aria-label={t('searchCategories')}
          ref={catsRef}
          onKeyDown={onCatsKeyDown}
        >
          {CATEGORIES.map((id) => (
            <button
              key={id}
              type="button"
              className="gs-cat"
              role="tab"
              aria-selected={cat === id}
              tabIndex={cat === id ? 0 : -1}
              data-testid={`search-cat-${id}`}
              onClick={() => {
                setCat(id);
                setSel(0);
                inputRef.current?.focus();
              }}
            >
              {CATEGORY_INFO[id].icon !== null && <Icon name={CATEGORY_INFO[id].icon} />}
              <span>{t(CATEGORY_INFO[id].label)}</span>
              {q !== '' && id === 'convs' && (
                <span className="n" data-testid="search-cat-count">
                  {results.length}
                </span>
              )}
              {q !== '' && id === 'projects' && (
                <span className="n" data-testid="search-cat-count-projects">
                  {matchingProjects.length}
                </span>
              )}
            </button>
          ))}
        </div>
        <div
          className="gs-res"
          id="gs-res"
          role="listbox"
          aria-label={t('search')}
          data-testid="search-res"
          onMouseMove={(event) => {
            const row = (event.target as HTMLElement).closest('[data-sel-idx]');
            if (row !== null) {
              const index = Number(row.getAttribute('data-sel-idx'));
              if (index !== selIdx) setSel(index);
            }
          }}
        >
          {contentPhase === 'loading' && (
            <div data-testid="search-loading" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((index) => (
                <div key={String(index)} className="gs-skel" />
              ))}
            </div>
          )}
          {contentPhase === 'error' && (
            <div className="gs-empty" role="alert" data-testid="search-error">
              <Illustration name="search" />
              <b>{t('searchFailed')}</b>
              <span>{t('searchFailedHelp')}</span>
              <div className="row">
                <button type="button" className="btn pri sm" data-testid="search-retry" onClick={onRetry}>
                  <Icon name="refresh" size="xs" />
                  {t('retry')}
                </button>
              </div>
            </div>
          )}
          {conversationCategory && phase !== 'loading' && phase !== 'error' && q === '' && threads.length === 0 && (
            <div className="gs-empty" role="status" data-testid="search-empty-conversations">
              <Illustration name="conversations" />
              <b>{t('noConversations')}</b>
              <span>{t('searchEmptyConversationsHelp')}</span>
              <div className="row">
                <button
                  type="button"
                  className="btn pri sm"
                  data-testid="search-new-chat"
                  onClick={() => {
                    onNewChat();
                    onClose();
                  }}
                >
                  <Icon name="plus" size="xs" />
                  {t('newChat')}
                </button>
              </div>
            </div>
          )}
          {contentPhase !== 'loading' &&
            contentPhase !== 'error' &&
            groups.map((group) => (
              <Fragment key={String(group.startIndex)}>
                <div className="gs-grp" role="presentation">
                  <span>{group.label}</span>
                  {group.count !== null && <span className="n">{group.count}</span>}
                  <span className="grow" />
                  {group.viewAll !== null && (
                    <button
                      type="button"
                      data-testid="search-view-all"
                      tabIndex={-1}
                      onClick={() => {
                        setCat(group.viewAll ?? 'all');
                        setSel(0);
                        inputRef.current?.focus();
                      }}
                    >
                      {t('searchViewAll')}
                    </button>
                  )}
                </div>
                {group.items.map((item, localIndex) => {
                  const index = group.startIndex + localIndex;
                  return (
                    <button
                      key={String(index)}
                      type="button"
                      className={`gs-row${index === selIdx ? ' on' : ''}`}
                      role="option"
                      id={`gs-o${String(index)}`}
                      aria-selected={index === selIdx}
                      data-sel-idx={index}
                      data-testid={`search-row-${String(index)}`}
                      tabIndex={-1}
                      aria-disabled={item.run === null || undefined}
                      onClick={item.run ?? undefined}
                    >
                      <span className="tile">
                        <Icon name={item.icon} size="sm" />
                      </span>
                      <span className="tx">
                        <span className="t">{renderParts(item.title)}</span>
                        {item.sub !== null && item.sub !== '' && (
                          <span className="s">{item.subIsSnippet ? renderParts(item.sub) : item.sub}</span>
                        )}
                      </span>
                      {item.kbd !== null ? (
                        <span className="r">{item.kbd}</span>
                      ) : item.when !== null ? (
                        <span className="r when">{relativeLabel(item.when)}</span>
                      ) : null}
                      <span className="r k kbd">Enter</span>
                    </button>
                  );
                })}
              </Fragment>
            ))}
          {!conversationCategory && !projectCategory && q === '' && (
            <div className="gs-empty" role="status">
              <Illustration name="search" />
              <b>{t(CATEGORY_INFO[cat].label)}</b>
              <span>{t('searchFutureUnavailable')}</span>
            </div>
          )}
          {projectCategory && q === '' && projects.length === 0 && (
            <div className="gs-empty" role="status">
              <Illustration name="projects" />
              <b>{t('r2_searchNoProjects')}</b>
            </div>
          )}
          {contentPhase !== 'loading' && contentPhase !== 'error' && q !== '' && items.length === 0 && (
            <div className="gs-empty" role="status" data-testid="search-empty-results">
              <Illustration name="search" />
              <b>{t('searchNoResults', { q })}</b>
              <span>{cat === 'all' ? t('searchTryOther') : t('searchTryOtherAll')}</span>
              {cat !== 'all' && (
                <div className="row">
                  <button
                    type="button"
                    className="btn sec sm"
                    data-testid="search-in-all"
                    onClick={() => {
                      setCat('all');
                      setSel(0);
                    }}
                  >
                    {t('searchInAll')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="gs-foot">
          <span>
            <span className="kbd">↑</span>
            <span className="kbd">↓</span>
            {t('searchNav')}
          </span>
          <span>
            <span className="kbd">Enter</span>
            {t('searchOpenRow')}
          </span>
          <span>
            <span className="kbd">Esc</span>
            {t('searchClose')}
          </span>
          <span className="grow" />
        </div>
        <div className="sr" role="status" aria-live="polite" data-testid="search-live">
          {liveText}
        </div>
      </div>
    </div>
  );
}