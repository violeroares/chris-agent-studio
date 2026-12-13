import type { ReactElement } from 'react';
import { ICON_ALIASES, ICON_NAMES, ICON_PATHS, ICON_SYSTEM_VERSION, type IconName } from './icons.generated';

/**
 * Thin React layer over the generated Icon System 1.0.0 registry
 * (icons.generated.ts, produced by tools/scripts/generate-graphics.mjs from
 * docs/diseno/recursos-graficos). Icon names and markup live ONLY in the
 * generated module; nothing here re-declares them (HANDOFF-ICON-SYSTEM.md
 * §3). Rendering keeps the approved shape: 24x24 viewBox, size class,
 * aria-hidden (DESIGN-SYSTEM.md §2 / ICON-SYSTEM.md).
 *
 * Unknown names NEVER fall back to another icon (§4, prohibited): in
 * development and tests they throw; in production they log the message once
 * and render an empty svg marked with data-icon-missing. Obsolete aliases
 * (memory, puzzle, work) are reported with their replacement.
 */

export type { IconName };
export type IconSize = 'xs' | 'sm' | 'lg';

const NAMES: readonly string[] = ICON_NAMES;
const ALIASES: Readonly<Record<string, string>> = ICON_ALIASES;

export function isIconName(value: string): value is IconName {
  return NAMES.includes(value);
}

/** Error message for an unknown name; obsolete aliases suggest the replacement. */
export function unknownIconMessage(name: string): string {
  const replacement = ALIASES[name];
  const hint = replacement === undefined ? '' : ` (use "${replacement}")`;
  return `Unknown icon "${name}"${hint} (Icon System ${ICON_SYSTEM_VERSION})`;
}

/**
 * Pure resolution used by the component and by the tests (no environment
 * access here, so both the development and the production branch are
 * directly testable).
 */
export function resolveIconMarkup(name: string, development: boolean): { markup: string; missing: boolean } {
  if (isIconName(name)) {
    return { markup: ICON_PATHS[name], missing: false };
  }
  const message = unknownIconMessage(name);
  if (development) {
    throw new Error(message);
  }
  console.error(message);
  return { markup: '', missing: true };
}

function isDevelopment(): boolean {
  // Vite/electron-vite: DEV in development builds; Vitest: MODE === 'test'.
  return import.meta.env.DEV === true || import.meta.env.MODE === 'test';
}

export function Icon({ name, size }: { name: IconName; size?: IconSize }): ReactElement {
  const className = size === undefined ? 'ic' : `ic ${size}`;
  const { markup, missing } = resolveIconMarkup(name, isDevelopment());
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      aria-hidden="true"
      data-icon={name}
      {...(missing ? { 'data-icon-missing': name } : {})}
      // The markup comes from ICON_PATHS: generated from the approved Icon
      // System 1.0.0 SVGs and re-validated at build time (pnpm
      // graphics:check). No user or network data ever reaches this element.
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
