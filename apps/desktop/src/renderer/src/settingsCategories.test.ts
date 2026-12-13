import { describe, expect, it } from 'vitest';
import { SETTINGS_CATEGORIES } from './settingsCategories';

describe('V2.4 settings categories', () => {
  it('lists all projected categories with the available group first', () => {
    expect(SETTINGS_CATEGORIES.map(({ id }) => id)).toEqual([
      'appearance', 'profile', 'providers', 'lang', 'keys', 'data', 'general', 'tray', 'engines', 'agents', 'context',
      'tools', 'security', 'notifications', 'storage', 'updates', 'diagnostics',
    ]);
    expect(SETTINGS_CATEGORIES.filter(({ group }) => group === 'available').map(({ icon }) => icon)).toEqual(['sliders', 'agents', 'cloud', 'lang', 'keyboard', 'download']);
  });
});
