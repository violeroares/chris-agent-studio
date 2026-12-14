const KEY = 'cas.projectPresentation';

export const projectIcons = ['projects', 'code', 'folder', 'doc'] as const;
export const projectColors = ['neutral', 'accent', 'green', 'amber'] as const;

export interface ProjectPresentation {
  pinned?: boolean;
  archived?: boolean;
  icon?: (typeof projectIcons)[number];
  color?: (typeof projectColors)[number];
}

export function projectPresentation(): Record<string, ProjectPresentation> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? value as Record<string, ProjectPresentation>
      : {};
  } catch { return {}; }
}

export function saveProjectPresentation(value: Record<string, ProjectPresentation>): void {
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* Optional visual preferences. */ }
}
