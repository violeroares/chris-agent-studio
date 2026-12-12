import type {
  EffectivePermissions,
  PermissionLayer,
  PermissionLayers,
  PermissionMode} from '@cas/protocol';
import {
  PERMISSION_CAPABILITIES,
  type PermissionCapability,
  type PermissionValue,
} from '@cas/protocol';

const MODE_ORDER: readonly PermissionMode[] = ['ask', 'develop', 'full'];
const STRICTNESS: Record<PermissionValue, number> = { allow: 0, ask: 1, deny: 2 };

/** What each mode does with what no layer says anything about. */
const MODE_DEFAULTS: Record<PermissionMode, Record<PermissionCapability, PermissionValue>> = {
  ask: { read: 'ask', write: 'ask', command_read: 'ask', command: 'ask' },
  develop: { read: 'allow', write: 'allow', command_read: 'allow', command: 'ask' },
  full: { read: 'allow', write: 'allow', command_read: 'allow', command: 'allow' },
};

/** The project's mode, or else the global one; an agent can only make it stricter. */
function effectiveMode(layers: PermissionLayers): PermissionMode {
  const base = layers.project?.mode ?? layers.global?.mode ?? 'ask';
  const agent = layers.agent?.mode;
  return agent !== undefined && MODE_ORDER.indexOf(agent) < MODE_ORDER.indexOf(base) ? agent : base;
}

function override(layer: PermissionLayer | undefined, capability: PermissionCapability): PermissionValue | undefined {
  return layer?.overrides?.[capability];
}

/**
 * A deny anywhere wins. Otherwise the stricter of what the project and the agent say, then the
 * global value, then the default of the mode. So nothing configured for an agent can widen, without
 * the user seeing it, what a project restricts.
 */
function effectiveValue(layers: PermissionLayers, mode: PermissionMode, capability: PermissionCapability): PermissionValue {
  const global = override(layers.global, capability);
  const specific = [override(layers.project, capability), override(layers.agent, capability)].filter(
    (value) => value !== undefined,
  );
  if (global === 'deny' || specific.includes('deny')) return 'deny';
  const stricter = specific.sort((a, b) => STRICTNESS[b] - STRICTNESS[a])[0];
  return stricter ?? global ?? MODE_DEFAULTS[mode][capability];
}

export function effectivePermissions(layers: PermissionLayers): EffectivePermissions {
  const mode = effectiveMode(layers);
  return {
    mode,
    read: effectiveValue(layers, mode, 'read'),
    write: effectiveValue(layers, mode, 'write'),
    command_read: effectiveValue(layers, mode, 'command_read'),
    command: effectiveValue(layers, mode, 'command'),
  };
}

/**
 * What in a new layer could let something run that did not before. Anything listed needs the
 * user's confirmation in a privileged dialog; a change that only restricts does not. Removing a
 * value counts, because what is then inherited may be wider.
 */
export function wideningChanges(before: PermissionLayer, after: PermissionLayer): string[] {
  const changes: string[] = [];
  if (after.mode !== before.mode) {
    const narrows =
      after.mode === 'ask' ||
      (after.mode !== undefined && before.mode !== undefined && MODE_ORDER.indexOf(after.mode) < MODE_ORDER.indexOf(before.mode));
    if (!narrows) changes.push(`mode:${after.mode ?? 'inherit'}`);
  }
  for (const capability of PERMISSION_CAPABILITIES) {
    const was = override(before, capability);
    const is = override(after, capability);
    if (was === is) continue;
    const narrows = is !== undefined && (was === undefined ? is !== 'allow' : STRICTNESS[is] > STRICTNESS[was]);
    if (!narrows) changes.push(`${capability}:${is ?? 'inherit'}`);
  }
  return changes;
}
