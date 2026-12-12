/**
 * Parity and consistency tests for the Icon System 1.0.0 integration
 * (HANDOFF-ICON-SYSTEM.md §5). The generator (tools/scripts/generate-
 * graphics.mjs) turns the official SVGs + manifest.json into the committed
 * *.generated.ts modules; these tests re-derive the expected markup
 * independently from the sources and compare.
 *
 * Plain JavaScript (.mjs): runs in the 'unit' vitest project.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ICON_ALIASES,
  ICON_NAMES,
  ICON_PATHS,
  ICON_SYSTEM_VERSION,
} from '../../apps/desktop/src/renderer/src/components/icons.generated';
import {
  ILLUSTRATION_MARKUP,
  ILLUSTRATION_NAMES,
} from '../../apps/desktop/src/renderer/src/components/illustrations.generated';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const designRoot = join(repoRoot, 'docs', 'diseno');
const graphicsRoot = join(designRoot, 'recursos-graficos');
const manifest = JSON.parse(readFileSync(join(graphicsRoot, 'manifest.json'), 'utf8'));

/** Same normalization the generator applies (HANDOFF §1), re-implemented here
 * so the parity check stays independent from the generator code. */
function normalizeSvg(raw) {
  return raw
    .replace(/<metadata>[\s\S]*?<\/metadata>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\s+xmlns:[\w.-]+="[^"]*"/g, '')
    .replace(/\s+role="[^"]*"/g, '')
    .replace(/\s+aria-label="[^"]*"/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function innerOf(normalized) {
  const open = normalized.indexOf('>');
  const close = normalized.lastIndexOf('</svg>');
  expect(close).toBeGreaterThan(open);
  return normalized.slice(open + 1, close);
}

