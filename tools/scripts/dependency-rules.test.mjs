/**
 * Negative test for the dependency rules (HANDOFF §4.5: "prueba negativa de
 * dependencias prohibidas"). Creates temporary violating files inside the
 * feature packages, runs dependency-cruiser with the repo config against them
 * and asserts the expected rules fire. Every run cleans the temporary files up
 * (afterAll); a leaked file makes the next lint/typecheck/deps:check fail
 * loudly, which is the intended failure mode.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DEPCRUISE_BIN = 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs';
const CONFIG = '.dependency-cruiser.cjs';
const UI_TMP = 'packages/ui/src/__dep-negative-tmp.ts';
const PERSISTENCE_TMP = 'packages/persistence/src/__dep-negative-tmp.ts';

async function runDepcruise(target) {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [DEPCRUISE_BIN, '--config', CONFIG, target],
      {
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    return { code: 0, output: `${stdout}\n${stderr}` };
  } catch (err) {
    const code = typeof err.code === 'number' ? err.code : 1;
    return { code, output: `${err.stdout ?? ''}\n${err.stderr ?? ''}` };
  }
}

describe('dependency rules negative test', () => {
  afterAll(() => {
    rmSync(UI_TMP, { force: true });
    rmSync(PERSISTENCE_TMP, { force: true });
  });

  it('flags Node core imports in @cas/ui (ui-no-node)', async () => {
    writeFileSync(
      UI_TMP,
      "import { readFileSync } from 'node:fs';\nexport const probe = readFileSync;\n",
      'utf8',
    );
    const { code, output } = await runDepcruise(UI_TMP);
    expect(code).not.toBe(0);
    expect(output).toContain('ui-no-node');
  }, 60000);

  it('flags cross-package and deep imports from @cas/persistence', async () => {
    writeFileSync(
      PERSISTENCE_TMP,
      "import '../../ui/src/tokens';\nimport '@cas/protocol/errors';\nexport {};\n",
      'utf8',
    );
    const { code, output } = await runDepcruise(PERSISTENCE_TMP);
    expect(code).not.toBe(0);
    expect(output).toContain('persistence-depends-only-on-protocol');
    expect(output).toContain('no-deep-imports');
  }, 60000);
});
