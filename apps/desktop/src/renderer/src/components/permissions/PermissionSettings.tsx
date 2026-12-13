import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PERMISSION_EFFECTS,
  PERMISSION_MODES,
  permissionRuleSchema,
  type AgentDTO,
  type PermissionEffect,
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

  const withMode = ({ legacyFullAccess: _, ...layer }: PermissionLayer, mode: string): PermissionLayer => {
    const { mode: __, ...rest } = layer;
    return mode === '' ? rest : { ...rest, mode: mode as NonNullable<PermissionLayer['mode']> };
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
            {levels.map((level) => (
              <div key={level.scope}>
                <select
                  className="sel"
                  aria-label={`${t('perm_mode')} · ${levelName(level.scope)}`}
                  data-testid={`perm-${level.scope}`}
                  disabled={client === null || settings === undefined || !level.enabled}
                  value={level.layer?.mode ?? ''}
                  onChange={(event) => void save(level.scope, level.target, withMode(level.layer ?? {}, event.target.value))}
                >
                  <option value="">{level.enabled ? t('perm_inherit') : '—'}</option>
                  {PERMISSION_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {t(`perm_mode_${mode}`)}
                    </option>
                  ))}
                </select>
              </div>
            ))}
            <div data-testid="perm-effective-mode">{settings === undefined ? '—' : t(`perm_mode_${settings.effective.mode}`)}</div>
          </div>
        </div>
      </div>
      {settings !== undefined && <p className="muted">{t(`perm_modeHelp_${settings.effective.mode}`)}</p>}
      <h3>{t('perm_rules')}</h3>
      <p className="muted">{t('perm_rulesHelp')}</p>
      {levels
        .filter((level) => level.enabled && level.layer !== undefined)
        .map((level) => (
          <fieldset key={`${level.scope}-${level.target ?? ''}`} className="perm-rules">
            <legend>{levelName(level.scope)}</legend>
            {PERMISSION_EFFECTS.filter((effect) => level.scope !== 'agent' || effect !== 'allow').map((effect) => (
              <RuleList
                key={`${effect}:${(level.layer?.rules?.[effect] ?? []).join('\n')}`}
                label={t(`perm_rules_${effect}`)}
                testId={`perm-rules-${level.scope}-${effect}`}
                rules={level.layer?.rules?.[effect] ?? []}
                onSave={(rules) => void save(level.scope, level.target, withRules(level.layer ?? {}, effect, rules))}
              />
            ))}
          </fieldset>
        ))}
      <p className="muted">{t('perm_n2')}</p>
      {refused && <p className="note err" role="alert">{t('perm_refused')}</p>}
      {error !== undefined && <p className="note err" role="alert">{error}</p>}
    </section>
  );
}

const withRules = (layer: PermissionLayer, effect: PermissionEffect, rules: string[]): PermissionLayer => ({
  ...layer,
  rules: { ...layer.rules, [effect]: rules },
});

/** One rule per line, saved when the field is left; a line that is not a rule is pointed out. */
function RuleList({ label, testId, rules, onSave }: { label: string; testId: string; rules: readonly string[]; onSave: (rules: string[]) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(rules.join('\n'));
  const [invalid, setInvalid] = useState<string | null>(null);
  const commit = () => {
    const next = text.split('\n').map((line) => line.trim()).filter((line) => line !== '');
    const wrong = next.find((line) => !permissionRuleSchema.safeParse(line).success);
    setInvalid(wrong ?? null);
    if (wrong === undefined && next.join('\n') !== rules.join('\n')) onSave(next);
  };
  return (
    <label>
      <span className="muted">{label}</span>
      <textarea
        className="inp mono"
        data-testid={testId}
        rows={Math.min(6, Math.max(2, text.split('\n').length))}
        value={text}
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
      />
      {invalid !== null && <span className="note err" role="alert">{t('perm_ruleInvalid', { rule: invalid })}</span>}
    </label>
  );
}
