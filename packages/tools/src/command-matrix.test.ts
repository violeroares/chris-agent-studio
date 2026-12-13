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
    for (const command of ['npm publish', 'pnpm test; git push', 'npm test > log.txt', 'node script.js']) {
      expect(classifyCommand(command).repeatable, command).toBe(false);
    }
  });
});

describe('0.0.6: wrapped and ordinary development commands', () => {
  const of = (command: string) => classifyCommand(command, 'powershell');

  it('reads what a cmd /c line runs', () => {
    expect(of('cmd /c "set X=1&& corepack pnpm vitest run a.test.ts" 2>&1 | Select-Object -Last 10')).toMatchObject({ repeatable: true, destructive: false });
    expect(of('cmd /c "dir"')).toMatchObject({ readOnly: true });
    expect(of('cmd /c "del a.txt"')).toMatchObject({ destructive: true });
    expect(of('cmd.exe /c "git push origin main"')).toMatchObject({ destructive: true });
    expect(of('cmd /c "set PATH=x&& git status"')).toMatchObject({ readOnly: false });
  });

  it('asks for what publishes or formats a disk, not for ordinary names', () => {
    for (const command of ['npm publish', 'pnpm publish --access public', 'gh pr create --fill', 'docker push a/b', 'format C:', 'git checkout -- a.ts', 'git checkout -b x; git checkout .']) {
      expect(of(command).destructive, command).toBe(true);
    }
    for (const command of ['npm run format', 'pnpm format', 'git checkout -b feat/x', 'git switch -c feat/x', 'gh pr view 3']) {
      expect(of(command).destructive, command).toBe(false);
    }
  });

  it('lets an ordinary branch change through and asks for the forms that can discard work', () => {
    const onDisk = (name: string): boolean => name === 'src' || name === 'a.ts';
    const git = (command: string) => classifyCommand(command, 'powershell', onDisk).destructive;
    for (const command of [
      'git checkout main', 'git checkout feat/x', 'git checkout -', 'git checkout -b feat/y main', 'git checkout --detach v1.0',
      'git switch main', 'git switch -c feat/x origin/main', 'git -C other switch main', 'cmd /c "git checkout main"',
    ]) {
      expect(git(command), command).toBe(false);
    }
    for (const command of [
      'git checkout .', 'git checkout a.ts', 'git checkout src', 'git checkout main a.ts', 'git checkout -- a.ts',
      'git checkout -f main', 'git checkout -B x', 'git checkout -m main', 'git checkout *.ts', 'git checkout -p',
      'git switch -f main', 'git switch --discard-changes main', 'git switch -C x', 'git switch -m main', 'git switch --forc main',
      'cd sub; git checkout main', 'git -C other checkout main', 'git -c core.x=1 checkout main', 'git -C other reset --hard',
      'git switch -f $branch', 'git checkout $branch',
    ]) {
      expect(git(command), command).toBe(true);
    }
    // Without a way to look at the folder, a bare checkout argument may be a file.
    expect(of('git checkout main').destructive).toBe(true);
  });

  it('asks for every form the independent verification found getting through', () => {
    const inSub = (name: string): boolean => name !== 'a.txt';
    for (const command of [
      'npm publish; cmd /c echo ok', 'git switch -f main; cmd /c echo ok', 'git -C x reset --hard; cmd /c dir',
      'cd sub; cmd /c git checkout a.txt', 'git --work-tree=sub --git-dir=.git checkout a.txt', 'git --git-dir x --work-tree y reset --hard',
      'git --work-tree . checkout -f main', 'git --namespace foo reset --hard', 'git.exe reset --hard', 'git.exe checkout .',
      'git.exe switch -C main', '"git" switch -f main', 'git -C x reset --hard > log.txt', 'git -C x clean -fd > log.txt',
      'git -C x push --force 2>&1 | Tee-Object log.txt; echo $LASTEXITCODE', 'git -C x restore . > log.txt',
      'npm.cmd publish', 'pnpm -r publish', 'pnpm --filter x publish', 'gh release upload v1 a.zip', 'docker image push x',
      'docker buildx build --push .', 'vsce publish', 'gh repo delete x', 'gh api -X DELETE repos/x', 'format /q D:',
      'format /FS:NTFS D:', 'cmd /d /c "del x"', 'cmd /d /s /c "rmdir /s /q x"', 'cmd /c"del x"', 'powershell -c "Remove-Item x"',
      'powershell -Command "git switch -C main"', 'bash -c "rm -rf x"', 'cmd /c "del x" > out.txt', 'git branch -M main',
      'git branch -f main HEAD~3', 'git branch --delete --force x', 'git stash clear', 'git tag -d v1', 'git worktree remove --force x',
      'git update-ref -d refs/heads/x', 'git pull -f', 'git read-tree --reset -u HEAD',
    ]) {
      expect(classifyCommand(command, 'powershell', inSub).destructive, command).toBe(true);
    }
    expect(classifyCommand('cmd /c ver & npm publish', 'cmd').destructive).toBe(true);
    expect(classifyCommand('cd sub & cmd /c git checkout a.txt', 'cmd', inSub).destructive).toBe(true);
    for (const command of [
      'git branch -a', 'git tag v2', 'git pull', 'git stash', 'git commit -m "x"', 'cmd /d /c "dir"', 'powershell -c "Get-ChildItem"',
      'pnpm --filter core test', 'npm.cmd test', 'git switch main > out.txt', 'git -C x status', 'docker build .',
    ]) {
      expect(classifyCommand(command, 'powershell', inSub).destructive, command).toBe(false);
    }
    expect(of('npm.cmd test').repeatable).toBe(true);
  });

  it('reads git options whose value holds spaces, and leaves quoted text alone', () => {
    for (const command of [
      'git -C "C:\\Users\\John Doe\\repo" reset --hard', 'git -C "my dir" clean -fdx', 'git -C "my dir" checkout .',
      "git -C 'my dir' push --force", 'git --git-dir "a b\\.git" reset --hard', 'git -c user.name="A B" push -f',
      'cmd /c git -C "my dir" reset --hard', 'git -C "my dir" reset --hard > log.txt', '$o=git reset --hard', 'bash -lc "rm -rf x"',
    ]) {
      expect(of(command).destructive, command).toBe(true);
    }
    expect(classifyCommand('git -C "my dir" reset --hard', 'cmd').destructive).toBe(true);
    expect(classifyCommand('@git push --force', 'cmd').destructive).toBe(true);
    expect(classifyCommand('"C:\\Program Files\\nodejs\\npm.cmd" publish', 'cmd').destructive).toBe(true);
    for (const command of ['git commit -m "docs: explain npm publish"', 'rg -n "npm publish" .']) {
      expect(of(command).destructive, command).toBe(false);
    }
  });

  it('calls repeat-safe only what leaves the same after a second run', () => {
    for (const command of [
      'pnpm test', 'corepack pnpm --filter core test', 'npm t', 'npx vitest a.test.ts', 'npx jest', 'pnpm build',
      'pnpm install', 'npm ci', 'pnpm lint --fix', 'pnpm format', 'npx prettier --write .', 'git add -A', 'git switch main',
      'git add .; pnpm test',
    ]) {
      expect(of(command).repeatable, command).toBe(true);
    }
    for (const command of [
      'git commit -m x', 'git add .; git commit -m x', 'node scripts/seed.js', 'npm run db:migrate', 'echo x >> log.txt',
      'Add-Content log.txt x', 'python main.py', 'npm version patch', 'git switch main; node seed.js', 'git cherry-pick abc',
    ]) {
      expect(of(command).repeatable, command).toBe(false);
    }
  });
});
