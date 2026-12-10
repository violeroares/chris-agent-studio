/**
 * Endpoint transport-security helpers (R1-UX.1 audit P1: "Las credenciales
 * guardadas pueden salir de su destino previsto"). Pure functions shared by
 * the protocol layer (credential binding rules in the Core Host composition)
 * and the provider adapters (transport guard at construction).
 *
 * Policy (approved by the audit correction):
 * - HTTPS is allowed anywhere.
 * - Plaintext HTTP is allowed ONLY on loopback endpoints (local engines such
 *   as Basalt on 127.0.0.1 must keep working — R1 manual validation).
 * - A stored credential may never be attached to, or sent toward, a
 *   plaintext non-loopback endpoint; authenticated transports also block
 *   redirects so a 3xx cannot carry the key to another origin.
 */

/** Safe, CAS-generated message for credential-transport denials (never echoes remote material). */
export const CREDENTIAL_TRANSPORT_MESSAGE =
  'credentials require an HTTPS endpoint outside loopback';

/**
 * Strips IPv6 brackets and lower-cases a hostname for comparison
 * (`URL.hostname` keeps brackets for IPv6 literals).
 */
function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '');
}

/** True for `localhost`, IPv4 `127.0.0.0/8` and IPv6 `::1` (loopback only). */
export function isLoopbackHostname(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  if (host === 'localhost' || host === '::1') {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4 !== null) {
    // 127.0.0.0/8; octets are validated by the shape (0-999 upper bound is
    // irrelevant here because only the first octet matters).
    return ipv4[1] === '127';
  }
  return false;
}

/** Parses an absolute http(s) URL; null when malformed or a non-HTTP scheme. */
export function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

/**
 * True when the endpoint may carry credentials over its configured
 * transport: HTTPS anywhere, or plaintext HTTP restricted to loopback.
 * Malformed URLs are never secure.
 */
export function isSecureEndpoint(baseUrl: string): boolean {
  const url = parseHttpUrl(baseUrl);
  if (url === null) {
    return false;
  }
  return url.protocol === 'https:' || isLoopbackHostname(url.hostname);
}