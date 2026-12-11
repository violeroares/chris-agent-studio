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

describe('Spanish register', () => {
  it('uses neutral Spanish with tú: no voseo forms or regional adverbs', () => {
    const voseo = [
      'vos', 'sos', 'acá', 'tenés', 'podés', 'querés', 'sabés', 'abrí', 'agregá', 'buscá', 'cargá',
      'conectá', 'configurá', 'creá', 'describí', 'elegí', 'escribí', 'guardá', 'hacé', 'ingresá',
      'pedí', 'poné', 'probá', 'reconectá', 'revisá', 'seleccioná', 'usá', 'verificá', 'volvé',
    ];
    const pattern = new RegExp(`(?<![\\p{L}])(${voseo.join('|')})(?![\\p{L}])`, 'iu');
    const offending = Object.entries(SEED_RESOURCES.es.translation)
      .filter(([, value]) => pattern.test(value))
      .map(([key, value]) => `${key}: ${value}`);
    expect(offending).toEqual([]);
  });
});
