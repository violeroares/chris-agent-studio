import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

test.setTimeout(90000);

const APP_ENTRY = join(__dirname, '..', 'apps', 'desktop', 'out', 'main', 'index.js');

/**
 * DEV-01: a run that is not the installed application keeps everything in its own
 * profile, and says so. Launched without `--user-data-dir`, the variable is the
 * only thing that places it.
 */
test('a development run uses the profile it was given and marks itself', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cas-profile-'));
  const app = await electron.launch({
    args: [APP_ENTRY],
    env: { ...(process.env as Record<string, string>), CAS_PROFILE_DIR: directory },
  });
  try {
    const paths = await app.evaluate(({ app: running }) => ({
      userData: running.getPath('userData'),
      sessionData: running.getPath('sessionData'),
    }));
    expect(resolve(paths.userData)).toBe(resolve(directory));
    expect(resolve(paths.sessionData)).toBe(resolve(directory));
    const page = await app.firstWindow();
    await expect(page.getByTestId('dev-profile')).toBeVisible();
    expect(existsSync(join(directory, 'studio.db'))).toBe(true);
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
