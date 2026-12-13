import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentDTO, ContextPlanDTO, ProjectDTO } from '@cas/protocol';
import { Icon } from '../icons';
import { Menu, type MenuEntry } from '../Menu';

/** Agent and project pills of the composer (prototype `agentMenu`, `projMenu`). */
export function AssignmentPills({
  agents,
  projects,
  agentId,
  projectId,
  inThread,
  onAgent,
  onProject,
}: {
  agents: readonly AgentDTO[];
  projects: readonly ProjectDTO[];
  agentId: string | null;
  projectId: string | null;
  /** The project is chosen when the conversation starts. */
  inThread: boolean;
  onAgent: (agent: AgentDTO | null) => void;
  onProject: (project: ProjectDTO | null) => void;
}) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<{ kind: 'agent' | 'project'; anchor: HTMLElement } | null>(null);
  const agent = agents.find((candidate) => candidate.id === agentId);
  const project = projects.find((candidate) => candidate.id === projectId);

  const entries: MenuEntry[] =
    menu?.kind === 'project'
      ? [
          { kind: 'header', id: 'projects', label: t('wsProject') },
          ...projects.map((item): MenuEntry => ({
            id: item.id,
            label: item.name,
            checked: item.id === projectId,
            onSelect: () => onProject(item),
          })),
          { id: 'no-project', label: t('r2_noProject'), checked: project === undefined, onSelect: () => onProject(null) },
        ]
      : [
          { kind: 'header', id: 'agents', label: t('wsAgent') },
          ...agents.map((item): MenuEntry => ({
            id: item.id,
            label: item.name,
            sub: item.role === '' ? undefined : item.role,
            checked: item.id === agentId,
            onSelect: () => onAgent(item),
          })),
          { id: 'no-agent', label: t('r2_noAgent'), checked: agent === undefined, onSelect: () => onAgent(null) },
        ];

  return (
    <>
      {!inThread && projects.length > 0 && (
        <button
          type="button"
          className="pill"
          data-testid="cmp-project"
          aria-haspopup="menu"
          title={t('wsProject')}
          onClick={(event) => setMenu({ kind: 'project', anchor: event.currentTarget })}
        >
          <Icon name="folder" size="sm" />
          <span className="pl">{project?.name ?? t('r2_noProject')}</span>
          <Icon name="chevD" size="xs" />
        </button>
      )}
      {agents.length > 0 && (
        <button
          type="button"
          className="pill"
          data-testid="cmp-agent"
          aria-haspopup="menu"
          title={t('wsAgent')}
          onClick={(event) => setMenu({ kind: 'agent', anchor: event.currentTarget })}
        >
          <Icon name="user" size="sm" />
          <span className="pl">{agent?.name ?? t('r2_noAgent')}</span>
          <Icon name="chevD" size="xs" />
        </button>
      )}
      <Menu
        anchorEl={menu?.anchor ?? null}
        entries={entries}
        width={280}
        ariaLabel={t(menu?.kind === 'project' ? 'wsProject' : 'wsAgent')}
        onClose={() => setMenu(null)}
      />
    </>
  );
}

/** Share of the window taken by the next request, output reservation included. */
export function contextShare(plan: ContextPlanDTO): number | null {
  if (plan.contextWindow === null) return null;
  const used = plan.estimatedInputTokens + (plan.reservedOutputTokens ?? 0);
  return Math.min(100, Math.round((used / plan.contextWindow) * 100));
}

const RADIUS = 9;
const LENGTH = 2 * Math.PI * RADIUS;

/** Context indicator (HANDOFF-R1-UX §4.7): hidden when the window is unknown. */
export function ContextRing({ plan }: { plan: ContextPlanDTO }) {
  const { t } = useTranslation();
  const share = contextShare(plan);
  if (share === null) return null;
  const label = t('r2_contextUsed', { n: share });
  return (
    <span className={`ctx-ring${share >= 80 ? ' warn' : ''}`} role="img" aria-label={label} title={label} data-testid="context-ring">
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
        <circle className="track" cx="12" cy="12" r={RADIUS} />
        <circle className="value" cx="12" cy="12" r={RADIUS} strokeDasharray={`${(share / 100) * LENGTH} ${LENGTH}`} />
      </svg>
    </span>
  );
}
