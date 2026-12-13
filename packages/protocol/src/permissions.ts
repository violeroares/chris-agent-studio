import { z } from 'zod';
import { entityIdSchema } from './ids';

/**
 * Permission modes and rules, after Claude Code (ADR-108). The effective result is worked out by
 * the PolicyEngine, never by the interface.
 *
 * - `manual`: reading and queries run; editing and other commands ask.
 * - `acceptEdits`: file edits also run; commands still ask.
 * - `bypass`: nothing asks, except `ask` rules and the removal of a critical path.
 *
 * Rules are `Tool` or `Tool(specifier)` with Tool one of Read, Edit, Terminal, and are applied as
 * deny, then ask, then allow, then the mode.
 */

export const PERMISSION_MODES = ['manual', 'acceptEdits', 'bypass'] as const;
export const permissionModeSchema = z.enum(PERMISSION_MODES);
export type PermissionMode = z.infer<typeof permissionModeSchema>;

export const PERMISSION_EFFECTS = ['deny', 'ask', 'allow'] as const;
export type PermissionEffect = (typeof PERMISSION_EFFECTS)[number];

export const MAX_RULES = 200;
export const permissionRuleSchema = z
  .string()
  .max(20_000)
  .regex(/^(?:Read|Edit|Terminal)(?:\([\s\S]+\))?$/);

const ruleList = z.array(permissionRuleSchema).max(MAX_RULES).optional();
export const permissionRuleSetSchema = z.object({ allow: ruleList, ask: ruleList, deny: ruleList }).strict();
export type PermissionRuleSet = z.infer<typeof permissionRuleSetSchema>;

/** One level of settings; what is absent is inherited. */
export const permissionLayerSchema = z
  .object({
    mode: permissionModeSchema.optional(),
    rules: permissionRuleSetSchema.optional(),
    /** Set by the migration where the old "full access" was: it is not turned into bypass unasked. */
    legacyFullAccess: z.boolean().optional(),
  })
  .strict();
export type PermissionLayer = z.infer<typeof permissionLayerSchema>;

export interface PermissionLayers {
  readonly global?: PermissionLayer | undefined;
  readonly project?: PermissionLayer | undefined;
  readonly agent?: PermissionLayer | undefined;
}

export const effectivePermissionsSchema = z.object({
  mode: permissionModeSchema,
  rules: z.object({ allow: z.array(z.string()), ask: z.array(z.string()), deny: z.array(z.string()) }),
});
export type EffectivePermissions = z.infer<typeof effectivePermissionsSchema>;

export const PERMISSIONS_GET_SETTINGS_METHOD = 'permissions.getSettings';
export const PERMISSIONS_SET_SETTINGS_METHOD = 'permissions.setSettings';

export const permissionScopeSchema = z.enum(['global', 'project', 'agent']);
export type PermissionScope = z.infer<typeof permissionScopeSchema>;

export const permissionsGetSettingsParamsSchema = z
  .object({ projectId: entityIdSchema.optional(), agentId: entityIdSchema.optional() })
  .strict();
export const permissionsGetSettingsResultSchema = z.object({
  global: permissionLayerSchema,
  project: permissionLayerSchema,
  agent: permissionLayerSchema,
  effective: effectivePermissionsSchema,
});
export type PermissionSettingsDTO = z.infer<typeof permissionsGetSettingsResultSchema>;

/** Replaces one layer. `targetId` is the project or agent; absent for `global`. */
export const permissionsSetSettingsParamsSchema = z
  .object({ scope: permissionScopeSchema, targetId: entityIdSchema.optional(), layer: permissionLayerSchema })
  .strict();
export const permissionsSetSettingsResultSchema = z.object({ layer: permissionLayerSchema });
