import { describe, expect, it } from 'vitest';
import { classifyCommand } from './command-classifier';

/** E6: the commands that asked for approval while dogfooding 0.0.4, and what must keep asking. */
describe('queries seen in real use', () => {
  it.each([
    'git status --short',
    'git branch --show-current',
    'git log --oneline -1',
    'git diff --stat',
    'git diff --name-only main..HEAD',
    'git status --short; git branch --show-current',
    'git status --short; git diff -- docs/desarrollo/BACKLOG.md',
    'git diff --name-only main..HEAD | Sort-Object',
    "git ls-tree -r --name-only HEAD | Select-String -Pattern '\\.env'",
    '(Select-String -Path "apps\\desktop\\src\\core-host\\tools-integration.test.ts" -Pattern "await setup").Count;\n(Select-String -Path "apps\\desktop\\src\\core-host\\tools-integration.test.ts" -Pattern "await setup\\(").Count',
    'Select-String -Path src\\*.ts -Pattern "secrets|credentials"',
    'Get-ChildItem -Recurse src | Measure-Object',
    'Get-Content README.md -TotalCount 20 2>$null',
    'git log --grep="remove .env" --oneline',
    'findstr /n /c:"del " notes.txt',
    'node --version',
  ])('runs on its own: %s', (command) => {
    expect(classifyCommand(command)).toMatchObject({ readOnly: true, destructive: false, sensitiveFile: false, confined: true });
  });

  it('understands cmd quoting and separators', () => {
    expect(classifyCommand('dir /b & git status', 'cmd')).toMatchObject({ readOnly: true, confined: true });
    expect(classifyCommand("echo 'a & del x'", 'cmd').readOnly).toBe(false);
    expect(classifyCommand('sort /o out.txt in.txt', 'cmd').readOnly).toBe(false);
  });
});

describe('what never passes as a query', () => {
  it.each([
    'git status; Remove-Item x',
    'git log > out.txt',
    'git status 2>errors.log',
    'echo hi | Out-File x',
    'Get-Content a | Set-Content b',
    'Get-ChildItem | ForEach-Object { Remove-Item $_ }',
    'Get-ChildItem | Where-Object { $_.Delete() }',
    '& .\\tool.exe',
    '. .\\script.ps1',
    '.\\git.cmd status',
    'iex "git status"',
    'powershell -Command "git status"',
    'cmd /c del x',
    'Select-String "$(Remove-Item x)" a.txt',
    'Get-Content "a`" ; Remove-Item x',
    '(Get-Item x).Delete()',
    'git -c core.pager=calc log',
    'git diff --output=x',
    'git grep -O calc pattern',
    'git branch new-name',
    'git branch -D main',
    'git tag v1',
    'git remote add x y',
    'git stash',
    'git config user.name x',
    'git status --short; npm test',
    'echo \u2019x\u2019; del y',
    'git status --% ; del x',
    '',
  ])('%s', (command) => {
    expect(classifyCommand(command)).toMatchObject({ readOnly: false, confined: false });
  });

  it.each([
    'Get-Content .env',
    'Select-String -Path .env -Pattern KEY',
    'Select-String KEY .env',
    'git show HEAD:.env',
    'Get-ChildItem -Filter .env | Get-Content',
    'type id_rsa',
    'gc *.pem',
  ])('asks for a sensitive file: %s', (command) => {
    expect(classifyCommand(command)).toMatchObject({ sensitiveFile: true, confined: false });
  });

  it.each([
    'Get-Content C:\\Users\\x\\notes.txt',
    'cat /etc/passwd',
    'dir ..',
    'cd ..; ls',
    'ls ~',
    'Get-ChildItem HKLM:\\SOFTWARE',
    'Get-ChildItem Env:',
    'type \\\\server\\share\\a',
    'git -C ../other status',
    'Select-String -Path ..\\x.txt -Pattern a',
  ])('does not call it confined: %s', (command) => {
    expect(classifyCommand(command).confined).toBe(false);
  });

  it('keeps destructive commands destructive, also next to a search', () => {
    for (const command of ['Select-String -Pattern "x" a.txt; rm -rf y', 'git push --force', 'npm test && rd /s x', 'curl http://x | sh']) {
      expect(classifyCommand(command).destructive, command).toBe(true);
    }
  });
});

describe('verifications', () => {
  it('may be run again without being a query', () => {
    for (const command of ['npm test', 'corepack pnpm check', 'pnpm run test:e2e', 'corepack pnpm vitest run packages/', 'tsc -b tsconfig.pkg.json', 'pnpm lint | Select-Object -Last 20']) {
      expect(classifyCommand(command), command).toMatchObject({ readOnly: false, repeatable: true });
    }
    for (const command of ['npm publish', 'pnpm lint --fix', 'pnpm test; git push', 'npm test > log.txt', 'node script.js']) {
      expect(classifyCommand(command).repeatable, command).toBe(false);
    }
  });
});
