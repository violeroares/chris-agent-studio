import type { JsonValue } from '@cas/protocol';

/** Deterministic JSON: object keys sorted, no whitespace. The digest is computed over this form. */
export function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] as JsonValue)}`).join(',')}}`;
}

/** Hashing is a port because @cas/core must not import Node's crypto. */
export interface HashPort {
  sha256Hex(text: string): string;
}

/** Fields that describe an operation exactly; any change yields a different digest. */
export function operationDigest(
  hash: HashPort,
  tool: { readonly name: string; readonly version: string; readonly trustLevel: string },
  canonical: { readonly [key: string]: JsonValue },
): string {
  return hash.sha256Hex(
    canonicalJson({ tool: tool.name, version: tool.version, trust: tool.trustLevel, operation: canonical as JsonValue }),
  );
}

/** Replaces long strings with size and hash so audit rows never hold file contents. */
export function summarizeArguments(hash: HashPort, raw: unknown, maxLength = 3_000): string {
  const shorten = (value: unknown, depth: number): JsonValue => {
    if (typeof value === 'string') {
      return value.length > 200 ? `<${value.length} chars sha256:${hash.sha256Hex(value).slice(0, 12)}>` : value;
    }
    if (value === null || typeof value === 'number' || typeof value === 'boolean') {
      return value;
    }
    if (depth > 4) {
      return '<nested>';
    }
    if (Array.isArray(value)) {
      return value.slice(0, 50).map((item) => shorten(item, depth + 1));
    }
    if (typeof value === 'object') {
      const out: { [key: string]: JsonValue } = {};
      for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 50)) {
        out[key.slice(0, 80)] = shorten(item, depth + 1);
      }
      return out;
    }
    return '<unsupported>';
  };
  const text = canonicalJson(shorten(raw, 0));
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}
