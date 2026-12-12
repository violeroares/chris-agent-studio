// Offline graphics tooling only. Run with the pinned Electron and a temporary profile.
import electron from 'electron';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function windowsIcon(source) {
  const profile = mkdtempSync(join(tmpdir(), 'cas-icon-'));
  const output = join(profile, 'icon.ico');
  try {
    execFileSync(
      electron,
      [
        fileURLToPath(import.meta.url),
        '--user-data-dir=' + profile,
        '--icon-source=' + source,
        '--icon-output=' + output,
      ],
      {
        windowsHide: true,
        timeout: 30000,
        stdio: 'inherit',
      },
    );
    return readFileSync(output);
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Keep the official tile, radius, paths and strokes. Frame the 240-unit tile
// edge to edge instead of including eight empty units on each side.
function svg(source, name) {
  const original = readFileSync(join(dirname(source), '..', name), 'utf8');
  if (!original.includes('<rect x="8" y="8" width="240" height="240"')) {
    throw new Error('Check the Windows tile bounds before changing the viewBox');
  }
  return original.replace('viewBox="0 0 256 256"', 'viewBox="8 8 240 240"');
}

/* global Image, document */
async function rasterize(xml, size) {
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, size, size);
  const alpha = (x, y) => ctx.getImageData(x, y, 1, 1).data[3];
  for (const edge of [0, size - 1]) {
    if (alpha(edge, size / 2) !== 255 || alpha(size / 2, edge) !== 255 || alpha(edge, edge) !== 0) {
      throw new Error('Incorrect tile coverage at ' + size);
    }
  }
  return canvas.toDataURL('image/png').split(',')[1];
}

async function render() {
  const { app, BrowserWindow } = electron;
  const source = app.commandLine.getSwitchValue('icon-source');
  const output = app.commandLine.getSwitchValue('icon-output');
  const original = readFileSync(source);
  const count = original.readUInt16LE(4);
  const header = Buffer.from(original.subarray(0, 6 + count * 16));
  const parts = [header];
  const small = svg(source, 'icono-app-pequeno.svg');
  const large = svg(source, 'icono-app.svg');
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  await win.loadURL('about:blank');
  let offset = header.length;
  for (let index = 0; index < count; index++) {
    const entry = 6 + index * 16;
    const size = header[entry] || 256;
    const xml = size <= 32 ? small : large;
    const data = await win.webContents.executeJavaScript(
      `(${rasterize.toString()})(${JSON.stringify(xml)}, ${size})`,
    );
    const png = Buffer.from(data, 'base64');
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    parts.push(png);
    offset += png.length;
  }
  writeFileSync(output, Buffer.concat(parts));
}

if (process.versions.electron) {
  const { app } = electron;
  app.disableHardwareAcceleration();
  app
    .whenReady()
    .then(render)
    .then(
      () => app.exit(0),
      (error) => {
        console.error(error);
        app.exit(1);
      },
    );
}
