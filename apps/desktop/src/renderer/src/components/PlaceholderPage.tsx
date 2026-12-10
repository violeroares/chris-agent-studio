import { useTranslation } from 'react-i18next';
import { ALL_NAV_ITEMS, type Route } from '../routes';
import { Illustration, type IllustrationName } from './Illustrations';

/** Section → empty-state illustration (R0-UX). Settings is not a route since
 * R0-UX.3 (modal from the profile footer) and never reaches this placeholder. */
const ILLUSTRATIONS: Partial<Record<Route, IllustrationName>> = {
  projects: 'projects',
  artifacts: 'artifacts',
  agents: 'agents',
  tasks: 'tasks',
  plugins: 'plugins',
  skills: 'skills',
  engines: 'engines',
  memory: 'memory',
};

/**
 * Honest placeholder for sections whose content arrives after R0
 * (projects, artifacts, agents, tasks, plugins, skills, engines, memory).
 * Renders the section title, an original empty-state illustration and a
 * clear "later stage" note — no simulated functionality.
 */
export function PlaceholderPage({ route }: { route: Route }) {
  const { t } = useTranslation();
  const item = ALL_NAV_ITEMS.find((candidate) => candidate.route === route);
  if (item === undefined) {
    return <></>;
  }
  const illustration = ILLUSTRATIONS[route];
  return (
    <div className="page" data-testid={`page-${route}`}>
      <div className="ph">
        <h1 className="serif">{t(item.labelKey)}</h1>
      </div>
      <div className="empty">
        {illustration !== undefined && <Illustration name={illustration} />}
        <p>{t('comingLater')}</p>
      </div>
    </div>
  );
}
