import type { IconName } from './components/icons';

export type Route =
  'inicio' | 'projects' | 'artifacts' | 'agents' | 'tasks' | 'plugins' | 'skills' | 'engines' | 'memory';

export type Mode = 'chat' | 'work' | 'code';

export interface NavItem {
  readonly route: Route;
  readonly icon: IconName;
  readonly labelKey: string;
}

/** Visible navigation (NAVEGACION.md §3). */
export const NAV_MAIN: readonly NavItem[] = [
  { route: 'projects', icon: 'projects', labelKey: 'projects' },
  { route: 'artifacts', icon: 'artifacts', labelKey: 'artifacts' },
  { route: 'agents', icon: 'agents', labelKey: 'agents' },
  { route: 'tasks', icon: 'clock', labelKey: 'tasks' },
];

/** Sections inside "Más" (NAVEGACION.md §3, V2). Settings is not a route
 * since R0-UX.3: it opens as a modal from the profile footer. */
export const NAV_MORE: readonly NavItem[] = [
  { route: 'plugins', icon: 'plug', labelKey: 'plugins' },
  { route: 'skills', icon: 'skills', labelKey: 'skills' },
  { route: 'engines', icon: 'chip', labelKey: 'engines' },
  { route: 'memory', icon: 'brain', labelKey: 'memory' },
];

export const MODES: readonly { value: Mode; icon: IconName; labelKey: string }[] = [
  { value: 'chat', icon: 'chat', labelKey: 'chat' },
  { value: 'work', icon: 'work', labelKey: 'work' },
  { value: 'code', icon: 'code', labelKey: 'code' },
];

export const ALL_NAV_ITEMS: readonly NavItem[] = [...NAV_MAIN, ...NAV_MORE];

export function isRoute(value: string): value is Route {
  return value === 'inicio' || ALL_NAV_ITEMS.some((item) => item.route === value);
}
