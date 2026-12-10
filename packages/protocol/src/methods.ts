import { z } from 'zod';
import { CAS_ERROR_CODES } from './errors';

export const APP_INFO_METHOD = 'app.info';
export const SETTINGS_GET_METHOD = 'settings.get';
export const SETTINGS_SET_METHOD = 'settings.set';

export const APP_READY_EVENT = 'app.ready';

export const appInfoParamsSchema = z.object({}).strict();
export const appInfoResultSchema = z.object({
  name: z.string(),
  version: z.string(),
  protocol: z.number().int().positive(),
});

export const settingsKeySchema = z.enum([
  'theme',
  'lang',
  'mode',
  'uiFont',
  'responseFont',
  'zoom',
  'chatWidth',
  'motion',
  'contrast',
  'codeFont',
  'codeFontSize',
  'sidebarWidth',
  'sidebarCollapsed',
]);
export type SettingsKey = z.infer<typeof settingsKeySchema>;

/**
 * Appearance preference contracts (R0-UX.2). The settings table is
 * key-generic (settings-repository.ts), so adding keys needs no SQL
 * migration; older databases simply return null and the renderer falls
 * back to the documented defaults (@cas/ui APPEARANCE_DEFAULTS).
 */

/** Application zoom presets in percent; 100 is the default. */
export const ZOOM_LEVELS = [80, 90, 100, 110, 125, 150] as const;
export type ZoomLevel = (typeof ZOOM_LEVELS)[number];

export const zoomSchema = z.union([
  z.literal(80),
  z.literal(90),
  z.literal(100),
  z.literal(110),
  z.literal(125),
  z.literal(150),
]);

/** Interface/response font roles share the same option ids (system fonts). */
export const uiFontSchema = z.enum(['default', 'system', 'serif']);
export type UiFontId = z.infer<typeof uiFontSchema>;

export const codeFontSchema = z.enum(['default', 'system', 'consolas']);
export type CodeFontId = z.infer<typeof codeFontSchema>;

export const chatWidthSchema = z.enum(['narrow', 'normal', 'wide']);
export type ChatWidth = z.infer<typeof chatWidthSchema>;

export const motionSchema = z.enum(['system', 'normal', 'reduced']);
export type MotionPref = z.infer<typeof motionSchema>;

export const contrastSchema = z.enum(['system', 'normal', 'high']);
export type ContrastPref = z.infer<typeof contrastSchema>;

/** Code font size in px (contract for the R9 Code mode; previewed in Settings). */
export const codeFontSizeSchema = z.number().int().min(11).max(20);

/** Sidebar width bounds mirror @cas/ui LAYOUT (200-420 px, default 264). */
export const sidebarWidthSchema = z.number().int().min(200).max(420);
export const sidebarCollapsedSchema = z.boolean();

export const settingsValueSchemas = {
  theme: z.enum(['light', 'dark', 'auto']),
  lang: z.enum(['es', 'en', 'auto']),
  mode: z.enum(['chat', 'work', 'code']),
  uiFont: uiFontSchema,
  responseFont: uiFontSchema,
  zoom: zoomSchema,
  chatWidth: chatWidthSchema,
  motion: motionSchema,
  contrast: contrastSchema,
  codeFont: codeFontSchema,
  codeFontSize: codeFontSizeSchema,
  sidebarWidth: sidebarWidthSchema,
  sidebarCollapsed: sidebarCollapsedSchema,
} as const;

export const settingsValueSchema = z.union([
  settingsValueSchemas.theme,
  settingsValueSchemas.lang,
  settingsValueSchemas.mode,
  settingsValueSchemas.uiFont,
  settingsValueSchemas.responseFont,
  settingsValueSchemas.zoom,
  settingsValueSchemas.chatWidth,
  settingsValueSchemas.motion,
  settingsValueSchemas.contrast,
  settingsValueSchemas.codeFont,
  settingsValueSchemas.codeFontSize,
  settingsValueSchemas.sidebarWidth,
  settingsValueSchemas.sidebarCollapsed,
]);
export type SettingsValue = z.infer<typeof settingsValueSchema>;

export const settingsGetParamsSchema = z.object({ key: settingsKeySchema }).strict();
export const settingsGetResultSchema = z.object({
  key: settingsKeySchema,
  value: settingsValueSchema.nullable(),
});

export const settingsSetParamsSchema = z
  .object({ key: settingsKeySchema, value: settingsValueSchema })
  .strict()
  .refine((params) => settingsValueSchemas[params.key].safeParse(params.value).success, {
    message: 'value does not match the schema of key',
    path: ['value'],
  });
export const settingsSetResultSchema = z.object({ ok: z.literal(true) });

export const appReadyPayloadSchema = z.object({
  startedAt: z.string().datetime(),
});
export type AppReadyPayload = z.infer<typeof appReadyPayloadSchema>;

export const METHOD_PARAMS_SCHEMAS = {
  [APP_INFO_METHOD]: appInfoParamsSchema,
  [SETTINGS_GET_METHOD]: settingsGetParamsSchema,
  [SETTINGS_SET_METHOD]: settingsSetParamsSchema,
} as const satisfies Record<string, z.ZodType>;

export type KnownMethod = keyof typeof METHOD_PARAMS_SCHEMAS;

export const CAS_ERROR_CODE_VALUES = CAS_ERROR_CODES;
