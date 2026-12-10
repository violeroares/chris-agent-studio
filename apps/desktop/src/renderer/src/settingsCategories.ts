import type { IconName } from './components/icons';

/**
 * Settings category registry (R0-UX.3). The modal lists only the categories
 * with real content: an entry joins this registry together with its content
 * in the stage where that content lands. Not implemented and not listed until
 * they have real content (Chris, R0-UX.3): General, Agentes y motores,
 * Contexto y memoria, Herramientas y permisos, Notificaciones, Almacenamiento,
 * Aplicación de escritorio, Acerca de.
 *
 * R1: "Proveedores y modelos" joins with real content (block 4) — provider
 * CRUD, credentials (hint only), connectivity probe and model discovery.
 */
export type SettingsCategoryId = 'appearance' | 'providers';

export interface SettingsCategory {
  readonly id: SettingsCategoryId;
  /** i18n key with the category label (es/en dictionaries in @cas/ui). */
  readonly labelKey: string;
  readonly icon: IconName;
  /** Categories without real content are never listed. */
  readonly hasContent: boolean;
}

export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  { id: 'appearance', labelKey: 'appearance', icon: 'sliders', hasContent: true },
  { id: 'providers', labelKey: 'providersAndModels', icon: 'plug', hasContent: true },
];

/** Only categories with real content reach the modal navigation. */
export function visibleSettingsCategories(
  categories: readonly SettingsCategory[] = SETTINGS_CATEGORIES,
): readonly SettingsCategory[] {
  return categories.filter((category) => category.hasContent);
}
