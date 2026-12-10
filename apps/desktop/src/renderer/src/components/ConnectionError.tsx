import { useTranslation } from 'react-i18next';

export interface ConnectionErrorProps {
  /**
   * 'disconnected': a live session was lost (the Core Host died, H03).
   * 'error': the connection/boot itself failed. Both states are recoverable
   * through the explicit reconnect action — pending writes with unknown
   * results are never replayed automatically.
   */
  readonly kind: 'disconnected' | 'error';
  readonly detail: string | null;
  readonly onReconnect: () => void;
}

/**
 * Recoverable connection error panel (H03): explains the lost/failed session
 * and offers the single explicit recovery action. Rendered in place of the
 * screen content while the bridge is down.
 */
export function ConnectionError({ kind, detail, onReconnect }: ConnectionErrorProps) {
  const { t } = useTranslation();
  return (
    <div className="conn-error" data-testid="connection-error" role="alert">
      <h2 className="conn-error-title">
        {kind === 'disconnected' ? t('connectionLostTitle') : t('connectionFailedTitle')}
      </h2>
      {detail !== null && detail !== '' && <p className="conn-error-detail muted">{detail}</p>}
      <p className="conn-error-note muted">{t('connectionNote')}</p>
      <button type="button" className="btn sec" data-testid="connection-reconnect" onClick={onReconnect}>
        {t('reconnect')}
      </button>
    </div>
  );
}