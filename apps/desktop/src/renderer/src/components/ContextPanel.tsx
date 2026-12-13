import { useRef, useState, type KeyboardEvent } from 'react';
import type { ModelRef } from '@cas/protocol';
import type { WorkspaceClient } from './workspace/data';
import { useTranslation } from 'react-i18next';
import { RP_CODE_TABS, RP_CONTEXT_TAB, type RpCodeTabId } from '../panels';
import { GitPanel } from './workspace/git-panel';
import { Icon } from './icons';
import { ArtifactHead, DETAIL_TITLES, DetailBody, type ArtifactView } from './projected/details';
import type { DetailKind } from './projected/ui';
import { CodePanelBody, ContextBody } from './WorkspacePanels';

/** `ctx`: chat/work context panel; `code`: the faithful code tab strip. */
export type ContextPanelVariant = 'ctx' | 'work' | 'code';

export interface ContextPanelProps {
  readonly open: boolean;
  readonly fullscreen?: boolean;
  readonly max: boolean;
  /** True while a conversation is open: changes the honest empty note. */
  readonly hasConversation: boolean;
  readonly variant: ContextPanelVariant;
  /** Detail view opened from a projected page; replaces the mode content. */
  readonly detail?: DetailKind | null;
  /** Code tab requested from outside the panel; the nonce marks each new request. */
  readonly codeTabRequest?: { readonly tab: RpCodeTabId; readonly nonce: number } | null;
  readonly onOpenMemory?: () => void;
  /** Open conversation and model whose context budget the panel shows. */
  readonly client?: WorkspaceClient | null;
  readonly threadId?: string | null;
  readonly modelRef?: ModelRef | null;
  readonly onToggleMax: () => void;
  readonly onClose: () => void;
}

export function ContextPanel({
  open,
  fullscreen = false,
  max,
  hasConversation,
  variant,
  detail = null,
  codeTabRequest = null,
  onOpenMemory,
  client = null,
  threadId = null,
  modelRef = null,
  onToggleMax,
  onClose,
}: ContextPanelProps) {
  const { t } = useTranslation();
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const [codeTab, setCodeTab] = useState<RpCodeTabId>('files');
  const [seenRequest, setSeenRequest] = useState(0);
  if (codeTabRequest !== null && codeTabRequest.nonce !== seenRequest) {
    setSeenRequest(codeTabRequest.nonce);
    setCodeTab(codeTabRequest.tab);
  }
  // The context of the conversation: the whole panel outside Code, one tab in it (UX-07).
  const context = (
    <ContextBody
      key={threadId}
      hasConversation={hasConversation}
      onOpenMemory={onOpenMemory}
      client={open ? client : null}
      threadId={threadId}
      modelRef={modelRef}
    />
  );
  const [artifactView, setArtifactView] = useState<ArtifactView>('preview');
  const isCode = detail === null && variant === 'code';
  const tabs = codeTab === 'ctx' ? [RP_CONTEXT_TAB, ...RP_CODE_TABS] : RP_CODE_TABS;
  const maxLabel = t(max ? 'restorePanel' : 'maximizePanel');

  const onTabsKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!isCode || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const index = tabs.findIndex((item) => item.id === codeTab);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) %
            tabs.length;
    const target = tabs[next];
    if (target === undefined) {
      return;
    }
    setCodeTab(target.id);
    tabsRef.current?.querySelector<HTMLElement>(`[data-testid="rp-code-tab-${target.id}"]`)?.focus();
  };

  const controls = (
    <>
      <button
        type="button"
        className="ib sm"
        data-testid="rp-max-btn"
        aria-pressed={max}
        aria-label={maxLabel}
        title={maxLabel}
        hidden={fullscreen}
        onClick={onToggleMax}
      >
        <Icon name={max ? 'minimize' : 'maximize'} size="sm" />
      </button>
      <button
        type="button"
        className="ib sm"
        data-testid="rp-close-btn"
        aria-label={t('closePanel')}
        title={t('closePanel')}
        onClick={onClose}
      >
        <Icon name="x" size="sm" />
      </button>
    </>
  );

  return (
    <aside
      className={`rp${fullscreen ? ' fullscreen' : ''}`}
      data-testid="rp-panel"
      hidden={!open}
      aria-label={t('contextPanel')}
    >
      <div className="rp-head">
        {detail === 'artifact' ? (
          <ArtifactHead view={artifactView} onView={setArtifactView} />
        ) : isCode ? (
          <div
            className="rp-tabs"
            role="tablist"
            aria-label={t('contextPanel')}
            ref={tabsRef}
            onKeyDown={onTabsKeyDown}
          >
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                className="rp-tab"
                role="tab"
                aria-selected={item.id === codeTab}
                tabIndex={item.id === codeTab ? 0 : -1}
                data-testid={`rp-code-tab-${item.id}`}
                title={item.id === codeTab ? undefined : t(item.labelKey)}
                onClick={() => setCodeTab(item.id)}
              >
                <Icon name={item.icon} size="sm" />
                <span className="tl">{t(item.labelKey)}</span>
              </button>
            ))}
          </div>
        ) : (
          <b className="rp-title grow">{t(detail === null ? 'contextTitle' : DETAIL_TITLES[detail])}</b>
        )}
        {controls}
      </div>
      <div className="rp-body">
        {detail !== null ? (
          <DetailBody kind={detail} artifactView={artifactView} />
        ) : isCode && (codeTab === 'git' || codeTab === 'diff') && client !== null && threadId !== null ? (
          // One view of the repository serves both tabs: a change opens its diff in place.
          <div className="code-view" data-testid={`code-panel-${codeTab}`}>
            <GitPanel client={client} threadId={threadId} />
          </div>
        ) : isCode && codeTab !== 'ctx' ? (
          <CodePanelBody tab={codeTab} />
        ) : (
          context
        )}
      </div>
    </aside>
  );
}