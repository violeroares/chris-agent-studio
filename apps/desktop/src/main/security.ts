import { extname, resolve, sep } from 'node:path';

/**
 * Strict CSP for the packaged renderer served through the private `app://`
 * scheme (SEGURIDAD.md §4). No inline scripts; inline styles stay allowed
 * because React/Vite inject <style> elements at runtime.
 */
export const CSP_PROD = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
].join('; ');

/**
 * CSP for the Vite dev server only: the React refresh preamble is an inline
 * module script and HMR needs websocket connections. Never used packaged.
 */
export const CSP_DEV = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' ws: http://127.0.0.1:* http://localhost:*",
].join('; ');

const MIME_BY_EXTENSION: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export function mimeForPath(filePath: string): string {
  const extension = extname(filePath).toLowerCase();
  return MIME_BY_EXTENSION[extension] ?? 'application/octet-stream';
}

/**
 * Resolves a URL pathname from the `app://` handler against the renderer
 * directory. Returns null for anything that escapes the directory, contains
 * control characters/NUL, or fails to decode. This is the R0 subset of the
 * PathGuard idea (static asset serving); the full N1 PathGuard (realpath,
 * TOCTOU, reparse points) arrives with tools in R3.
 */
export function resolveRendererAsset(rendererDir: string, urlPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  // eslint-disable-next-line no-control-regex -- rejecting control chars is the point
  if (/[\x00-\x1f\x7f]/.test(decoded)) {
    return null;
  }
  const base = resolve(rendererDir);
  const relative = decoded.startsWith('/') ? decoded : `/${decoded}`;
  const candidate = resolve(base, `.${relative}`);
  const baseWithSeparator = base.endsWith(sep) ? base : `${base}${sep}`;
  if (candidate === base || candidate.startsWith(baseWithSeparator)) {
    return candidate;
  }
  return null;
}
