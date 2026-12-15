import type { ThreadMode } from '@cas/protocol';
import type { IconName } from './components/icons';

export type Route =
  'inicio' | 'projects' | 'artifacts' | 'agents' | 'tasks' | 'plugins' | 'skills' | 'engines' | 'memory' | 'approvals' | 'tools' | 'usage' | 'activity';

/**
 * The two product modes since CAS 0.0.15: Chat (general conversations,
 * absorbing the former Work features) and Code (development sessions).
 * Work is no longer a mode of its own; its conversations are classified
 * below so persisted data stays accessible.
 */
export type Mode = 'chat' | 'code';

/**
 * Classifies a persisted thread mode into the current UI modes. The 'work'
 * value is legacy (CAS 0.0.14 and earlier): Work features now live in Chat,
 * so legacy Work conversations remain accessible there instead of being
 * lost or duplicated. 'chat' and any unforeseen value classify as Chat.
 */
export function classifyThreadMode(mode: ThreadMode): Mode {
  return mode === 'code' ? 'code' : 'chat';
}

export interface NavItem {
  readonly route: Route;
  readonly icon: IconName;
  readonly labelKey: string;
  /** Shortcut hint shown in the menu/row (NAVEGACION.md §7); undefined = none. */
  readonly kbd?: string;
}

/** Visible navigation (NAVEGACION.md §3; icons per Icon System 1.0.0). */
export const NAV_MAIN: readonly NavItem[] = [
  { route: 'projects', icon: 'projects', labelKey: 'projects' },
  { route: 'artifacts', icon: 'artifacts', labelKey: 'artifacts' },
  { route: 'agents', icon: 'agents', labelKey: 'agents' },
  { route: 'tasks', icon: 'tasks', labelKey: 'tasks' },
];

/** Sections inside "Más" (NAVEGACION.md §3, V2). Settings is not a route
 * since R0-UX.3: it opens as a modal from the profile footer. */
export const NAV_MORE: readonly NavItem[] = [
  { route: 'plugins', icon: 'plugins', labelKey: 'plugins', kbd: 'Ctrl+Shift+P' },
  { route: 'skills', icon: 'skills', labelKey: 'skills' },
  { route: 'engines', icon: 'chip', labelKey: 'engines', kbd: 'Ctrl+Shift+E' },
  { route: 'memory', icon: 'brain', labelKey: 'memory' },
  { route: 'approvals', icon: 'shield', labelKey: 'wsApprovals' },
  { route: 'tools', icon: 'tools', labelKey: 'projectedTools' },
  { route: 'usage', icon: 'coin', labelKey: 'projectedUsage' },
  { route: 'activity', icon: 'pulse', labelKey: 'wsActivity' },
];

export const MODES: readonly { value: Mode; icon: IconName; labelKey: string }[] = [
  { value: 'chat', icon: 'modeChat', labelKey: 'chat' },
  { value: 'code', icon: 'modeCode', labelKey: 'code' },
];

export const ALL_NAV_ITEMS: readonly NavItem[] = [...NAV_MAIN, ...NAV_MORE];

export function isRoute(value: string): value is Route {
  return value === 'inicio' || ALL_NAV_ITEMS.some((item) => item.route === value);
}
