import type { ReactNode } from 'react';

interface SettingsRowProps {
  readonly name: ReactNode;
  readonly description?: ReactNode;
  readonly children: ReactNode;
  readonly testId?: string;
  readonly labelFor?: string | undefined;
  readonly wide?: boolean | undefined;
}

export function SettingsRow({ name, description, children, testId, labelFor, wide }: SettingsRowProps) {
  return (
    <div className="set-row" data-testid={testId}>
      <div className="set-row-text">
        {labelFor === undefined ? (
          <span className="set-row-name" id={testId === undefined ? undefined : `${testId}-label`}>{name}</span>
        ) : (
          <label className="set-row-name" htmlFor={labelFor}>{name}</label>
        )}
        {description && <span className="set-row-desc muted">{description}</span>}
      </div>
      <div className={`set-row-control${wide ? ' wide' : ''}`}>{children}</div>
    </div>
  );
}
