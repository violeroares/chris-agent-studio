import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '../icons';
import { Chips, EmptyState, Ghost, PageHeader } from './ui';

export const ARTIFACT_TYPES = [
  ['projectedHtml', 'app'],
  ['projectedDoc', 'doc'],
  ['projectedMarkdown', 'md'],
  ['v24_typeCode', 'code'],
  ['projectedDiagram', 'diagram'],
  ['projectedTable', 'table'],
  ['projectedChart', 'chart'],
  ['v24_pdf', 'file'],
  ['projectedImage', 'image'],
  ['v24_webApp', 'grid'],
] as const satisfies readonly (readonly [string, IconName])[];

export function ArtifactsPage({ openSearch, openViewer }: {
  openSearch: () => void;
  openViewer: () => void;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('all');
  const selected = ARTIFACT_TYPES.find(([key]) => key === filter);
  return (
    <div className="page">
      <PageHeader
        title="artifacts"
        description="projectedArtifactsIntro"
        actions={
          <button type="button" className="btn sec" onClick={openSearch}>
            <Icon name="search" size="sm" />
            {t('search')}
          </button>
        }
      />
      <Chips items={['all', ...ARTIFACT_TYPES.map(([key]) => key)]} value={filter} onChange={setFilter} />
      <EmptyState art="artifacts" text={filter === 'all' ? 'v24_artifactsEmpty' : 'projectedEmptyArtifactType'} />
      <Ghost>
        <div className="art-grid">
          <button type="button" className="art-it ghost" data-testid="open-artifact-viewer" onClick={openViewer}>
            <span className="pv">
              <Icon name={selected?.[1] ?? 'artifacts'} size="lg" />
            </span>
            <b className="ghost-text">{t('v24_artifactTitle')}</b>
            <small>
              {t(selected?.[0] ?? 'projectedType')} · {t('wsProject')} · {t('wsDate')}
            </small>
          </button>
        </div>
      </Ghost>
    </div>
  );
}
