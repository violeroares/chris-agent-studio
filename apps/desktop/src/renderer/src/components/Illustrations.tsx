import type { ReactElement } from 'react';

/**
 * Original empty-state illustrations (R0-UX revision after V2.2): organic
 * strokes and simple shapes on the 96x96 grid, colored with the approved
 * theme tokens (--ill-ink strokes, --ill-fill fills, --acc accents) so they
 * adapt to both themes. They are decorative: navigation keeps its own 18-20
 * px functional icons. No fictional data is rendered.
 */
export type IllustrationName =
  'projects' | 'artifacts' | 'agents' | 'tasks' | 'plugins' | 'skills' | 'engines' | 'memory';

const ILL: Record<IllustrationName, ReactElement> = {
  projects: (
    <g>
      <path
        d="M16 32a6 6 0 0 1 6-6h15l6 7h31a6 6 0 0 1 6 6v33a6 6 0 0 1-6 6H22a6 6 0 0 1-6-6z"
        fill="var(--ill-fill)"
        stroke="var(--ill-ink)"
        strokeWidth={2.4}
      />
      <path d="M30 52h34M30 62h22" stroke="var(--ill-ink)" strokeWidth={2.2} opacity={0.65} />
      <path
        d="M76 12c1.5 8 4 10.5 12 12-8 1.5-10.5 4-12 12-1.5-8-4-10.5-12-12 8-1.5 10.5-4 12-12z"
        fill="none"
        stroke="var(--acc)"
        strokeWidth={2.2}
      />
    </g>
  ),
  artifacts: (
    <g>
      <path
        d="M34 16h38a6 6 0 0 1 6 6v30"
        fill="none"
        stroke="var(--ill-ink)"
        strokeWidth={2.2}
        opacity={0.5}
      />
      <path
        d="M22 26h44a6 6 0 0 1 6 6v34a6 6 0 0 1-6 6H22a6 6 0 0 1-6-6V32a6 6 0 0 1 6-6z"
        fill="var(--ill-fill)"
        stroke="var(--ill-ink)"
        strokeWidth={2.4}
      />
      <circle cx="58" cy="40" r="4.5" fill="none" stroke="var(--acc)" strokeWidth={2.2} />
      <path d="M24 62l10-12 8 9 6-6 10 11" fill="none" stroke="var(--acc)" strokeWidth={2.2} />
    </g>
  ),
  agents: (
    <g>
      <path
        d="M35 37c4 7 7 13 9 19M61 37c-4 7-7 13-9 19M38 30h20"
        fill="none"
        stroke="var(--ill-ink)"
        strokeWidth={2.2}
      />
      <circle cx="28" cy="28" r="10" fill="var(--ill-fill)" stroke="var(--ill-ink)" strokeWidth={2.4} />
      <circle cx="68" cy="28" r="10" fill="var(--ill-fill)" stroke="var(--ill-ink)" strokeWidth={2.4} />
      <circle cx="48" cy="68" r="12" fill="var(--acc)" stroke="var(--ill-ink)" strokeWidth={2.4} />
      <path d="M44 66.5l3 3 5.5-6" fill="none" stroke="var(--on-acc)" strokeWidth={2.4} />
    </g>
  ),
  tasks: (
    <g>
      <circle cx="42" cy="44" r="26" fill="var(--ill-fill)" stroke="var(--ill-ink)" strokeWidth={2.4} />
      <path d="M42 30v14l10 6" fill="none" stroke="var(--ill-ink)" strokeWidth={2.4} />
      <path d="M42 12v-4M70 44h4M14 44h-4" stroke="var(--acc)" strokeWidth={2.2} />
      <circle cx="70" cy="70" r="14" fill="var(--acc)" stroke="var(--ill-ink)" strokeWidth={2.4} />
      <path d="M64 70l4.5 4.5L77 66" fill="none" stroke="var(--on-acc)" strokeWidth={2.6} />
    </g>
  ),
  plugins: (
    <g>
      <path
        d="M20 26h15a9 9 0 1 1 18 0h15q4 0 4 4v13a9 9 0 1 1 0 18v13q0 4-4 4H53a9 9 0 1 0-18 0H20q-4 0-4-4V30q0-4 4-4z"
        fill="var(--ill-fill)"
        stroke="var(--ill-ink)"
        strokeWidth={2.4}
      />
      <path d="M40 48h14M47 41v14" stroke="var(--acc)" strokeWidth={2.4} />
    </g>
  ),
  skills: (
    <g>
      <path d="M22 74 56 40" stroke="var(--ill-ink)" strokeWidth={2.6} />
      <path d="M50 30l14 14" stroke="var(--ill-ink)" strokeWidth={2.6} opacity={0.55} />
      <path
        d="M70 12c1.7 8.5 4.3 11.1 12.8 12.8-8.5 1.7-11.1 4.3-12.8 12.8-1.7-8.5-4.3-11.1-12.8-12.8 8.5-1.7 11.1-4.3 12.8-12.8z"
        fill="var(--acc)"
        stroke="none"
      />
      <path
        d="M30 22c.9 4.4 2.2 5.7 6.6 6.6-4.4.9-5.7 2.2-6.6 6.6-.9-4.4-2.2-5.7-6.6-6.6 4.4-.9 5.7-2.2 6.6-6.6z"
        fill="none"
        stroke="var(--acc)"
        strokeWidth={2}
      />
      <path
        d="M20 44c.7 3.4 1.7 4.4 5.1 5.1-3.4.7-4.4 1.7-5.1 5.1-.7-3.4-1.7-4.4-5.1-5.1 3.4-.7 4.4-1.7 5.1-5.1z"
        fill="none"
        stroke="var(--ill-ink)"
        strokeWidth={1.8}
        opacity={0.6}
      />
    </g>
  ),
  engines: (
    <g>
      <path
        d="M30 28h36a4 4 0 0 1 4 4v32a4 4 0 0 1-4 4H30a4 4 0 0 1-4-4V32a4 4 0 0 1 4-4z"
        fill="var(--ill-fill)"
        stroke="var(--ill-ink)"
        strokeWidth={2.4}
      />
      <rect
        x="38"
        y="36"
        width="20"
        height="20"
        rx="3"
        fill="var(--acc)"
        stroke="var(--ill-ink)"
        strokeWidth={2.2}
      />
      <path
        d="M36 28V16M48 28V14M60 28V16M36 68v12M48 68v14M60 68v12M26 36H14M26 48H12M26 60H14M70 36h12M70 48h14M70 60h12"
        stroke="var(--ill-ink)"
        strokeWidth={2.2}
      />
    </g>
  ),
  memory: (
    <g>
      <path
        d="M46 26c-5-7-17-7-21 1-9 0-14 9-9 16-7 5-6 16 2 19-1 9 8 15 16 12 5 6 14 5 17-1z"
        fill="var(--ill-fill)"
        stroke="var(--ill-ink)"
        strokeWidth={2.4}
      />
      <path d="M46 28v52" stroke="var(--ill-ink)" strokeWidth={2} opacity={0.5} />
      <path
        d="M30 44c4-1 7 1 9 4M32 62c3-3 7-3 10-1"
        fill="none"
        stroke="var(--ill-ink)"
        strokeWidth={2}
        opacity={0.75}
      />
      <path
        d="M70 34c1.4 7 3.6 9.2 11 10.6-7.4 1.4-9.6 3.6-11 10.6-1.4-7-3.6-9.2-11-10.6 7.4-1.4 9.6-3.6 11-10.6z"
        fill="var(--acc)"
        stroke="none"
      />
      <circle cx="74" cy="70" r="3" fill="none" stroke="var(--acc)" strokeWidth={2} />
    </g>
  ),
};

export function Illustration({ name }: { name: IllustrationName }): ReactElement {
  return (
    <svg className="ill" viewBox="0 0 96 96" aria-hidden="true" focusable="false">
      {ILL[name]}
    </svg>
  );
}
