import { useTranslation } from 'react-i18next';
import { MODES, type Mode } from '../routes';
import { Icon } from './icons';

interface ModeSelectorProps {
  readonly mode: Mode;
  readonly onModeChange: (mode: Mode) => void;
  /** 'sb': top of the sidebar; 'tb': compact fallback in the header. */
  readonly variant: 'sb' | 'tb';
}

/**
 * Compact Chat/Work/Code selector (R0-UX revision after V2.2): icon-only
 * buttons with tooltip, accessible name and a clear pressed state. Lives at
 * the top of the sidebar; the header shows the same control when the sidebar
 * is collapsed or hidden.
 */
export function ModeSelector({ mode, onModeChange, variant }: ModeSelectorProps) {
  const { t } = useTranslation();
  return (
    <div className={`seg mseg mseg-${variant}`} role="group" aria-label={t('mode')} data-testid="mode-seg">
      {MODES.map((item) => (
        <button
          key={item.value}
          type="button"
          data-testid={`mode-${item.value}`}
          aria-pressed={mode === item.value}
          aria-label={t(item.labelKey)}
          title={t(item.labelKey)}
          onClick={() => onModeChange(item.value)}
        >
          <Icon name={item.icon} />
        </button>
      ))}
    </div>
  );
}
