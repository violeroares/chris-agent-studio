import { describe, expect, it } from 'vitest';
import { classifyCommand } from './command-classifier';
import type { Shell } from './shell-parse';

const isConfinedCommand = (command: string, shell?: Shell): boolean => classifyCommand(command, shell).confined;

describe('confined commands', () => {
  it('keeps read-only commands about the working folder', () => {
    for (const command of ['dir', 'ls src', 'type src\\a.ts', 'git status', 'git log --oneline -5', 'cat ./readme.md']) {
      expect(isConfinedCommand(command), command).toBe(true);
    }
  });

  it('refuses what reaches outside the folder or names a sensitive file', () => {
    for (const command of [
      'type C:\\Users\\x\\notes.txt', 'cat /etc/passwd', 'dir ..', 'type ..\\a.txt', 'ls ~', 'type \\\\server\\share\\a',
      'git diff --no-index c:/a c:/b', 'cat .env', 'git show HEAD:.env', 'type id_rsa',
    ]) {
      expect(isConfinedCommand(command), command).toBe(false);
    }
  });

  it('never calls a command that writes, chains or expands confined', () => {
    for (const command of ['npm test', 'dir & del x', 'echo %USERPROFILE%', 'type $env:HOME']) {
      expect(isConfinedCommand(command), command).toBe(false);
    }
  });
});
