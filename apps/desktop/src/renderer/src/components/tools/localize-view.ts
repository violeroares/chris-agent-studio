import type { TFunction } from 'i18next';
import type { OperationView } from '@cas/protocol';

const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '_');

/** Translates a known fixed string of the view, otherwise returns it untouched. */
function known(t: TFunction, prefix: string, raw: string): string {
  const key = `${prefix}_${slug(raw)}`;
  return t(key, { defaultValue: raw });
}

function value(t: TFunction, label: string, raw: string): string {
  if (label === 'recursive') {
    return raw === 'true' ? t('r3_yes') : raw === 'false' ? t('r3_no') : raw;
  }
  const diff = /^(\d+) → (\d+) lines$/.exec(raw);
  if (label === 'change' && diff !== null) return t('r3_valLines', { from: diff[1], to: diff[2] });
  return raw;
}

/**
 * The tools build their view in English (it is stored with the call); the
 * renderer localizes the fixed words. Targets, commands, paths, file content
 * and protocol names are never translated.
 */
export function localizeView(t: TFunction, view: OperationView): OperationView {
  const more = /\n… (\d+) more lines$/.exec(view.preview ?? '');
  return {
    ...view,
    title: known(t, 'r3_title', view.title),
    lines: view.lines.map((line) => ({ label: known(t, 'r3_label', line.label), value: value(t, line.label, line.value) })),
    preview:
      view.preview !== null && more !== null
        ? view.preview.replace(/\n… \d+ more lines$/, `\n${t('r3_previewMore', { n: more[1] })}`)
        : view.preview,
  };
}
