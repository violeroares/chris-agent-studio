import { settingsValueSchemas } from '@cas/protocol';

/**
 * Zoom IPC validation (R0-UX.2): the renderer proposes a preset percent;
 * the main process re-validates it against the protocol schema and converts
 * it to the Chromium zoom factor passed to webContents.setZoomFactor.
 * Returns null for anything outside the documented presets — the same
 * never-trust-the-renderer posture as WINDOW_SET_CHROME_CHANNEL.
 */
export function resolveZoomFactor(percent: unknown): number | null {
  const parsed = settingsValueSchemas.zoom.safeParse(percent);
  if (!parsed.success) {
    return null;
  }
  return parsed.data / 100;
}
