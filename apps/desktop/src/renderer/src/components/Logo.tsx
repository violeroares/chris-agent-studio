import type { ReactElement } from 'react';

/**
 * Approved logo (IDENTIDAD-VISUAL.md §2): the exact two strokes of
 * referencias/logo-chris-agent-studio.svg, colored with currentColor.
 */
export function Logo({ className }: { className?: string }): ReactElement {
  return (
    <svg className={className} viewBox="0 0 120 120" aria-hidden="true">
      <path
        d="M88 29 C66 9 27 24 23 57 C18 91 54 111 85 92"
        fill="none"
        stroke="currentColor"
        strokeWidth={8}
        strokeLinecap="round"
      />
      <path
        d="M65 42 L89 60 L65 79 M49 45 L37 60 L49 75"
        stroke="currentColor"
        strokeWidth={5}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
