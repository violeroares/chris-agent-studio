import type { IconName } from './components/icons';

/** Bottom-panel tab (claude-v2.4.html `renderBP`). The tab structure is
 * faithful to V2.4; each body is an honest empty state because the content
 * (terminal, jobs, logs, processes, tests, diagnostics) arrives in a later
 * stage — nothing is simulated. */
export type BpTabId = 'terminal' | 'jobs' | 'logs' | 'proc' | 'tests' | 'diag';

export interface BpTab {
  readonly id: BpTabId;
  readonly labelKey: string;
  readonly icon: IconName;
}

export const BP_TABS: readonly BpTab[] = [
  { id: 'terminal', labelKey: 'panelTabTerminal', icon: 'terminal' },
  { id: 'jobs', labelKey: 'panelTabJobs', icon: 'clock' },
  { id: 'logs', labelKey: 'panelTabLogs', icon: 'file' },
  { id: 'proc', labelKey: 'panelTabProc', icon: 'chip' },
  { id: 'tests', labelKey: 'panelTabTests', icon: 'flask' },
  { id: 'diag', labelKey: 'panelTabDiag', icon: 'pulse' },
];

/** Code-mode context tab (prototype `CODE_TABS`, claude-v2.4.html:2958).
 * The tab structure is faithful; each body is an honest empty state because
 * repositories, diffs, servers and checkpoints arrive in later stages. */
export type RpCodeTabId = 'ctx' | 'files' | 'search' | 'git' | 'diff' | 'browser' | 'servers' | 'ckpt';

export interface RpCodeTab {
  readonly id: RpCodeTabId;
  readonly labelKey: string;
  readonly icon: IconName;
}

/** Listed only while open: the context button is how it is reached (UX-07). */
export const RP_CONTEXT_TAB: RpCodeTab = { id: 'ctx', labelKey: 'contextTitle', icon: 'compress' };

export const RP_CODE_TABS: readonly RpCodeTab[] = [
  { id: 'files', labelKey: 'rpTabFiles', icon: 'folder' },
  { id: 'search', labelKey: 'rpTabSearch', icon: 'search' },
  { id: 'git', labelKey: 'rpTabGit', icon: 'branch' },
  { id: 'diff', labelKey: 'rpTabDiff', icon: 'eye' },
  { id: 'browser', labelKey: 'rpTabBrowser', icon: 'globe' },
  { id: 'servers', labelKey: 'rpTabServers', icon: 'server' },
  { id: 'ckpt', labelKey: 'rpTabCkpt', icon: 'flag' },
];

/** Panel geometry (prototype defaults, resizer clamps and float breakpoint).
 * Sizes are session-only in R1: persisting them would need new settings keys
 * (contract change), registered as a future dependency in the B.5 log. */
export const RP_DEFAULT_W = 420;
export const RP_MIN_W = 320;
export const RP_APPLY_RESERVE = 360;
export const RP_DRAG_RESERVE = 420;
export const BP_DEFAULT_H = 240;
export const BP_MIN_H = 120;
export const BP_MAX_RATIO = 0.7;
export const RP_FLOAT_W = 1180;
export const RESIZE_STEP = 16;

/** Applied `--rpw`: the state width clamped to the real viewport
 * (prototype `applyLayout`: min(rpW, innerWidth - 360)). */
export function appliedRpW(rpW: number, viewportWidth: number): number {
  return Math.max(RP_MIN_W, Math.min(rpW, viewportWidth - RP_APPLY_RESERVE));
}

/** Width derived from a right-resizer pointer position (prototype drag rule:
 * viewport minus the pointer X, clamped to [320, viewport - 420]). */
export function rpWFromPointer(viewportWidth: number, clientX: number): number {
  const max = Math.max(RP_MIN_W, viewportWidth - RP_DRAG_RESERVE);
  return Math.min(Math.max(viewportWidth - clientX, RP_MIN_W), max);
}

/** Height derived from a bottom-resizer pointer position (prototype drag
 * rule: panel bottom minus the pointer Y, capped at 70 % of the center). */
export function bpHFromPointer(centerBottom: number, clientY: number, centerHeight: number): number {
  const max = Math.max(BP_MIN_H, Math.round(centerHeight * BP_MAX_RATIO));
  return Math.min(Math.max(centerBottom - clientY, BP_MIN_H), max);
}

/** Keyboard step result for the context-panel resizer (prototype: rpW - d,
 * floored at 320; the applied value clamps the upper bound). */
export function stepRpW(rpW: number, delta: number): number {
  return Math.max(RP_MIN_W, rpW - delta);
}

/** Keyboard step result for the bottom-panel resizer (prototype: bpH - d,
 * floored at 120). */
export function stepBpH(bpH: number, delta: number): number {
  return Math.max(BP_MIN_H, bpH - delta);
}

/** Below this viewport width the context panel floats over the content
 * (prototype `.rp.float` rule, media query at 1180 px). */
export function isRpFloat(viewportWidth: number): boolean {
  return viewportWidth < RP_FLOAT_W;
}
// B-36 keeps room for the center once the smallest right panel is docked.
export const RP_CENTER_MIN = 520;
const RP_DOCK_HYSTERESIS = 24;

export function canDockContextPanel(workspaceWidth: number, previouslyDockable: boolean): boolean {
  const minimum = RP_CENTER_MIN + RP_MIN_W;
  return workspaceWidth >= minimum + (previouslyDockable ? 0 : RP_DOCK_HYSTERESIS);
}
