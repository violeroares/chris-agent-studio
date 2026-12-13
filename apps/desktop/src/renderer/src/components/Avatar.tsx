import { displayName, type ProfileResult } from '@cas/protocol';
import { Icon } from './icons';

/** The picture, else the initial of the name, else a neutral mark. */
export function Avatar({ profile, large = false }: { profile: ProfileResult; large?: boolean }) {
  const className = large ? 'av large' : 'av';
  if (profile.avatar !== null) return <img className={className} src={profile.avatar} alt="" />;
  const name = displayName(profile.profile);
  return (
    <span className={className} style={{ background: 'var(--acc)', color: 'var(--on-acc)' }} aria-hidden="true">
      {name === null ? <Icon name="agents" size="sm" /> : [...name][0]!.toUpperCase()}
    </span>
  );
}
