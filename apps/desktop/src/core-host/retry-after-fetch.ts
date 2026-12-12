import type { ProviderFetch } from '@cas/providers';

/** The three date formats HTTP allows (RFC 9110 §5.6.7); the last one carries no zone and is GMT. */
const HTTP_DATE =
  /^(?:[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT|[A-Z][a-z]+day, \d{2}-[A-Z][a-z]{2}-\d{2} \d{2}:\d{2}:\d{2} GMT|([A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2} \d{4}))$/;

/**
 * `Retry-After` may be a number of seconds or a date; adapters read seconds. A date is turned into
 * the seconds left until it (none, if it has passed) before the adapter sees it. Any other value
 * is left as it came.
 */
export function withRetryAfterSeconds(inner: ProviderFetch, now: () => number): ProviderFetch {
  return async (url, init) => {
    const response = await inner(url, init);
    const headers = response.headers as Record<string, string> | undefined;
    const value = headers?.['retry-after']?.trim();
    const match = value === undefined ? null : HTTP_DATE.exec(value);
    if (headers === undefined || match === null) return response;
    const at = Date.parse(match[1] === undefined ? value! : `${match[1]} GMT`);
    if (!Number.isNaN(at)) headers['retry-after'] = String(Math.max(0, Math.ceil((at - now()) / 1000)));
    return response;
  };
}
