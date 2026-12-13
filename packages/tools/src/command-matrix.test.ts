import { describe, expect, it } from 'vitest';
import { classifyCommand, removesCriticalPath } from './command-classifier';

const root = 'C:\\Users\\dev\\repos\\app';

describe('critical removals', () => {
  it('catches the removal of a drive, a profile, the system or the working folder', () => {
    for (const command of [
      'rm -rf /',
      'rm -rf ~',
      'rm -rf /*',
      'Remove-Item -Recurse -Force C:\\',
      'Remove-Item $HOME -Recurse',
      'rmdir /s /q C:\\Users\\dev',
      'cmd /c "rmdir /s /q C:\\Windows"',
      'del /q *.*',
      'rm -rf .',
      'rm -rf *',
      'rm -rf ..',
      `rd /s /q "${root}"`,
      'pnpm build && rm -rf %USERPROFILE%',
      'format C:',
    ]) {
      expect(removesCriticalPath(command, root, root), command).toBe(true);
    }
  });

  it('leaves ordinary cleaning alone', () => {
    for (const command of [
      'rm -rf node_modules dist',
      'del tmp-a.mjs tmp-b.mjs',
      'cmd /c "del tmp-*.mjs && rmdir /s /q test-results playwright-report"',
      'Remove-Item -Recurse -Force .\\out',
      'rm -rf ../other-build',
      'git rm --cached x',
      'echo "rm -rf /"',
      'npm run format',
      'rm *.log',
    ]) {
      expect(removesCriticalPath(command, root, `${root}\\packages`), command).toBe(false);
    }
  });
});

describe('read-only queries', () => {
  it('recognises queries about the working folder, command by command', () => {
    expect(classifyCommand('git status; git diff --stat', 'powershell')).toMatchObject({
      readOnly: true,
      confined: true,
      parts: ['git status', 'git diff --stat'],
    });
  });

  it('does not call confined what reaches outside or names a secret', () => {
    expect(classifyCommand('Get-Content ..\\other\\a.txt', 'powershell').confined).toBe(false);
    expect(classifyCommand('Get-Content .env', 'powershell')).toMatchObject({ confined: false, sensitiveFile: true });
  });

  it('knows nothing about a line it cannot follow', () => {
    expect(classifyCommand('$x = 1; node -e $x', 'powershell')).toMatchObject({ readOnly: false, parts: null });
    expect(classifyCommand('pnpm test', 'powershell').readOnly).toBe(false);
  });
});
