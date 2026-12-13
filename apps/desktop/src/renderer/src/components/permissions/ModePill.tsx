import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PERMISSION_MODES } from '@cas/protocol';
import { Icon } from '../icons';
import { Menu, type MenuEntry } from '../Menu';
import type { WorkspaceClient } from '../workspace/data';
import { usePermissionSettings } from './data';

/** Effective permission mode in the composer, changeable there: for the project, or globally without one. */
export function ModePill({ client, projectId, agentId }: { client: WorkspaceClient | null; projectId: string | null; agentId: string | null }) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { settings, refused, save } = usePermissionSettings(client, projectId, agentId);
  if (settings === undefined) return null;
  const { mode } = settings.effective;
  const layer = (projectId === null ? settings.global : settings.project) ?? {};
  const entries: MenuEntry[] = [
    { kind: 'header', id: 'modes', label: t(projectId === null ? 'perm_modeGlobal' : 'perm_modeProject') },
    ...PERMISSION_MODES.map((item): MenuEntry => ({
      id: item,
      label: t(`perm_mode_${item}`),
      sub: t(`perm_modeHelp_${item}`),
      checked: item === mode,
      onSelect: () => {
        const { legacyFullAccess: _, ...kept } = layer;
        void save(projectId === null ? 'global' : 'project', projectId, { ...kept, mode: item });
      },
    })),
  ];
  const label = t(`perm_mode_${mode}`);
  return (
    <>
      <button
        type="button"
        className={`pill${mode === 'bypass' ? ' warn' : ''}`}
        data-testid="cmp-mode"
        aria-haspopup="menu"
        aria-label={t('perm_modeAria', { mode: label })}
        title={refused ? t('perm_refused') : t(`perm_modeHelp_${mode}`)}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <Icon name="shield" size="sm" />
        <span className="pl">{label}</span>
        <Icon name="chevD" size="xs" />
      </button>
      <Menu anchorEl={anchor} entries={entries} width={340} ariaLabel={t('perm_mode')} onClose={() => setAnchor(null)} />
    </>
  );
}
