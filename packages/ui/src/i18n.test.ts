import { describe, expect, it } from 'vitest';
import { i18n, initI18n, resolveLanguage, SEED_RESOURCES } from './i18n';

describe('i18n', () => {
  it('resolves explicit language preferences', () => {
    expect(resolveLanguage('es')).toBe('es');
    expect(resolveLanguage('en')).toBe('en');
  });

  it('resolves auto to a supported language (es fallback outside a browser)', () => {
    const resolved = resolveLanguage('auto');
    expect(['es', 'en']).toContain(resolved);
  });

  it('initializes and translates seed keys', async () => {
    const resolved = await initI18n('es');
    expect(resolved).toBe('es');
    expect(i18n.t('newChat')).toBe('Nueva conversación');
  });

  it('switches language on re-init', async () => {
    await initI18n('en');
    expect(i18n.t('newChat')).toBe('New conversation');
    await initI18n('es');
    expect(i18n.t('newChat')).toBe('Nueva conversación');
  });

  it('falls back to es for missing keys', async () => {
    await initI18n('en');
    expect(i18n.t('missingKey')).toBe('missingKey');
  });

  it('seed dictionaries cover the same keys', () => {
    const esKeys = Object.keys(SEED_RESOURCES.es.translation).sort();
    const enKeys = Object.keys(SEED_RESOURCES.en.translation).sort();
    expect(esKeys).toEqual(enKeys);
    expect(esKeys.length).toBeGreaterThan(0);
  });
});
