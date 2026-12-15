import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Page, _electron as electron, expect, test } from '@playwright/test';
import { allowConfirmations } from './confirmations';

/**
 * R2: agents, projects (with a folder chosen in the native dialog), project
 * documentation and memory created from the UI survive a restart, and the
 * global search opens a real project. Always on a temporary profile.
 */
const APP_ENTRY = join(__dirname, '../apps/desktop/out/main/index.js');
const root = mkdtempSync(join(tmpdir(), 'cas-e2e-workspace-'));
const userData = join(root, 'profile');
const repo = join(root, 'repo');
mkdirSync(join(repo, '.git'), { recursive: true });

let app: ElectronApplication | undefined;

async function launch(): Promise<Page> {
  app = await electron.launch({ args: [APP_ENTRY, `--user-data-dir=${userData}`] });
  // Adding a folder asks whether to trust it, in a window of main.
  allowConfirmations(app);
  const page = await app.firstWindow();
  await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready');
  return page;
}

async function goTo(page: Page, route: 'agents' | 'projects' | 'memory'): Promise<void> {
  if (route === 'memory') {
    await page.getByTestId('nav-more').click();
    await page.getByTestId('menu-item-more-memory').click();
  } else {
    await page.getByTestId(`nav-${route}`).click();
  }
  await expect(page.getByTestId(`projected-page-${route}`)).toBeVisible();
}

test.afterAll(async () => {
  const child = app?.process();
  await app?.close();
  if (child !== undefined && child.exitCode === null) {
    await new Promise((resolve) => child.once('exit', resolve));
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 300 });
});

test('agents, projects, folders and memory persist across a restart', async () => {
  let page = await launch();

  await goTo(page, 'agents');
  await page.getByTestId('new-agent').click();
  await page.getByTestId('agent-name').fill('Atlas');
  await page.getByTestId('agent-instructions').fill('Responde en una frase.');
  await page.getByTestId('dialog-submit').click();
  await expect(page.getByText('Atlas', { exact: true })).toBeVisible();

  // The native dialog cannot be driven: main's call is replaced for this run.
  await app!.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, repo);
  await goTo(page, 'projects');
  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill('Melodya');
  await page.getByTestId('project-pick-folder').click();
  await expect(page.getByTestId('dialog-new-project').getByText(/repo$/)).toBeVisible();
  await page.getByTestId('dialog-submit').click();
  await expect(page.getByText('Melodya', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Melodya/ }).click();
  await page.getByRole('button', { name: /^(Contexto|Context)$/ }).click();
  await page.getByRole('button', { name: /^(Nuevo documento|New document)$/ }).click();
  await page.getByTestId('doc-title').fill('Guía de estilo');
  await page.getByTestId('doc-content').fill('Frases cortas.');
  await page.getByTestId('dialog-submit').click();
  await expect(page.getByText('Guía de estilo')).toBeVisible();

  await goTo(page, 'memory');
  await page.getByRole('tab', { name: /^(Memoria|Memory)$/ }).click();
  await page.getByTestId('memory-new').fill('Usar pnpm');
  await page.getByTestId('memory-add').click();
  await expect(page.getByText('Usar pnpm')).toBeVisible();

  await app!.close();
  page = await launch();

  await goTo(page, 'agents');
  await expect(page.getByText('Atlas', { exact: true })).toBeVisible();
  await goTo(page, 'projects');
  // From the global search, straight into the project.
  await goTo(page, 'agents');
  await page.getByTestId('nav-search').click();
  await page.getByTestId('search-cat-projects').click();
  await page.getByTestId('search-modal').getByText('Melodya', { exact: true }).click();
  await page.getByRole('button', { name: /^(Contexto|Context)$/ }).click();
  await expect(page.getByTestId('project-detail').getByText(/cas-e2e-workspace-.*repo$/)).toBeVisible();
  await expect(page.getByText('Guía de estilo')).toBeVisible();
  await page.keyboard.press('Control+2');
  await expect(page.getByTestId('mode-code')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('project-detail')).toContainText('Guía de estilo');
  await page.keyboard.press('Control+1');
  await expect(page.getByTestId('mode-chat')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('project-detail')).toContainText('Guía de estilo');
  await goTo(page, 'memory');
  await page.getByRole('tab', { name: /^(Memoria|Memory)$/ }).click();
  await expect(page.getByText('Usar pnpm')).toBeVisible();
});

test('the global search reopens projects and the new-agent dialog repeatedly (H1)', async () => {
  await app!.close();
  const page = await launch();
  await goTo(page, 'projects');
  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill('Beta');
  await page.getByTestId('dialog-submit').click();
  await expect(page.getByText('Beta', { exact: true })).toBeVisible();

  const openFromSearch = async (name: string): Promise<void> => {
    await page.getByTestId('nav-search').click();
    await page.getByTestId('search-cat-projects').click();
    await page.getByTestId('search-modal').getByText(name, { exact: true }).click();
    await expect(page.getByTestId('project-detail')).toContainText(name);
  };
  // Already inside Projects: Melodya, then Beta, then Melodya twice in a row.
  await openFromSearch('Melodya');
  await openFromSearch('Beta');
  await openFromSearch('Melodya');
  await openFromSearch('Melodya');

  // New agent from the search: open, close, open again, also from another screen.
  const newAgentFromSearch = async (): Promise<void> => {
    await page.getByTestId('nav-search').click();
    await page.getByTestId('search-modal').getByRole('option', { name: /Nuevo agente|New agent/ }).click();
    await expect(page.getByTestId('agent-name')).toBeVisible();
  };
  await newAgentFromSearch();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('agent-name')).toHaveCount(0);
  await newAgentFromSearch();
  await page.keyboard.press('Escape');
  await goTo(page, 'memory');
  await newAgentFromSearch();
});
