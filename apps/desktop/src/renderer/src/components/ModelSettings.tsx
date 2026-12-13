import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MODELS_LOAD_METHOD,
  MODELS_RUNTIME_METHOD,
  MODELS_SET_PARAMETERS_METHOD,
  MODELS_UNLOAD_METHOD,
  effortLevels,
  modelsRuntimeResultSchema,
  type ModelsRuntime,
  type ProviderModel,
  type ReasoningEffort,
} from '@cas/protocol';
import { errorText, type WorkspaceClient } from './workspace/data';

const FIELDS = [
  { key: 'contextWindow', label: 'providerManualContext', stored: 'contextWindowOverride', step: 1 },
  { key: 'maxOutputTokens', label: 'maxOutputTokens', stored: 'maxOutputTokensOverride', step: 1 },
  { key: 'temperature', label: 'temperature', stored: 'temperatureOverride', step: 0.1 },
  { key: 'topP', label: 'providerTopP', stored: 'topPOverride', step: 0.05 },
  { key: 'keepAliveSeconds', label: 'modelKeepAlive', stored: 'keepAliveSecondsOverride', step: 60 },
] as const;

const gib = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1);

/** A model's own values, and what its local engine says it has loaded. */
export function ModelSettings({
  client,
  providerId,
  model,
  onSaved,
}: {
  readonly client: WorkspaceClient;
  readonly providerId: string;
  readonly model: ProviderModel;
  readonly onSaved: () => void;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(FIELDS.map((field) => [field.key, model[field.stored] == null ? '' : String(model[field.stored])])),
  );
  // MOD-01 (0.0.9): the model's default reasoning effort is a choice, not a
  // number; '' means "the provider's default".
  const [effort, setEffort] = useState<string>(model.reasoningEffortOverride ?? '');
  const levels = effortLevels(model.capabilities);
  const [runtime, setRuntime] = useState<ModelsRuntime | null>(null);
  const [busy, setBusy] = useState<'save' | 'load' | 'unload' | null>(null);
  const [outcome, setOutcome] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void client
      .request(MODELS_RUNTIME_METHOD, { providerId })
      .then((result) => {
        if (!cancelled) setRuntime(modelsRuntimeResultSchema.parse(result));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, providerId]);

  const save = async (): Promise<void> => {
    setBusy('save');
    setOutcome(null);
    try {
      const params = Object.fromEntries(FIELDS.map((field) => [field.key, values[field.key]!.trim() === '' ? null : Number(values[field.key])]));
      await client.request(MODELS_SET_PARAMETERS_METHOD, {
        providerId,
        modelId: model.id,
        ...params,
        reasoningEffort: effort === '' ? null : (effort as ReasoningEffort),
      });
      setOutcome({ text: t('modelSaved'), error: false });
      onSaved();
    } catch {
      setOutcome({ text: t('modelInvalid'), error: true });
    } finally {
      setBusy(null);
    }
  };

  const act = async (kind: 'load' | 'unload'): Promise<void> => {
    setBusy(kind);
    setOutcome(null);
    try {
      const result = await client.request(kind === 'load' ? MODELS_LOAD_METHOD : MODELS_UNLOAD_METHOD, { providerId, modelId: model.id }, { timeoutMs: 11 * 60_000 });
      setRuntime(modelsRuntimeResultSchema.parse(result));
    } catch (cause) {
      const inUse = (cause as { details?: { cause?: unknown } }).details?.cause === 'model_in_use';
      setOutcome({ text: inUse ? t('modelInUse') : errorText(cause), error: true });
    } finally {
      setBusy(null);
    }
  };

  const loaded = runtime?.loaded.find((entry) => entry.modelId === model.id);
  const tokens = (value: number): string => value.toLocaleString(i18n.language);
  const facts = [
    model.maxContextWindow ? t('modelMaxContext', { v: tokens(model.maxContextWindow) }) : null,
    loaded?.contextLength ? t('modelLoadedContext', { v: tokens(loaded.contextLength) }) : null,
    model.parameterSize ?? null,
    loaded?.quantization ?? model.quantization ?? null,
    loaded?.sizeBytes ? t('modelMemory', { total: gib(loaded.sizeBytes), gpu: gib(loaded.vramBytes ?? 0), cpu: gib(Math.max(0, loaded.sizeBytes - (loaded.vramBytes ?? 0))) }) : null,
  ].filter((fact) => fact !== null);

  return (
    <>
      {(runtime?.supported === true || facts.length > 0) && (
        <section className="set-section" data-testid="model-engine">
          <h4 className="set-section-title">{t('modelEngine')}</h4>
          {runtime?.supported === true && <p className="set-row-desc">{t(loaded === undefined ? 'modelNotLoaded' : 'modelLoaded')}</p>}
          {facts.length > 0 && <p className="set-row-desc muted">{facts.join(' · ')}</p>}
          {runtime?.supported === true && (
            <div className="row">
              <button type="button" className="btn sec sm" disabled={busy !== null} onClick={() => void act('load')}>
                {t(busy === 'load' ? 'modelLoading' : 'modelLoad')}
              </button>
              <button type="button" className="btn sec sm" disabled={busy !== null || loaded === undefined} onClick={() => void act('unload')}>
                {t('modelUnload')}
              </button>
            </div>
          )}
        </section>
      )}
      <section className="set-section" data-testid="model-parameters">
        <h4 className="set-section-title">{t('providerModelParams')}</h4>
        <p className="set-row-desc muted">{t('modelParamsHelp')}</p>
        <div className="model-fields">
          {levels.length > 0 && (
            <label data-testid="model-param-reasoningEffort">
              {t('reasoningEffort')}
              <select
                className="inp"
                data-testid="model-param-reasoningEffort-select"
                value={effort}
                onChange={(event) => setEffort(event.target.value)}
              >
                <option value="">{t('modelDefault')}</option>
                {levels.map((level) => (
                  <option key={level} value={level}>
                    {t(`reasoningEffort${level.charAt(0).toUpperCase()}${level.slice(1)}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {FIELDS.filter((field) => field.key !== 'keepAliveSeconds' || runtime?.supported === true).map((field) => (
            <label key={field.key}>
              {t(field.label)}
              <input
                className="inp"
                type="number"
                step={field.step}
                data-testid={`model-param-${field.key}`}
                value={values[field.key]}
                placeholder={t('modelDefault')}
                onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
              />
            </label>
          ))}
        </div>
        <button type="button" className="btn sec sm" data-testid="model-params-save" disabled={busy !== null} onClick={() => void save()}>
          {t('modelSave')}
        </button>
        {outcome !== null && (
          <p className={`set-row-desc ${outcome.error ? 'err' : 'muted'}`} role="status">
            {outcome.text}
          </p>
        )}
      </section>
    </>
  );
}
