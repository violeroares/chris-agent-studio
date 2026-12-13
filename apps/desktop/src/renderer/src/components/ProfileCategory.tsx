import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PROFILE_PICK_AVATAR_METHOD,
  PROFILE_REMOVE_AVATAR_METHOD,
  PROFILE_SET_METHOD,
  profileResultSchema,
  type ProfileResult,
  type UserProfile,
} from '@cas/protocol';
import { PICK_FOLDER_TIMEOUT_MS, type WorkspaceClient } from './workspace/data';
import { Avatar } from './Avatar';

/** Name and picture of the person, shown in the interface only (V2.5 E10). */
export function ProfileCategory({
  client,
  value,
  onChange,
}: {
  client: WorkspaceClient | null;
  value: ProfileResult;
  onChange: (result: ProfileResult) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<UserProfile>(value.profile);
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const run = async (method: string, params: unknown, options?: { timeoutMs: number }): Promise<void> => {
    if (client === null) return;
    setFailure(null);
    setSaved(false);
    try {
      const result = profileResultSchema.parse(await client.request(method, params, options));
      onChange(result);
      setSaved(method === PROFILE_SET_METHOD);
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const field = (key: 'fullName' | 'preferredName', label: string, max: number) => (
    <label className="profile-field">
      <span>{t(label)}</span>
      <input
        className="inp"
        data-testid={`profile-${key}`}
        maxLength={max}
        value={draft[key]}
        onChange={(event) => {
          setSaved(false);
          setDraft({ ...draft, [key]: event.target.value });
        }}
      />
    </label>
  );
  return (
    <form
      className="profile-form"
      onSubmit={(event) => {
        event.preventDefault();
        void run(PROFILE_SET_METHOD, draft);
      }}
    >
      <div className="row">
        <Avatar profile={value} large />
        <button type="button" className="btn sec sm" disabled={client === null} onClick={() => void run(PROFILE_PICK_AVATAR_METHOD, {}, { timeoutMs: PICK_FOLDER_TIMEOUT_MS })}>
          {t('profile_choosePicture')}
        </button>
        {value.avatar !== null && (
          <button type="button" className="btn ghost sm" onClick={() => void run(PROFILE_REMOVE_AVATAR_METHOD, {})}>
            {t('profile_removePicture')}
          </button>
        )}
      </div>
      {field('fullName', 'profile_fullName', 120)}
      {field('preferredName', 'profile_preferredName', 60)}
      <label className="row">
        <input type="checkbox" checked={draft.greeting} onChange={(event) => setDraft({ ...draft, greeting: event.target.checked })} />
        <span>{t('profile_greeting')}</span>
      </label>
      <p className="note">{t('profile_note')}</p>
      <div className="row">
        <button type="submit" className="btn pri sm" data-testid="profile-save" disabled={client === null}>
          {t('r2_save')}
        </button>
        {saved && <span className="note" role="status">{t('profile_saved')}</span>}
      </div>
      {failure !== null && <p className="note err" role="alert">{failure}</p>}
    </form>
  );
}
