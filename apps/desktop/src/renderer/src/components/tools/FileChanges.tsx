import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { ToolCallDTO } from '@cas/protocol';
import { Icon } from '../icons';
import { fileChanges, fileName, totals } from './changes';

export function LineCounts({ added, removed }: { readonly added: number; readonly removed: number }): ReactElement {
  return (
    <span className="counts">
      {added > 0 && <span className="add">+{added}</span>}
      {removed > 0 && <span className="del">−{removed}</span>}
    </span>
  );
}

/** The files an answer created or changed, at its end. */
export function FileChanges({ calls }: { readonly calls: readonly ToolCallDTO[] }): ReactElement | null {
  const { t } = useTranslation();
  const changes = fileChanges(calls);
  if (changes.length === 0) return null;
  const key = changes.every((change) => change.created) ? 'filesCreated' : 'filesChanged';
  return (
    <section className="files-card" data-testid="file-changes">
      <h4>{t(key, { count: changes.length })}</h4>
      <ul>
        {changes.map((change) => (
          <li key={change.path} title={change.path}>
            <Icon name="code" size="xs" />
            <span className="name">{fileName(change.path)}</span>
            <LineCounts {...change} />
          </li>
        ))}
      </ul>
      {(() => {
        const total = totals(changes);
        // Only a real, non-empty total is shown: no invented "Total" without values.
        return changes.length > 1 && (total.added > 0 || total.removed > 0) ? (
          <p>
            {t('filesTotal')} <LineCounts {...total} />
          </p>
        ) : null;
      })()}
    </section>
  );
}
