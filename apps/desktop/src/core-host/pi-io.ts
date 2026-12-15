import { access, mkdir, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import * as nodePath from 'node:path';
import { Buffer } from 'node:buffer';
import {
  atomicWrite,
  PathDeniedError,
  sha256Hex,
  PathGuard,
  childEnvironment,
  type ProcessSupervisor,
} from '@cas/tools';
import type { CasScopedFsPort, CasSupervisedSpawnPort, CasTerminalExecPort } from '@cas/pi-engine';
import type { ToolScopePort } from '@cas/core';
import { DomainError } from '@cas/protocol';

/** Pin delegated I/O to its original scope and deny mutations at the I/O boundary. */
export function delegatedFs(fs: CasScopedFsPort, assertCurrent: () => void): CasScopedFsPort {
  const checked = <Args extends unknown[], Result>(operation: (...args: Args) => Promise<Result>) =>
    async (...args: Args) => {
      assertCurrent();
      return operation(...args);
    };
  const denied = () => Promise.reject(new DomainError('PERMISSION_DENIED', 'Delegated I/O is read-only'));
  return {
    readFile: checked(fs.readFile),
    access: checked(fs.access),
    stat: checked(fs.stat),
    exists: checked(fs.exists),
    readdir: checked(fs.readdir),
    glob: checked(fs.glob),
    writeFile: denied,
    mkdir: denied,
  };
}

/**
 * The CAS I/O the Pi native tools run on (ADR-111 §5/§8, execution-safety
 * layer). Pi's built-in tools do their own filesystem and process I/O with
 * default operations: arbitrary paths, and `bash`/`powershell`/`find`/`grep`
 * spawning children (`fd`, `rg`) that Pi downloads when missing. None of that
 * is supervised or folder-scoped, so CAS replaces the underlying I/O with ports
 * over its own `PathGuard` (canonicalise + validate against granted folders) and
 * `ProcessSupervisor` (supervised launch, limits, tree kill).
 *
 * The decision layer (may this run?) is the permissions gate; this module is the
 * execution layer (the I/O itself stays inside granted folders and under
 * supervision). Every port here is built per conversation, from that thread's
 * scope.
 */

/** Default wall-clock cap for one supervised command (Pi's own tools have none). */
export const DEFAULT_EXEC_TIMEOUT_MS = 120_000;

export const TERMINAL_INSTRUCTIONS = process.platform === 'win32'
  ? 'Operating system: Windows. Terminal interpreter: Windows PowerShell (powershell.exe, PowerShell 5.1 syntax). Use the powershell tool. The bash alias also runs PowerShell; use PowerShell syntax for every command.'
  : 'Terminal interpreter: /bin/sh. Use the bash tool with POSIX sh syntax.';

/**
 * The shell invocation for a command, mirroring the CAS terminal tool. On
 * Windows every command runs through PowerShell (CAS classifies commands as
 * PowerShell); elsewhere through `/bin/sh`. The `bash` Pi tool therefore runs
 * with PowerShell semantics on Windows — a documented limitation, consistent
 * with CAS's PowerShell-centric classifier.
 */
export function shellInvocation(command: string): { file: string; args: string[]; verbatim: boolean } {
  if (process.platform !== 'win32') {
    return { file: '/bin/sh', args: ['-c', command], verbatim: false };
  }
  const script = `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`;
  return {
    file: 'powershell.exe',
    args: [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    verbatim: false,
  };
}

function cleanEnv(extra: NodeJS.ProcessEnv | undefined): Record<string, string> {
  const env: Record<string, string> = { ...childEnvironment(), NoDefaultCurrentDirectoryInExePath: '1' };
  if (extra !== undefined) {
    for (const [name, value] of Object.entries(extra)) {
      if (value !== undefined) env[name] = value;
    }
  }
  return env;
}

/**
 * `bash`/`powershell`: run one command under ProcessSupervisor, streaming its
 * output to the caller (`onData`) and returning the exit code. The working
 * directory is the session cwd the runtime set to a granted folder; the gate
 * already classified the command against it.
 */
export function createTerminalExecPort(
  supervisor: ProcessSupervisor,
  options: { readonly environment?: () => Record<string, string> } = {},
): CasTerminalExecPort {
  return {
    exec: async (command, cwd, execOptions) => {
      const invocation = shellInvocation(command);
      const env =
        options.environment !== undefined
          ? {
              ...options.environment(),
              NoDefaultCurrentDirectoryInExePath: '1',
              ...stringifyEnv(execOptions.env),
            }
          : cleanEnv(execOptions.env);
      const result = await supervisor.run({
        file: invocation.file,
        args: invocation.args,
        cwd,
        env,
        timeoutMs: Math.min(
          DEFAULT_EXEC_TIMEOUT_MS,
          Math.max(1, execOptions.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS),
        ),
        signal: execOptions.signal ?? new AbortController().signal,
        bucket: cwd,
        verbatimArguments: invocation.verbatim,
        ...(execOptions.onData === undefined ? {} : { onData: execOptions.onData }),
      });
      return { exitCode: result.exitCode };
    },
  };
}

function stringifyEnv(env: NodeJS.ProcessEnv | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (env === undefined) return out;
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined) out[name] = value;
  }
  return out;
}

