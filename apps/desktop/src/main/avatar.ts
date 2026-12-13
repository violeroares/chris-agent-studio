/**
 * The avatar picture (V2.5 E10): chosen in the native dialog, checked by its
 * content, decoded and reduced to a small square. Only the thumbnail leaves main.
 */
export const AVATAR_MAX_BYTES = 10 * 1024 * 1024;
export const AVATAR_MAX_SIDE = 8_192;
export const AVATAR_MIN_SIDE = 32;
export const AVATAR_SIZE = 256;

/** Dimensions read from the header, so an oversized picture is refused before it is decoded. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 24 && png.every((value, index) => bytes[index] === value)) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]!;
    // Start-of-frame markers carry the size; C4, C8 and CC are tables, not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

export function acceptable(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.length > AVATAR_MAX_BYTES) return false;
  const size = imageSize(bytes);
  return (
    size !== null &&
    Math.min(size.width, size.height) >= AVATAR_MIN_SIDE &&
    Math.max(size.width, size.height) <= AVATAR_MAX_SIDE
  );
}
