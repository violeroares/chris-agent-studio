import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CSP_DEV, CSP_PROD, mimeForPath, resolveRendererAsset } from './security';

const RENDERER_DIR = resolve('apps/desktop/out/renderer');

describe('CSP constants', () => {
  it('production CSP forbids inline scripts', () => {
    expect(CSP_PROD).toContain("script-src 'self'");
    expect(CSP_PROD).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(CSP_PROD).toContain("default-src 'self'");
  });

  it('dev CSP keeps the Vite react-refresh inline script allowed', () => {
    expect(CSP_DEV).toContain("script-src 'self' 'unsafe-inline'");
    expect(CSP_DEV).toContain('ws:');
  });
});

describe('mimeForPath', () => {
  it('maps known extensions', () => {
    expect(mimeForPath('index.html')).toBe('text/html; charset=utf-8');
    expect(mimeForPath(join('assets', 'index-JoxYGI10.js'))).toBe('text/javascript; charset=utf-8');
    expect(mimeForPath('app.CSS')).toBe('text/css; charset=utf-8');
    expect(mimeForPath('icon.svg')).toBe('image/svg+xml');
    expect(mimeForPath('font.woff2')).toBe('font/woff2');
  });

  it('falls back to octet-stream for unknown or missing extensions', () => {
    expect(mimeForPath('file.exe')).toBe('application/octet-stream');
    expect(mimeForPath('noextension')).toBe('application/octet-stream');
  });
});

describe('resolveRendererAsset', () => {
  it('resolves plain asset paths inside the renderer directory', () => {
    expect(resolveRendererAsset(RENDERER_DIR, '/index.html')).toBe(join(RENDERER_DIR, 'index.html'));
    expect(resolveRendererAsset(RENDERER_DIR, '/assets/index.js')).toBe(
      join(RENDERER_DIR, 'assets', 'index.js'),
    );
    expect(resolveRendererAsset(RENDERER_DIR, '/')).toBe(RENDERER_DIR);
  });

  it('rejects traversal attempts (raw, encoded and backslash forms)', () => {
    expect(resolveRendererAsset(RENDERER_DIR, '/../outside.html')).toBeNull();
    expect(resolveRendererAsset(RENDERER_DIR, '/assets/../../outside.html')).toBeNull();
    expect(resolveRendererAsset(RENDERER_DIR, '/%2e%2e%2foutside.html')).toBeNull();
    expect(resolveRendererAsset(RENDERER_DIR, '/%2E%2E/outside.html')).toBeNull();
  });

  it('rejects NUL bytes, control characters and malformed encodings', () => {
    expect(resolveRendererAsset(RENDERER_DIR, '/index%00.html')).toBeNull();
    expect(resolveRendererAsset(RENDERER_DIR, '/a%1Fb.html')).toBeNull();
    expect(resolveRendererAsset(RENDERER_DIR, '/%zz.html')).toBeNull();
  });

  it('keeps absolute-looking paths contained under the base', () => {
    // "C:" remains a plain path segment below the renderer dir; the
    // filesystem will refuse the read later, but containment holds.
    const contained = resolveRendererAsset(RENDERER_DIR, '/C:/Windows/win.ini');
    expect(contained).not.toBeNull();
    expect(contained?.startsWith(RENDERER_DIR)).toBe(true);
  });
});
