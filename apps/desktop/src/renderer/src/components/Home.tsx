import { useTranslation } from 'react-i18next';
import type { Mode } from '../routes';
import { Logo } from './Logo';

const SUB_KEY: Record<Mode, string> = {
  chat: 'homeSubChat',
  work: 'homeSubWork',
  code: 'homeSubCode',
};

function greetingKey(hour: number): string {
  if (hour < 6 || hour >= 20) {
    return 'greetingNight';
  }
  return hour < 13 ? 'greetingMorning' : 'greetingAfternoon';
}

/** Welcome screen (NAVEGACION.md §5, DESIGN-SYSTEM.md §13): 80 px logo,
 * serif greeting by hour of day, mode subtitle and the tagline. */
export function Home({ mode }: { mode: Mode }) {
  const { t } = useTranslation();
  const hour = new Date().getHours();
  return (
    <div className="home" data-testid="home">
      <Logo className="logo-big" />
      <h1>{t(greetingKey(hour))}, Chris</h1>
      <p className="sub">{t(SUB_KEY[mode])}</p>
      <p className="faint tagline">{t('tagline')}</p>
    </div>
  );
}
