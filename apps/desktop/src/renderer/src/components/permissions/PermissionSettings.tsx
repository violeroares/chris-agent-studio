import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PERMISSION_CAPABILITIES,
  PERMISSION_MODES,
  PERMISSION_VALUES,
  type AgentDTO,
  type PermissionLayer,
  type PermissionScope,
  type ProjectDTO,
} from '@cas/protocol';
import type { WorkspaceClient } from '../workspace/data';
import { usePermissionSettings } from './data';

const lastLooked: { projectId: string | null; agentId: string | null } = { projectId: null, agentId: null };

/** Permission mode and matrix per level (UX-04). Each change is saved on its own. */
export function PermissionSettings({
  client,
  projects,
  agents,
  initialProjectId = null,
}: {
  client: WorkspaceClient | null;
  projects: readonly ProjectDTO[];
  agents: readonly AgentDTO[];
  initialProjectId?: string | undefined | null;
}) {
  const { t } = useTranslation();
  // Kept while the app is open: going elsewhere and back finds the same project and agent.
  const [projectId, setProjectId] = useState<string | null>(initialProjectId ?? lastLooked.projectId);
  const [agentId, setAgentId] = useState<string | null>(lastLooked.agentId);
  useEffect(() => {
    Object.assign(lastLooked, { projectId, agentId });
  }, [projectId, agentId]);
  const { settings, error, refused, save } = usePermissionSettings(client, projectId, agentId);

  const levels: readonly { scope: PermissionScope; target: string | null; layer: PermissionLayer | undefined; enabled: boolean }[] = [
    { scope: 'global', target: null, layer: settings?.global, enabled: true },
    { scope: 'project', target: projectId, layer: settings?.project, enabled: projectId !== null },
    { scope: 'agent', target: agentId, layer: settings?.agent, enabled: agentId !== null },
  ];
  const levelName = (scope: PermissionScope) =>
    t(scope === 'global' ? 'projectedGlobal' : scope === 'project' ? 'wsProject' : 'wsAgent');

  const cell = (
    level: (typeof levels)[number],
    row: string,
    value: string | undefined,
    options: readonly string[],
    label: (option: string) => string,
    next: (option: string) => PermissionLayer,
  ) => (
    <div key={level.scope}>
      <select
        className="sel"
        aria-label={`${row} · ${levelName(level.scope)}`}
        data-testid={`perm-${level.scope}`}
        disabled={client === null || settings === undefined || !level.enabled}
        value={value ?? ''}
        onChange={(event) => void save(level.scope, level.target, next(event.target.value))}
      >
        <option value="">{level.enabled ? t('perm_inherit') : '—'}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {label(option)}
          </option>
        ))}
      </select>
    </div>
  );

  const withMode = (layer: PermissionLayer, mode: string): PermissionLayer => ({
    ...(layer.overrides === undefined ? {} : { overrides: layer.overrides }),
    ...(mode === '' ? {} : { mode: mode as NonNullable<PermissionLayer['mode']> }),
  });
  const withValue = (layer: PermissionLayer, capability: string, value: string): PermissionLayer => {
    const overrides: Record<string, string | undefined> = { ...layer.overrides };
    if (value === '') delete overrides[capability];
    else overrides[capability] = value;
    return { ...layer, overrides: overrides as NonNullable<PermissionLayer['overrides']> };
  };

  return (
    <section data-testid="permission-settings">
      <p className="muted">{t('perm_intro')}</p>
      <div className="row perm-targets">
        <label>
          <span className="muted">{t('wsProject')}</span>
          <select className="sel" data-testid="perm-project-select" value={projectId ?? ''} onChange={(event) => setProjectId(event.target.value || null)}>
            <option value="">—</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="muted">{t('wsAgent')}</span>
          <select className="sel" data-testid="perm-agent-select" value={agentId ?? ''} onChange={(event) => setAgentId(event.target.value || null)}>
            <option value="">—</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {(projectId === null || agentId === null) && <p className="muted" data-testid="perm-disabled-help">{t('perm_disabledHelp')}</p>}
      <div className="table-scroll">
        <div className="grid-table perm-grid effective" data-testid="permission-matrix">
          <div className="hd">{t('v24_actionOrTool')}</div>
          {levels.map((level) => (
            <div className="hd" key={level.scope}>
              {levelName(level.scope)}
            </div>
          ))}
          <div className="hd">{t('perm_effective')}</div>
          <div className="perm-row">
            <div>{t('perm_mode')}</div>
            {levels.map((level) =>
              cell(level, t('perm_mode'), level.layer?.mode, PERMISSION_MODES, (mode) => t(`perm_mode_${mode}`), (mode) =>
                withMode(level.layer ?? {}, mode),
              ),
            )}
            <div data-testid="perm-effective-mode">{settings === undefined ? '—' : t(`perm_mode_${settings.effective.mode}`)}</div>
          </div>
          {PERMISSION_CAPABILITIES.map((capability) => (
            <div className="perm-row" key={capability}>
              <div>{t(`perm_cap_${capability}`)}</div>
              {levels.map((level) =>
                cell(
                  level,
                  t(`perm_cap_${capability}`),
                  level.layer?.overrides?.[capability],
                  PERMISSION_VALUES,
                  (value) => t(`perm_value_${value}`),
                  (value) => withValue(level.layer ?? {}, capability, value),
                ),
              )}
              <div data-testid={`perm-effective-${capability}`}>
                {settings === undefined ? '—' : t(`perm_value_${settings.effective[capability]}`)}
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="muted">{t('perm_always')}</p>
      <p className="muted">{t('perm_n2')}</p>
      {refused && <p className="note err" role="alert">{t('perm_refused')}</p>}
      {error !== undefined && <p className="note err" role="alert">{error}</p>}
    </section>
  );
}
