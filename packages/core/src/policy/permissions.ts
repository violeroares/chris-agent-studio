import {
  PERMISSION_MODES,
  type EffectivePermissions,
  type PermissionLayer,
  type PermissionLayers,
  type PermissionMode,
} from '@cas/protocol';

const rank = (mode: PermissionMode): number => PERMISSION_MODES.indexOf(mode);
const unique = (lists: (readonly string[] | undefined)[]): string[] => [...new Set(lists.flatMap((list) => list ?? []))];

/**
 * The project's mode, or else the global one. The agent, and anything else passed as a restriction
 * (whoever delegated the work), can only lower the mode and add deny or ask rules: their allow
 * rules count for nothing, so delegating never widens.
 */
export function effectivePermissions(layers: PermissionLayers, ...restrictions: PermissionLayer[]): EffectivePermissions {
  const restricting = [...(layers.agent === undefined ? [] : [layers.agent]), ...restrictions];
  let mode = layers.project?.mode ?? layers.global?.mode ?? 'manual';
  for (const layer of restricting) {
    if (layer.mode !== undefined && rank(layer.mode) < rank(mode)) mode = layer.mode;
  }
  const granting = [layers.global, layers.project];
  const all = [...granting, ...restricting];
  return {
    mode,
    rules: {
      allow: unique(granting.map((layer) => layer?.rules?.allow)),
      ask: unique(all.map((layer) => layer?.rules?.ask)),
      deny: unique(all.map((layer) => layer?.rules?.deny)),
    },
  };
}

/**
 * What in a new layer could let something run that did not before. Anything listed needs the
 * user's confirmation in a privileged dialog; a change that only restricts does not.
 */
export function wideningChanges(before: PermissionLayer, after: PermissionLayer): string[] {
  const changes: string[] = [];
  if (after.mode !== before.mode) {
    const narrows =
      after.mode === 'manual' || (after.mode !== undefined && before.mode !== undefined && rank(after.mode) < rank(before.mode));
    if (!narrows) changes.push(`mode:${after.mode ?? 'inherit'}`);
  }
  for (const rule of after.rules?.allow ?? []) {
    if (!(before.rules?.allow ?? []).includes(rule)) changes.push(`allow:${rule}`);
  }
  for (const effect of ['ask', 'deny'] as const) {
    for (const rule of before.rules?.[effect] ?? []) {
      if (!(after.rules?.[effect] ?? []).includes(rule)) changes.push(`${effect}-removed:${rule}`);
    }
  }
  return changes;
}
