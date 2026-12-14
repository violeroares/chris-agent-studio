import type { AccessOwner, TranscriptAccess, TranscriptScope } from '@cas/protocol';

/**
 * Transcript access scoping (E11.1 §4): which folders, projects, agents and tool groups a piece of
 * conversation content was gathered under, and whether the scope granted now still allows sending
 * it. Pure: nothing here reads or writes.
 *
 * The work plans depend on it (a plan's observations may only travel while their origin scope
 * holds); it outlived the engine that used it to build model history.
 */

function groupAllowed(group: string, scope: TranscriptScope): boolean {
  return scope.toolGroups === undefined || scope.toolGroups.includes(group);
}

/** Whether content gathered under `stored` may be sent under `current`. */
export function scopeAllows(stored: TranscriptScope, current: TranscriptScope): boolean {
  return (
    stored.projectId === current.projectId &&
    stored.agentId === current.agentId &&
    accessAllows({ folderIds: stored.folderIds, toolGroups: stored.toolGroups ?? [], projectIds: stored.projectIds, within: stored.within }, current)
  );
}

/** Whether every folder and tool group something depends on is still granted, in its project. */
export function accessAllows(access: TranscriptAccess, current: TranscriptScope): boolean {
  return (
    access.folderIds.every((id) => current.folderIds.includes(id)) &&
    access.toolGroups.every((group) => groupAllowed(group, current)) &&
    (access.projectIds ?? []).every((id) => id === current.projectId) &&
    (access.within ?? []).every((owner) => owner.projectId === current.projectId && owner.agentId === current.agentId)
  );
}

/** The restrictions of several things put together, each one once. */
export function mergeWithin(...lists: (readonly AccessOwner[] | undefined)[]): AccessOwner[] {
  const owners = new Map<string, AccessOwner>();
  for (const owner of lists.flatMap((list) => list ?? [])) owners.set(JSON.stringify([owner.projectId, owner.agentId]), owner);
  return [...owners.values()];
}

/** `within` as it is written: absent when nothing restricts. */
export function withinOf(owners: readonly AccessOwner[] | undefined): { within?: AccessOwner[] } {
  return owners === undefined || owners.length === 0 ? {} : { within: [...owners] };
}
