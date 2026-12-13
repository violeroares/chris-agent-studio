import type { IconName } from './icons';

/**
 * Contextual welcome suggestions (NAVEGACION.md §5: «sugerencias por modo»),
 * narrowed by the specialty of the selected agent. Detection is purely
 * textual (the free-text `role` of an AgentDTO, never instructions) and
 * local: no extra request to any model is made to pick them.
 *
 * Adding a specialty for another kind of agent is one entry in
 * SPECIALTIES: a `detect` rule over the normalized role text and its
 * suggestions. The first matching specialty wins; nothing matching keeps
 * the general ones.
 */

export interface HomeSuggestion {
  readonly icon: IconName;
  readonly labelKey: string;
}

export type AgentSpecialty = 'dev' | 'general';

interface Specialty {
  readonly id: AgentSpecialty;
  /** Matches the normalized role text (accent-free, lowercase, trimmed). */
  readonly detect: (normalized: string) => boolean;
  readonly suggestions: readonly HomeSuggestion[];
}

/** Software-development markers in the agent role, es and en. */
const DEV_PATTERN =
  /(?:\bdesarrollo\b|\bdesarrollador\b|\bdesarrolladora\b|\bsoftware\b|\bprogramacion\b|\bprogramador\b|\bprogramadora\b|\bcoding\b|\bengineering\b|\bengineer\b|\bdev\b)/u;

export const SPECIALTIES: readonly Specialty[] = [
  {
    id: 'dev',
    detect: (normalized) => DEV_PATTERN.test(normalized),
    suggestions: [
      { icon: 'bulb', labelKey: 'suggestImplement' },
      { icon: 'alert', labelKey: 'suggestFixBug' },
      { icon: 'branch', labelKey: 'suggestReviewCode' },
      { icon: 'flask', labelKey: 'suggestCreateTests' },
    ],
  },
];

/** Fallback while no agent is selected or the role matches no specialty. */
export const GENERAL_SUGGESTIONS: readonly HomeSuggestion[] = [
  { icon: 'doc', labelKey: 'suggestSummary' },
  { icon: 'chat', labelKey: 'suggestMeeting' },
  { icon: 'bulb', labelKey: 'suggestConcept' },
  { icon: 'edit', labelKey: 'suggestEmail' },
];

/** Lowercase, diacritics-folded and trimmed so accents never hide a match. */
function normalizeRole(role: string): string {
  return role.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/gu, '');
}

/**
 * The suggestions for one agent role: the first specialty whose rule
 * matches, or the general ones. An empty role (the default) is general.
 */
export function suggestionsForRole(role: string): readonly HomeSuggestion[] {
  const normalized = normalizeRole(role);
  if (normalized === '') return GENERAL_SUGGESTIONS;
  for (const specialty of SPECIALTIES) {
    if (specialty.detect(normalized)) return specialty.suggestions;
  }
  return GENERAL_SUGGESTIONS;
}
