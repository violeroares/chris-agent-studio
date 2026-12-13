import type { ElectronApplication, Page } from '@playwright/test';

/** Presses "allow" on every confirmation window main opens, as a person would. */
export function allowConfirmations(app: ElectronApplication): void {
  const answer = (page: Page): void => {
    void (async () => {
      if (!page.url().startsWith('data:')) await page.waitForURL(/^data:/, { timeout: 5_000 });
      await page.getByTestId('confirm-allow').click();
    })().catch(() => undefined);
  };
  app.on('window', answer);
}
