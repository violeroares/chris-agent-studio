import { nodeFetch, type ProviderFetch } from './http';

/**
 * Whether the server behind an OpenAI-compatible base URL is a Basalt whose model takes a
 * reasoning effort. Basalt says both in `/props`; anything else is a no. Never throws.
 */
export async function takesReasoningEffort(baseUrl: string, signal: AbortSignal, fetchImpl: ProviderFetch = nodeFetch): Promise<boolean> {
  const root = baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
  try {
    const response = await fetchImpl(`${root}/props`, { method: 'GET', headers: {}, signal });
    if (!response.ok) return false;
    const props = (await response.json()) as { basalt?: unknown; chat_template_caps?: { supports_reasoning_effort?: unknown } };
    return typeof props.basalt === 'object' && props.basalt !== null && props.chat_template_caps?.supports_reasoning_effort === true;
  } catch {
    return false;
  }
}
