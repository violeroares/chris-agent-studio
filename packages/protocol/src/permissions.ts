import { z } from 'zod';
import { entityIdSchema } from './ids';

/**
 * Permission modes and matrix (V2.5: UX-04, UX-06). Global, project and agent settings; the
 * effective value is worked out by the PolicyEngine, never by the interface.
 */

/** `ask`: every operation asks. `develop`: habitual work inside the granted folders runs. `full`: also commands. */
export const PERMISSION_MODES = ['ask', 'develop', 'full'] as const;
export const permissionModeSchema = z.enum(PERMISSION_MODES);
export type PermissionMode = z.infer<typeof permissionModeSchema>;

export const PERMISSION_CAPABILITIES = ['read', 'write', 'command_read', 'command'] as const;
export const permissionCapabilitySchema = z.enum(PERMISSION_CAPABILITIES);
export type PermissionCapability = z.infer<typeof permissionCapabilitySchema>;

export const PERMISSION_VALUES = ['allow', 'ask', 'deny'] as const;
export const permissionValueSchema = z.enum(PERMISSION_VALUES);
export type PermissionValue = z.infer<typeof permissionValueSchema>;

/** One level of settings; what is absent is inherited. */
export const permissionLayerSchema = z
  .object({
    mode: permissionModeSchema.optional(),
    overrides: z
      .object({
        read: permissionValueSchema.optional(),
        write: permissionValueSchema.optional(),
        command_read: permissionValueSchema.optional(),
        command: permissionValueSchema.optional(),
      })
      .strict()
      .optional(),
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
  read: permissionValueSchema,
  write: permissionValueSchema,
  command_read: permissionValueSchema,
  command: permissionValueSchema,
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
