import { describe, expect, it, vi } from 'vitest';
import {
  buildBashOperations,
  buildEditOperations,
  buildFindOperations,
  buildLsOperations,
  buildNativeToolOperations,
  buildReadOperations,
  buildWriteOperations,
  type CasScopedFsPort,
  type CasTerminalExecPort,
  type CasToolIoPorts,
} from './operations-bridge';

function fakeFs(overrides: Partial<CasScopedFsPort> = {}): CasScopedFsPort {
  return {
    readFile: vi.fn(async () => Buffer.from('data')),
    writeFile: vi.fn(async () => undefined),
    access: vi.fn(async () => undefined),
    mkdir: vi.fn(async () => undefined),
    exists: vi.fn(async () => true),
    stat: vi.fn(async () => ({ isDirectory: () => false })),
    readdir: vi.fn(async () => ['a', 'b']),
    glob: vi.fn(async () => ['x/y.ts']),
    ...overrides,
  };
}

function fakeTerminal(result: { exitCode: number | null } = { exitCode: 0 }): CasTerminalExecPort & {
  readonly calls: Array<{ command: string; cwd: string; options: Record<string, unknown> }>;
} {
  const calls: Array<{ command: string; cwd: string; options: Record<string, unknown> }> = [];
  return {
    calls,
    async exec(command, cwd, options) {
      calls.push({ command, cwd, options: options as Record<string, unknown> });
      return result;
    },
  };
}

describe('buildBashOperations', () => {
  it('delegates to the supervised terminal port and returns the exit code', async () => {
    const terminal = fakeTerminal({ exitCode: 3 });
    const ops = buildBashOperations(terminal);
    const result = await ops.exec('echo hi', '/work', { onData: () => undefined });
    expect(result).toEqual({ exitCode: 3 });
    expect(terminal.calls[0]?.command).toBe('echo hi');
    expect(terminal.calls[0]?.cwd).toBe('/work');
  });

  it('maps the Pi option names onto the port (timeout → timeoutMs) and passes the rest through', async () => {
    const terminal = fakeTerminal();
    const ops = buildBashOperations(terminal);
    const onData = vi.fn();
    const controller = new AbortController();
    const env = { FOO: 'bar' };
    await ops.exec('cmd', '/work', { onData, signal: controller.signal, timeout: 5000, env });
    const options = terminal.calls[0]?.options;
    expect(options?.['onData']).toBe(onData);
    expect(options?.['signal']).toBe(controller.signal);
    expect(options?.['timeoutMs']).toBe(5000);
    expect(options?.['env']).toBe(env);
  });

  it('omits absent options rather than sending undefined keys', async () => {
    const terminal = fakeTerminal();
    const ops = buildBashOperations(terminal);
    await ops.exec('cmd', '/work', { onData: () => undefined });
    const options = terminal.calls[0]?.options ?? {};
    // Only the required onData reaches the port; no undefined signal/timeout/env keys.
    expect(Object.keys(options)).toEqual(['onData']);
    expect(options['timeoutMs']).toBeUndefined();
  });
});

describe('buildReadOperations', () => {
  it('delegates readFile and access to the scoped fs port', async () => {
    const fs = fakeFs();
    const ops = buildReadOperations(fs);
    await ops.readFile('/work/a.txt');
    await ops.access('/work/a.txt');
    expect(fs.readFile).toHaveBeenCalledWith('/work/a.txt');
    expect(fs.access).toHaveBeenCalledWith('/work/a.txt');
  });
});

describe('buildEditOperations', () => {
  it('delegates read, write and access', async () => {
    const fs = fakeFs();
    const ops = buildEditOperations(fs);
    await ops.readFile('/work/a.txt');
    await ops.writeFile('/work/a.txt', 'new');
    await ops.access('/work/a.txt');
    expect(fs.writeFile).toHaveBeenCalledWith('/work/a.txt', 'new');
  });
});

describe('buildWriteOperations', () => {
  it('delegates writeFile and mkdir', async () => {
    const fs = fakeFs();
    const ops = buildWriteOperations(fs);
    await ops.writeFile('/work/a.txt', 'new');
    await ops.mkdir('/work/sub');
    expect(fs.writeFile).toHaveBeenCalledWith('/work/a.txt', 'new');
    expect(fs.mkdir).toHaveBeenCalledWith('/work/sub');
  });
});

describe('buildLsOperations', () => {
  it('delegates exists, stat and readdir', async () => {
    const fs = fakeFs();
    const ops = buildLsOperations(fs);
    await ops.exists('/work');
    await ops.stat('/work');
    await ops.readdir('/work');
    expect(fs.exists).toHaveBeenCalledWith('/work');
    expect(fs.stat).toHaveBeenCalledWith('/work');
    expect(fs.readdir).toHaveBeenCalledWith('/work');
  });
});

describe('buildFindOperations', () => {
  it('uses the CAS glob instead of spawning fd', async () => {
    const fs = fakeFs();
    const ops = buildFindOperations(fs);
    const result = await ops.glob('*.ts', '/work', { ignore: ['node_modules'], limit: 100 });
    expect(result).toEqual(['x/y.ts']);
    expect(fs.glob).toHaveBeenCalledWith('*.ts', '/work', { ignore: ['node_modules'], limit: 100 });
  });
});

describe('buildNativeToolOperations', () => {
  it('wires every safe tool onto the ports and leaves grep out', () => {
    const ports: CasToolIoPorts = { terminal: fakeTerminal(), fs: fakeFs() };
    const options = buildNativeToolOperations(ports);
    expect(Object.keys(options).sort()).toEqual(['bash', 'edit', 'find', 'ls', 'powershell', 'read', 'write']);
    expect(options.grep).toBeUndefined();
    expect(options.bash?.operations).toBeDefined();
    expect(options.powershell?.operations).toBeDefined();
    expect(options.find?.operations?.glob).toBeTypeOf('function');
  });

  it('shares one bash operations object between bash and powershell', () => {
    const ports: CasToolIoPorts = { terminal: fakeTerminal(), fs: fakeFs() };
    const options = buildNativeToolOperations(ports);
    expect(options.bash?.operations).toBe(options.powershell?.operations);
  });
});
