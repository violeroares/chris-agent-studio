import { useTranslation } from 'react-i18next';
import { MODES, type Mode } from '../routes';
import { Icon } from './icons';

interface ModeSelectorProps {
  readonly mode: Mode;
  readonly onModeChange: (mode: Mode) => void;
  /**
   * 'sb': top of the sidebar; 'tb': compact fallback in the header;
   * 'h1': conversation header (adaptive, labels at the wide level, V2.4 R1).
   */
  readonly variant: 'sb' | 'tb' | 'h1';
}

/**
 * Compact Chat/Work/Code selector (R0-UX revision after V2.2; V2.4 R1 header
 * keeps icon+label buttons at the wide level). Icon-only buttons with
 * tooltip, accessible name and a clear pressed state.
 */
export function ModeSelector({ mode, onModeChange, variant }: ModeSelectorProps) {
  const { t } = useTranslation();
  const withLabels = variant === 'h1';
  return (
    <div
      className={`seg mseg mseg-${variant}${withLabels ? ' h1-mseg' : ''}`}
      role="group"
      aria-label={t('mode')}
      data-testid="mode-seg"
    >
      {MODES.map((item, index) => (
        <button
          key={item.value}
          type="button"
          data-testid={`mode-${item.value}`}
          aria-pressed={mode === item.value}
          aria-label={t(item.labelKey)}
          title={t(item.labelKey)}
          data-kbd={withLabels ? `Ctrl+${index + 1}` : undefined}
          onClick={() => onModeChange(item.value)}
        >
          <Icon name={item.icon} />
          {withLabels && <span className="lb">{t(item.labelKey)}</span>}
        </button>
      ))}
    </div>
  );
}
