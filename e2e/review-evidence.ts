import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

export async function captureReviewState(page: Page, name: string): Promise<void> {
  if (process.env['CAS_CAPTURE_V24'] !== '1') return;
  const run = process.env['CAS_CAPTURE_RUN'] ?? 'final';
  if (!/^[a-z0-9-]+$/.test(run)) throw new Error('Invalid capture run name');
  const folder = join(__dirname, '..', 'docs', 'desarrollo', 'evidencias', 'R1-UX1-B-CLAUDE-FINAL', run);
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: join(folder, name + '-app.png'), animations: 'disabled' });
}
