import { useTranslation } from 'react-i18next';
import type { PermissionLayer } from '@cas/protocol';
import { Icon } from '../icons';
import type { WorkspaceClient } from '../workspace/data';
import { usePermissionSettings } from './data';

/**
 * Shown once after upgrading, where the old "full access" was: it now runs as "accept edits" until
 * the user turns the new full access on, which asks nothing at all (ADR-108).
 */
export function LegacyAccessNotice({ client, projectId, agentId }: { client: WorkspaceClient | null; projectId: string | null; agentId: string | null }) {
  const { t } = useTranslation();
  const { settings, refused, save } = usePermissionSettings(client, projectId, agentId);
  if (settings === undefined) return null;
  const scope = settings.project.legacyFullAccess === true ? 'project' : settings.global.legacyFullAccess === true ? 'global' : null;
  if (scope === null || settings.effective.mode === 'bypass') return null;
  const target = scope === 'project' ? projectId : null;
  const without = ({ legacyFullAccess: _, ...layer }: PermissionLayer): PermissionLayer => layer;
  const layer = without(settings[scope]);
  return (
    <div className="note warn" role="status" data-testid="legacy-access-notice">
      <Icon name="shield" size="sm" />
      <span className="grow">
        {t('perm_legacy')}
        {refused && ` ${t('perm_refused')}`}
      </span>
      <button type="button" className="btn pri sm" data-testid="legacy-enable" onClick={() => void save(scope, target, { ...layer, mode: 'bypass' })}>
        {t('perm_legacyEnable')}
      </button>
      <button type="button" className="btn ghost sm" data-testid="legacy-keep" onClick={() => void save(scope, target, layer)}>
        {t('perm_legacyKeep')}
      </button>
    </div>
  );
}
