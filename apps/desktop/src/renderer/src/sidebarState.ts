/** Effective sidebar states (DESIGN-SYSTEM.md §12, R0-UX revision). */
export type SidebarState = 'open' | 'rail' | 'hidden' | 'over';

/**
 * Hysteresis rule for the automatic hidden state (prototype §12): enter when
 * the free main area drops below MIN_MAIN, leave only below MIN_MAIN+HYST.
 * Pure function so the rule is unit-testable.
 */
export function computeNarrow(
  freeWidth: number,
  wasNarrow: boolean,
  minMain: number,
  hysteresis: number,
): boolean {
  return wasNarrow ? freeWidth < minMain + hysteresis : freeWidth < minMain;
}

/** Maps the automatic/overlay/manual-preference trio to the effective state. */
export function resolveSidebarState(narrow: boolean, overlayOpen: boolean, collapsed: boolean): SidebarState {
  if (narrow) {
    return overlayOpen ? 'over' : 'hidden';
  }
  return collapsed ? 'rail' : 'open';
}

/** Sidebar width bounds (DESIGN-SYSTEM.md §1: 200-420 px). */
export const SBW_MIN = 200;
export const SBW_MAX = 420;

export function clampSbw(width: number): number {
  return Math.max(SBW_MIN, Math.min(SBW_MAX, width));
}