function readSvg(relativeFromDesignRoot) {
  return normalizeSvg(readFileSync(join(designRoot, relativeFromDesignRoot), 'utf8'));
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

const vigenteIcons = manifest.iconos.filter((entry) => entry.status === 'vigente');
const reservedIcons = manifest.iconos.filter((entry) => entry.status !== 'vigente');

describe('generate-graphics parity (HANDOFF-ICON-SYSTEM §5)', () => {
  it('generates every vigente icon with markup identical to its SVG', () => {
    expect(vigenteIcons).toHaveLength(101);
    expect(ICON_NAMES).toHaveLength(101);
    for (const entry of vigenteIcons) {
      expect(ICON_PATHS[entry.name]).toBe(innerOf(readSvg(entry.file)));
    }
  });

  it('generates every illustration with markup identical to its SVG', () => {
    expect(manifest.ilustraciones).toHaveLength(12);
    expect(ILLUSTRATION_NAMES).toHaveLength(12);
    for (const entry of manifest.ilustraciones) {
      expect(ILLUSTRATION_MARKUP[entry.name]).toBe(innerOf(readSvg(entry.file)));
    }
  });

  it('keeps manifest and files in sync (both directories)', () => {
    const diskIcons = readdirSync(join(graphicsRoot, 'icons'))
      .filter((name) => name.endsWith('.svg'))
      .map((name) => name.slice(0, -4))
      .sort();
    const manifestIcons = manifest.iconos.map((entry) => entry.name).sort();
    expect(diskIcons).toEqual(manifestIcons);
    const diskIllustrations = readdirSync(join(graphicsRoot, 'illustrations'))
      .filter((name) => name.endsWith('.svg'))
      .map((name) => name.slice(0, -4))
      .sort();
    expect(diskIllustrations).toEqual(manifest.ilustraciones.map((entry) => entry.name).sort());
  });

  it('excludes reserved names and obsolete aliases from the registry', () => {
    for (const entry of reservedIcons) {
      // inbox.svg exists on disk (reserved for future use) but must not ship.
      expect(readFileSync(join(designRoot, entry.file), 'utf8')).toContain('<svg');
      expect(ICON_NAMES).not.toContain(entry.name);
    }
    expect(manifest.reservados).toEqual(['inbox']);
    expect(ICON_NAMES).not.toContain('inbox');
    for (const alias of Object.keys(manifest.alias)) {
      expect(ICON_NAMES).not.toContain(alias);
    }
  });

  it('publishes the manifest version and the documented alias map', () => {
    expect(ICON_SYSTEM_VERSION).toBe(manifest.version);
    expect(ICON_SYSTEM_VERSION).toBe('1.0.0');
    expect(ICON_ALIASES).toEqual({ memory: 'ram', puzzle: 'plugins', work: 'modeWork' });
    for (const [alias, entry] of Object.entries(manifest.alias)) {
      expect(ICON_ALIASES[alias]).toBe(entry.usar);
    }
  });
});

describe('Windows icon distribution (HANDOFF-ICON-SYSTEM §5.6/§8)', () => {
  const officialIco = join(graphicsRoot, ...manifest.distribucion.windows_ico.split('/'));
  const shippedIco = join(repoRoot, 'apps', 'desktop', 'build', 'icon.ico');

  it('keeps the approved source and the reviewed edge-to-edge render', () => {
    expect(sha256(readFileSync(officialIco))).toBe(
      'e1b3d6fef70e85bc2f992d2f55fdf88a86ebce25d43aac4685796439ee3848ac',
    );
    expect(sha256(readFileSync(shippedIco))).toBe(
      '8fa03d36ea853b5711e8f9735a9204ed1c6660f45c7c9673f024f4dd3a28b224',
    );
  });

  it('contains the required Windows sizes (16-256 px)', () => {
    const ico = readFileSync(shippedIco);
    expect(ico.readUInt16LE(0)).toBe(0); // reserved
    expect(ico.readUInt16LE(2)).toBe(1); // icon type
    const count = ico.readUInt16LE(4);
    expect(count).toBe(8);
    const sizes = [];
    for (let index = 0; index < count; index += 1) {
      const offset = 6 + index * 16;
      // A 0 byte encodes 256 px in the directory entry.
      const width = ico[offset] === 0 ? 256 : ico[offset];
      const height = ico[offset + 1] === 0 ? 256 : ico[offset + 1];
      expect(width).toBe(height);
      const start = ico.readUInt32LE(offset + 12);
      const length = ico.readUInt32LE(offset + 8);
      const png = ico.subarray(start, start + length);
      expect(png.length).toBe(length);
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(png.readUInt32BE(16)).toBe(width);
      expect(png.readUInt32BE(20)).toBe(height);
      expect(png[25]).toBe(6); // RGBA
      sizes.push(width);
    }
    expect(sizes.sort((a, b) => a - b)).toEqual([16, 20, 24, 32, 40, 48, 64, 256]);
  });
});

describe('official logo parity (HANDOFF-ICON-SYSTEM §5.5)', () => {
  const logoSvg = readSvg('recursos-graficos/branding/logo.svg');
  const logoComponent = readFileSync(
    join(repoRoot, 'apps', 'desktop', 'src', 'renderer', 'src', 'components', 'Logo.tsx'),
    'utf8',
  );

  it('Logo.tsx uses the approved branding strokes and viewBox', () => {
    const svgPaths = [...logoSvg.matchAll(/<path d="([^"]+)" stroke-width="(\d+)"/g)].map((match) => ({
      d: match[1],
      width: match[2],
    }));
    expect(svgPaths).toHaveLength(2);
    const componentPaths = [...logoComponent.matchAll(/d="([^"]+)"[\s\S]*?strokeWidth=\{(\d+)\}/g)].map(
      (match) => ({ d: match[1], width: match[2] }),
    );
    expect(componentPaths).toEqual(svgPaths);
    expect(logoComponent).toContain('viewBox="0 0 120 120"');
    expect(logoSvg).toContain('viewBox="0 0 120 120"');
  });
});
