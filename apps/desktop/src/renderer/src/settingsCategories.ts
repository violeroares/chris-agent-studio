import type { IconName } from './components/icons';

export const SETTINGS_CATEGORIES = [
  { id: 'appearance', labelKey: 'appearance', icon: 'sliders', group: 'available' },
  { id: 'profile', labelKey: 'profile_title', icon: 'agents', group: 'available' },
  { id: 'providers', labelKey: 'providersAndModels', icon: 'cloud', group: 'available' },
  { id: 'lang', labelKey: 'setLanguage', icon: 'lang', group: 'available' },
  { id: 'keys', labelKey: 'setShortcuts', icon: 'keyboard', group: 'available' },
  { id: 'general', labelKey: 'projectedGeneral', icon: 'sliders', group: 'projected' },
  { id: 'tray', labelKey: 'v24_setTray', icon: 'monitor', group: 'projected' },
  { id: 'engines', labelKey: 'projectedLocalEngines', icon: 'chip', group: 'projected' },
  { id: 'agents', labelKey: 'agents', icon: 'agents', group: 'projected' },
  { id: 'context', labelKey: 'setContext', icon: 'brain', group: 'projected' },
  { id: 'tools', labelKey: 'projectedTools', icon: 'tools', group: 'projected' },
  { id: 'security', labelKey: 'setSecurity', icon: 'shield', group: 'projected' },
  { id: 'notifications', labelKey: 'setNotifications', icon: 'bell', group: 'projected' },
  { id: 'storage', labelKey: 'setStorage', icon: 'disk', group: 'projected' },
  { id: 'data', labelKey: 'v24_setData', icon: 'download', group: 'projected' },
  { id: 'updates', labelKey: 'setUpdates', icon: 'update', group: 'projected' },
  { id: 'diagnostics', labelKey: 'panelTabDiag', icon: 'pulse', group: 'projected' },
] as const satisfies ReadonlyArray<{
  id: string;
  labelKey: string;
  icon: IconName;
  group: 'available' | 'projected';
}>;

export type SettingsCategoryId = (typeof SETTINGS_CATEGORIES)[number]['id'];
