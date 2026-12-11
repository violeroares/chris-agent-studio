import type { Route } from '../routes';
import type { ProvidersClient } from './ProvidersCategory';
import { ActivityPage, ToolsPage, UsagePage } from './projected/ActivityPages';
import { AgentsPage } from './projected/AgentsPage';
import { ApprovalsPage } from './projected/ApprovalsPage';
import { ArtifactsPage } from './projected/ArtifactsPage';
import { EnginesPage } from './projected/EnginesPage';
import { MemoryPage } from './projected/MemoryPage';
import { PluginsPage } from './projected/PluginsPage';
import { ProjectsPage } from './projected/ProjectsPage';
import { TasksPage } from './projected/TasksPage';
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
}: ProjectedPageProps) {
  const body = () => {
    switch (route) {
      case 'projects':
        return <ProjectsPage navigate={navigate} />;
      case 'artifacts':
        return <ArtifactsPage openSearch={openSearch} openViewer={() => openDetail('artifact')} />;
      case 'agents':
        return <AgentsPage openAgent={() => openDetail('agent')} />;
      case 'tasks':
        return <TasksPage openSearch={openSearch} openTask={() => openDetail('task')} />;
      case 'plugins':
      case 'skills':
        return <PluginsPage initialSkills={route === 'skills'} openConnector={() => openDetail('connector')} />;
      case 'engines':
        return <EnginesPage client={client} openProviders={openProviders} openDiagnostics={openDiagnostics} />;
      case 'memory':
        return <MemoryPage />;
      case 'approvals':
        return <ApprovalsPage openSettings={() => openSettings('security')} />;
      case 'tools':
        return <ToolsPage openSettings={() => openSettings('tools')} />;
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
