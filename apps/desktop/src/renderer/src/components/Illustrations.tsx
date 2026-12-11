import type { ReactElement } from 'react';
import { ICON_SYSTEM_VERSION } from './icons.generated';
import { ILLUSTRATION_MARKUP, ILLUSTRATION_NAMES, type IllustrationName } from './illustrations.generated';

/**
 * Thin React layer over the generated official illustrations (Icon System
 * 1.0.0, illustrations.generated.ts). The 96x96 markup, its theme tokens
 * (--ill-ink/--ill-fill/--acc/--on-acc with out-of-app fallbacks) and the
 * rounded caps/joins live only in the generated module
 * (HANDOFF-ICON-SYSTEM.md §7). Unknown names follow the same no-silent-
 * fallback rule as icons (§4).
 */

export type { IllustrationName };

const NAMES: readonly string[] = ILLUSTRATION_NAMES;

export function isIllustrationName(value: string): value is IllustrationName {
  return NAMES.includes(value);
}

/** Error message for an unknown illustration name. */
export function unknownIllustrationMessage(name: string): string {
  return `Unknown illustration "${name}" (Icon System ${ICON_SYSTEM_VERSION})`;
}

/** Pure resolution used by the component and by the tests. */
export function resolveIllustrationMarkup(
  name: string,
  development: boolean,
): { markup: string; missing: boolean } {
  if (isIllustrationName(name)) {
    return { markup: ILLUSTRATION_MARKUP[name], missing: false };
  }
  const message = unknownIllustrationMessage(name);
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

export function Illustration({ name }: { name: IllustrationName }): ReactElement {
  const { markup, missing } = resolveIllustrationMarkup(name, isDevelopment());
  return (
    <svg
      className="ill"
      viewBox="0 0 96 96"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...(missing ? { 'data-illustration-missing': name } : {})}
      // The markup comes from ILLUSTRATION_MARKUP: generated from the
      // approved Icon System 1.0.0 illustrations and re-validated at build
      // time (pnpm graphics:check). No user or network data reaches it.
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