/**
 * The supervised direct-argv launch for the supervised `grep` (ripgrep). Unlike
 * the terminal port this runs a resolved binary with an argv, never a shell.
 */
export function createSupervisedSpawnPort(supervisor: ProcessSupervisor): CasSupervisedSpawnPort {
  return {
    spawn: (file, args, options) =>
      supervisor.run({
        file,
        args: [...args],
        cwd: options.cwd,
        env: options.env === undefined ? cleanEnv(undefined) : { ...cleanEnv(undefined), ...options.env },
        timeoutMs: options.timeoutMs,
        signal: options.signal,
        bucket: options.cwd,
      }),
  };
}

/**
 * A glob pattern as a RegExp over a relative path: `**` spans directories, `*`
 * and `?` stay within one segment. Case-insensitive, matching CAS's own glob.
 */
export function globToPathRegExp(pattern: string): RegExp {
  let source = '';
  const chars = [...pattern];
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i] ?? '';
    if (char === '*') {
      if (chars[i + 1] === '*') {
        i += 1;
        if (chars[i + 1] === '/') {
          i += 1;
          source += '(?:[^/]+/)*';
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`, 'i');
}

/** Directories a recursive search never descends into (build artefacts, VCS). */
const SKIPPED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.venv',
  'dist',
  'out',
  'target',
]);

/**
 * CAS's own glob for the `find` tool: a bounded recursive walk of `cwd` matching
 * `pattern`, so `find` never spawns or downloads `fd`. Returns paths relative to
 * `cwd` with forward slashes, capped at `limit`.
 */
export async function casGlob(
  pattern: string,
  cwd: string,
  options: { readonly ignore: readonly string[]; readonly limit: number },
): Promise<string[]> {
  const match = globToPathRegExp(pattern);
  const ignore = options.ignore.map(globToPathRegExp);
  const limit = Math.max(1, Math.floor(options.limit));
  const results: string[] = [];
  const ignored = (relative: string): boolean => ignore.some((regex) => regex.test(relative));

  async function walk(directory: string, relative: string): Promise<void> {
    if (results.length >= limit) return;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= limit) return;
      const childRelative = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (SKIPPED_DIRECTORIES.has(entry.name.toLowerCase()) || ignored(childRelative)) continue;
        await walk(nodePath.join(directory, entry.name), childRelative);
      } else if (entry.isFile()) {
        if (ignored(childRelative)) continue;
        if (match.test(childRelative)) results.push(childRelative);
      }
    }
  }

  await walk(cwd, '');
  return results;
}

/**
 * The folder-scoped filesystem for the native tools. Every path is canonicalised
 * and validated against the conversation's granted folders through `PathGuard`
 * (throwing outside them), then the real I/O runs on the canonical path. The
 * guard is rebuilt only when the scope changes, so a run with a stable scope
 * pays for it once.
 */
export function createScopedFsPort(
  scopes: ToolScopePort,
  threadId: string,
  protectedRoots: readonly string[],
): CasScopedFsPort {
  let cached: { signature: string; guard: PathGuard } | null = null;
  const guardFor = async (): Promise<PathGuard> => {
    const folders = scopes.resolve(threadId).folders;
    const signature = `${JSON.stringify(folders)}\u0000${protectedRoots.join('\u0000')}`;
    if (cached !== null && cached.signature === signature) return cached.guard;
    const guard = await PathGuard.create(folders, { protectedRoots });
    cached = { signature, guard };
    return guard;
  };
  const canonical = async (
    absolutePath: string,
    options?: {
      readonly expect?: 'file' | 'dir';
      readonly mustExist?: boolean;
      readonly allowMissingParents?: boolean;
    },
  ): Promise<string> => {
    const guard = await guardFor();
    const resolved = await guard.resolve(absolutePath, options);
    return resolved.absolute;
  };

  return {
    readFile: async (path) => {
      const guard = await guardFor();
      const file = await guard.openChecked(await guard.resolve(path, { expect: 'file' }), 'r');
      try {
        return await file.readFile();
      } finally {
        await file.close();
      }
    },
    writeFile: async (path, content, permit) => {
      const guard = await guardFor();
      const resolved = await guard.resolve(path, { mustExist: false, expect: 'file' });
      if (resolved.folder.access !== 'write' || (permit && permit.path !== resolved.absolute))
        throw new PathDeniedError('changed', 'Write access changed');
      let before = permit?.before ?? null;
      if (!permit && resolved.exists) {
        const file = await guard.openChecked(resolved, 'r');
        try {
          before = sha256Hex(await file.readFile());
        } finally {
          await file.close();
        }
      }
      const hash = await atomicWrite({
        guard,
        resolved,
        data: Buffer.from(content),
        expectedExistingSha256: before,
        signal: permit?.signal ?? new AbortController().signal,
        ...(permit ? { assertCurrent: permit.assertCurrent } : {}),
      });
      permit?.committed(hash);
    },
    access: async (absolutePath) => {
      await access(await canonical(absolutePath, { mustExist: false }));
    },
    mkdir: async (absolutePath) => {
      // Pi's `write` creates the target directory (and its missing parents)
      // before writing; the guard allows the missing chain inside the granted
      // folder, exactly like CAS's own write tool with createDirectories.
      await mkdir(await canonical(absolutePath, { mustExist: false, allowMissingParents: true }), {
        recursive: true,
      });
    },
    exists: async (absolutePath) => {
      try {
        await access(await canonical(absolutePath, { mustExist: false }));
        return true;
      } catch {
        return false;
      }
    },
    stat: async (absolutePath) => {
      const stats = await stat(await canonical(absolutePath, { mustExist: true }));
      return { isDirectory: () => stats.isDirectory() };
    },
    readdir: async (absolutePath) =>
      readdir(await canonical(absolutePath, { expect: 'dir', mustExist: true })),
    glob: (pattern, cwd, globOptions) => casGlob(pattern, cwd, globOptions),
  };
}

/**
 * Resolves a vetted ripgrep binary for the supervised `grep`. CAS never
 * downloads it (AGENTS.md): the binary must already be on the machine. Returns
 * `null` when it cannot be found, which the grep tool surfaces as an honest
 * failure rather than falling back to an unsupervised download.
 *
 * Resolution order: an explicit override (`CAS_RIPGREP_PATH`), then the first
 * `rg`/`rg.exe` found on PATH. The result is an absolute path when found on
 * PATH so the supervised spawn does not depend on shell resolution.
 */
export function createRipgrepResolver(
  options: { readonly env?: NodeJS.ProcessEnv } = {},
): () => string | null {
  const env = options.env ?? process.env;
  const names = process.platform === 'win32' ? ['rg.exe', 'rg'] : ['rg'];
  return () => {
    const override = env['CAS_RIPGREP_PATH'];
    if (override !== undefined && override !== '') return override;
    const pathVar = env['PATH'] ?? '';
    const separator = process.platform === 'win32' ? ';' : ':';
    for (const dir of pathVar.split(separator)) {
      if (dir === '') continue;
      for (const name of names) {
        const candidate = nodePath.join(dir, name);
        if (existsSync(candidate)) return candidate;
      }
    }
    return null;
  };
}
