import type { ModelRef } from '@cas/protocol';
import type { Route } from '../routes';
import type { ProvidersClient } from './ProvidersCategory';
import { ActivityPage, ToolsPage, UsagePage } from './projected/ActivityPages';
import { AgentsPage } from './projected/AgentsPage';
import { ApprovalsPage } from './projected/ApprovalsPage';
import { ArtifactsPage } from './projected/ArtifactsPage';
import { EnginesPage } from './projected/EnginesPage';
import { MemoryPage } from './projected/MemoryPage';
import { PluginsPage } from './projected/PluginsPage';
import { ProjectsPage, type ProjectChatRenderer } from './projected/ProjectsPage';
import { TasksPage } from './projected/TasksPage';
import type { ToolsClient } from './tools/data';
import type { WorkspaceClient } from './workspace/data';
import type { DetailKind } from './projected/ui';

type ProjectedRoute = Exclude<Route, 'inicio'>;

export interface ProjectedPageProps {
  readonly route: ProjectedRoute;
  readonly openProviders: () => void;
  readonly openSearch: () => void;
  readonly client?: ProvidersClient | null;
  /** Opens a detail view in the right panel. */
  readonly openDetail?: (kind: DetailKind) => void;
  readonly navigate?: (route: Route) => void;
  readonly openSettings?: (category: 'security' | 'tools') => void;
  readonly openDiagnostics?: () => void;
  /** Model selected in the composer; the context budget is computed for it. */
  readonly modelRef?: ModelRef | null;
  readonly onOpenThread?: (threadId: string) => void;
  /** Project to show when the projects page opens. */
  readonly initialProjectId?: string | undefined;
  readonly openProjectId?: string | null | undefined;
  readonly onOpenProjectChange?: ((id: string | null) => void) | undefined;
  readonly onOpenPermissions?: (projectId: string) => void;
  /** Start a new conversation with this text already written. */
  readonly onCreate?: (draft: string) => void;
  /** Open the agent creation dialog on arrival (global search action). */
  readonly startNewAgent?: boolean | undefined;
  /** Increments to open the project's «Context and usage» panel from the top bar. */
  readonly openUsageNonce?: number | undefined;
  readonly onNewConversation?: (projectId: string) => void;
  readonly renderProjectChat?: ProjectChatRenderer | undefined;
}

const noop = (): void => {};

/** Routes every projected section to its own composition (prototype V2.4, full view). */
export function ProjectedPage({
  route,
  openProviders,
  openSearch,
  client = null,
  openDetail = noop,
  navigate = noop,
  openSettings = noop,
  openDiagnostics = noop,
  modelRef = null,
  onOpenThread = noop,
  initialProjectId,
  openProjectId,
  onOpenProjectChange,
  startNewAgent = false,
  openUsageNonce = 0,
  onNewConversation = noop,
  renderProjectChat,
  onOpenPermissions = noop,
  onCreate = noop,
}: ProjectedPageProps) {
  const body = () => {
    switch (route) {
      case 'projects':
        return (
          <ProjectsPage initialProjectId={initialProjectId} openProjectId={openProjectId} onOpenProjectChange={onOpenProjectChange} client={client} navigate={navigate} onOpenThread={onOpenThread} onNewConversation={onNewConversation} onOpenPermissions={onOpenPermissions} modelRef={modelRef} renderProjectChat={renderProjectChat} openUsageNonce={openUsageNonce} />
        );
      case 'artifacts':
        return <ArtifactsPage client={client as WorkspaceClient | null} openSearch={openSearch} onOpenThread={onOpenThread} onCreate={onCreate} />;
      case 'agents':
        return <AgentsPage client={client} startNew={startNewAgent} />;
      case 'tasks':
        return <TasksPage openSearch={openSearch} openTask={() => openDetail('task')} />;
      case 'plugins':
      case 'skills':
        return <PluginsPage initialSkills={route === 'skills'} openConnector={() => openDetail('connector')} />;
      case 'engines':
        return <EnginesPage client={client} openProviders={openProviders} openDiagnostics={openDiagnostics} />;
      case 'memory':
        return <MemoryPage client={client} modelRef={modelRef} />;
      case 'approvals':
        return <ApprovalsPage initialProjectId={initialProjectId} client={client as ToolsClient | null} openSettings={() => openSettings('security')} />;
      case 'tools':
        return <ToolsPage client={client as ToolsClient | null} openSettings={() => openSettings('tools')} />;
      case 'usage':
        return <UsagePage />;
      case 'activity':
        return <ActivityPage />;
    }
  };

  return (
    <div className="projected-page" data-testid={`projected-page-${route}`}>
      {body()}
    </div>
  );
}
