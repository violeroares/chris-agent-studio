/** The words for a compaction that did not happen. The history is unchanged in every case. */
export function compactionErrorText(cause: unknown, t: (key: string) => string): string {
  const error = (typeof cause === 'object' && cause !== null ? cause : {}) as { code?: unknown; message?: unknown; details?: { cause?: unknown } };
  if (error.code === 'E_ABORTED') return t('compactionCancelled');
  if (error.details?.cause === 'summary_truncated') return t('compactionTruncated');
  if (error.details?.cause === 'summary_too_long') return t('compactionTooLong');
  return `${t('compactionFailed')} ${typeof error.message === 'string' ? error.message : String(cause)}`;
}
