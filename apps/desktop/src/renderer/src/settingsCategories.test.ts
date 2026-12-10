import { describe, expect, it } from 'vitest';
import { SETTINGS_CATEGORIES, visibleSettingsCategories } from './settingsCategories';

describe('settingsCategories (R0-UX.3)', () => {
  it('keeps Appearance available from the first moment', () => {
    const appearance = SETTINGS_CATEGORIES.find((category) => category.id === 'appearance');
    expect(appearance).toBeDefined();
    expect(appearance?.hasContent).toBe(true);
    expect(appearance?.labelKey).toBe('appearance');
    expect(appearance?.icon).toBe('sliders');
  });

  it('lists only the categories with real content', () => {
    const visible = visibleSettingsCategories();
    expect(visible.map((category) => category.id)).toEqual(['appearance', 'providers']);
    for (const category of visible) {
      expect(category.hasContent).toBe(true);
    }
  });

  it('registers the providers category with real R1 content', () => {
    const providers = SETTINGS_CATEGORIES.find((category) => category.id === 'providers');
    expect(providers).toBeDefined();
    expect(providers?.hasContent).toBe(true);
    expect(providers?.labelKey).toBe('providersAndModels');
    expect(providers?.icon).toBe('plug');
  });

  it('filters out any entry flagged without real content', () => {
    // Staged registration scenario: a future category only reaches the modal
    // navigation together with its content (no fictitious entries in R0).
    const withoutContent = visibleSettingsCategories([
      { id: 'appearance', labelKey: 'appearance', icon: 'sliders', hasContent: false },
    ]);
    expect(withoutContent).toHaveLength(0);
  });
});
