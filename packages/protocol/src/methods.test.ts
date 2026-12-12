import { describe, expect, it } from 'vitest';
import {
  APP_INFO_METHOD,
  METHOD_PARAMS_SCHEMAS,
  ZOOM_LEVELS,
  appInfoResultSchema,
  appReadyPayloadSchema,
  settingsGetParamsSchema,
  settingsGetResultSchema,
  settingsSetParamsSchema,
  settingsSetResultSchema,
  settingsValueSchemas,
} from './methods';

describe('method schemas', () => {
  it('validates app.info params and result', () => {
    expect(METHOD_PARAMS_SCHEMAS[APP_INFO_METHOD].safeParse({}).success).toBe(true);
    const result = appInfoResultSchema.parse({
      name: 'Chris Agent Studio',
      version: '0.0.3',
      protocol: 1,
    });
    expect(result.protocol).toBe(1);
    expect(appInfoResultSchema.safeParse({ name: 'x', version: '1', protocol: 0 }).success).toBe(false);
  });

  it('accepts a valid settings.set pair', () => {
    const parsed = settingsSetParamsSchema.parse({ key: 'theme', value: 'dark' });
    expect(parsed.key).toBe('theme');
    expect(settingsSetResultSchema.parse({ ok: true }).ok).toBe(true);
  });

  it('rejects a value that does not match the key', () => {
    expect(settingsSetParamsSchema.safeParse({ key: 'theme', value: 'es' }).success).toBe(false);
    expect(settingsSetParamsSchema.safeParse({ key: 'lang', value: 'work' }).success).toBe(false);
  });

  it('rejects unknown keys and extra fields', () => {
    expect(settingsSetParamsSchema.safeParse({ key: 'nope', value: 'dark' }).success).toBe(false);
    expect(settingsSetParamsSchema.safeParse({ key: 'theme', value: 'dark', extra: 1 }).success).toBe(false);
    expect(settingsGetParamsSchema.safeParse({ key: 'theme' }).success).toBe(true);
    expect(settingsGetParamsSchema.safeParse({}).success).toBe(false);
  });

  it('validates settings.get result with nullable value', () => {
    expect(settingsGetResultSchema.parse({ key: 'theme', value: null }).value).toBeNull();
    expect(settingsGetResultSchema.parse({ key: 'mode', value: 'chat' }).value).toBe('chat');
  });

  it('validates the app.ready event payload', () => {
    expect(appReadyPayloadSchema.safeParse({ startedAt: '2026-12-10T12:00:00.000Z' }).success).toBe(true);
    expect(appReadyPayloadSchema.safeParse({ startedAt: 'not-a-date' }).success).toBe(false);
  });

  describe('R0-UX.2 appearance keys', () => {
    const validPairs: [string, unknown][] = [
      ['uiFont', 'serif'],
      ['responseFont', 'system'],
      ['zoom', 125],
      ['chatWidth', 'wide'],
      ['motion', 'reduced'],
      ['contrast', 'high'],
      ['codeFont', 'consolas'],
      ['codeFontSize', 14],
      ['sidebarWidth', 300],
      ['sidebarCollapsed', true],
    ];

    it('accepts every documented value for the new keys', () => {
      for (const [key, value] of validPairs) {
        const parsed = settingsSetParamsSchema.safeParse({ key, value });
        expect(parsed.success, `${key}=${String(value)}`).toBe(true);
      }
    });

    it('accepts every zoom preset and rejects anything else', () => {
      for (const level of ZOOM_LEVELS) {
        expect(settingsValueSchemas.zoom.safeParse(level).success).toBe(true);
      }
      for (const invalid of [75, 105, 120, 200, 1.5, '100']) {
        expect(settingsValueSchemas.zoom.safeParse(invalid).success).toBe(false);
      }
    });

    it('enforces the numeric bounds of codeFontSize and sidebarWidth', () => {
      expect(settingsValueSchemas.codeFontSize.safeParse(11).success).toBe(true);
      expect(settingsValueSchemas.codeFontSize.safeParse(20).success).toBe(true);
      expect(settingsValueSchemas.codeFontSize.safeParse(10).success).toBe(false);
      expect(settingsValueSchemas.codeFontSize.safeParse(21).success).toBe(false);
      expect(settingsValueSchemas.codeFontSize.safeParse(13.5).success).toBe(false);
      expect(settingsValueSchemas.sidebarWidth.safeParse(200).success).toBe(true);
      expect(settingsValueSchemas.sidebarWidth.safeParse(420).success).toBe(true);
      expect(settingsValueSchemas.sidebarWidth.safeParse(199).success).toBe(false);
      expect(settingsValueSchemas.sidebarWidth.safeParse(421).success).toBe(false);
    });

    it('rejects cross-key value mismatches for the new keys', () => {
      expect(settingsSetParamsSchema.safeParse({ key: 'motion', value: 'high' }).success).toBe(false);
      expect(settingsSetParamsSchema.safeParse({ key: 'contrast', value: 'reduced' }).success).toBe(false);
      expect(settingsSetParamsSchema.safeParse({ key: 'uiFont', value: 'consolas' }).success).toBe(false);
      expect(settingsSetParamsSchema.safeParse({ key: 'codeFont', value: 'serif' }).success).toBe(false);
      expect(settingsSetParamsSchema.safeParse({ key: 'sidebarCollapsed', value: 'yes' }).success).toBe(
        false,
      );
      expect(settingsSetParamsSchema.safeParse({ key: 'chatWidth', value: 'extra-wide' }).success).toBe(
        false,
      );
    });

    it('keeps the legacy keys working unchanged', () => {
      expect(settingsSetParamsSchema.safeParse({ key: 'theme', value: 'dark' }).success).toBe(true);
      expect(settingsSetParamsSchema.safeParse({ key: 'lang', value: 'en' }).success).toBe(true);
      expect(settingsSetParamsSchema.safeParse({ key: 'mode', value: 'work' }).success).toBe(true);
      expect(settingsGetResultSchema.parse({ key: 'zoom', value: null }).value).toBeNull();
      expect(settingsGetResultSchema.parse({ key: 'sidebarWidth', value: 264 }).value).toBe(264);
    });

    it('round-trips the selected model reference (R1-UX.1)', () => {
      const ref = { providerId: 'prv_local', modelId: 'qwen4' };
      const parsed = settingsSetParamsSchema.parse({ key: 'selectedModel', value: ref });
      expect(parsed.value).toEqual(ref);
      expect(settingsGetResultSchema.parse({ key: 'selectedModel', value: ref }).value).toEqual(
        ref,
      );
      // Incomplete or wrong-typed refs are rejected for this key...
      expect(
        settingsSetParamsSchema.safeParse({ key: 'selectedModel', value: { modelId: 'qwen4' } })
          .success,
      ).toBe(false);
      expect(settingsSetParamsSchema.safeParse({ key: 'selectedModel', value: 'dark' }).success).toBe(
        false,
      );
      // ...and a model ref is never accepted for appearance keys.
      expect(settingsSetParamsSchema.safeParse({ key: 'theme', value: ref }).success).toBe(false);
    });
  });
});
