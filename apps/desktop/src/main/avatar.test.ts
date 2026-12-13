import { describe, expect, it } from 'vitest';
import { acceptable, imageSize } from './avatar';

const png = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
};

describe('avatar checks', () => {
  it('reads the size of a PNG and a JPEG from their headers', () => {
    expect(imageSize(png(640, 480))).toEqual({ width: 640, height: 480 });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0x00, 0x00]);
    expect(imageSize(jpeg)).toEqual({ width: 640, height: 480 });
  });

  it('refuses what is not a picture, too small or too large', () => {
    expect(acceptable(new TextEncoder().encode('<svg onload="x()"/>'))).toBe(false);
    expect(acceptable(png(16, 16))).toBe(false);
    expect(acceptable(png(100_000, 100_000))).toBe(false);
    expect(acceptable(png(64, 64))).toBe(true);
  });
});
