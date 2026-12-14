import type { WritePermit } from './permissions-gate';
import type {
  BashOperations,
  EditOperations,
  FindOperations,
  LsOperations,
  ReadOperations,
  ToolsOptions,
  WriteOperations,
} from '@earendil-works/pi-coding-agent' with { 'resolution-mode': 'import' };

/**
 * Safe I/O bridge for the Pi native tools (ADR-111 §5/§8).
 *
 * Pi's built-in tools perform their own filesystem and process I/O with
 * default operations: `read`/`edit`/`write`/`ls` touch arbitrary paths, and
 * `bash`/`powershell`/`find`/`grep` spawn child processes (`fd`, `rg`) that
 * Pi downloads when missing. None of that is supervised or folder-scoped, so
 * CAS cannot use the defaults (AGENTS.md §Seguridad: granted folders,
 * canonicalised paths, ProcessSupervisor, no unsupervised children).
 *
 * This module builds Pi `Operations` objects that delegate to ports the Core
 * Host implements over CAS's own `PathGuard` (folder scope, canonical paths)
 * and `ProcessSupervisor` (supervised launch, limits, tree kill). The Pi tool
 * surface — names, schemas, descriptions, implementations and result formats —
 * is untouched; only the underlying I/O is made CAS-safe. `grep` is not
 * covered here: `GrepOperations` cannot intercept its ripgrep spawn, so the
 * session factory overrides its `execute()` (or CAS keeps `fs.search`).
 */

/** Supervised command execution; the Core Host implements it over ProcessSupervisor. */
export interface CasTerminalExecPort {
  exec(
    command: string,
    cwd: string,
    options: {
      readonly onData?: (data: Buffer) => void;
      readonly signal?: AbortSignal;
      readonly timeoutMs?: number;
      readonly env?: NodeJS.ProcessEnv;
    },
  ): Promise<{ readonly exitCode: number | null }>;
}

/**
 * Folder-scoped filesystem; the Core Host implements it over PathGuard
 * (canonicalise + validate against granted folders, throwing a typed
 * PATH_DENIED outside them) and node:fs. `glob` is CAS's own pattern match,
 * so `find` never spawns `fd`.
 */
export interface CasScopedFsPort {
  readFile(absolutePath: string): Promise<Buffer>;
  writeFile(absolutePath: string, content: string, permit?: WritePermit): Promise<void>;
  /** Throws when the path is outside every granted folder or not accessible. */
  access(absolutePath: string): Promise<void>;
  mkdir(absolutePath: string): Promise<void>;
  exists(absolutePath: string): Promise<boolean>;
  stat(absolutePath: string): Promise<{ isDirectory(): boolean }>;
  readdir(absolutePath: string): Promise<string[]>;
  glob(pattern: string, cwd: string, options: { ignore: string[]; limit: number }): Promise<string[]>;
}

/** The CAS I/O the native tools are wired onto. */
export interface CasToolIoPorts {
  readonly terminal: CasTerminalExecPort;
  readonly fs: CasScopedFsPort;
}

/** `bash`/`powershell`: Pi streams output and expects an exit code. */
export function buildBashOperations(terminal: CasTerminalExecPort): BashOperations {
  return {
    exec: (command, cwd, options) =>
      terminal.exec(command, cwd, {
        ...(options.onData === undefined ? {} : { onData: options.onData }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.timeout === undefined ? {} : { timeoutMs: options.timeout }),
        ...(options.env === undefined ? {} : { env: options.env }),
      }),
  };
}

/** `read`: content + readability, both folder-scoped. */
export function buildReadOperations(fs: CasScopedFsPort): ReadOperations {
  return {
    readFile: (absolutePath) => fs.readFile(absolutePath),
    access: (absolutePath) => fs.access(absolutePath),
  };
}

/** `edit`: read, write and access, all folder-scoped. */
export function buildEditOperations(fs: CasScopedFsPort): EditOperations {
  return {
    readFile: (absolutePath) => fs.readFile(absolutePath),
    writeFile: (absolutePath, content) => fs.writeFile(absolutePath, content),
    access: (absolutePath) => fs.access(absolutePath),
  };
}

/** `write`: content + directory creation, folder-scoped. */
export function buildWriteOperations(fs: CasScopedFsPort): WriteOperations {
  return {
    writeFile: (absolutePath, content) => fs.writeFile(absolutePath, content),
    mkdir: (dir) => fs.mkdir(dir),
  };
}

/** `ls`: existence, stat and directory entries, folder-scoped. */
export function buildLsOperations(fs: CasScopedFsPort): LsOperations {
  return {
    exists: (absolutePath) => fs.exists(absolutePath),
    stat: (absolutePath) => fs.stat(absolutePath),
    readdir: (absolutePath) => fs.readdir(absolutePath),
  };
}

/** `find`: existence + CAS glob, so no `fd` is ever spawned or downloaded. */
export function buildFindOperations(fs: CasScopedFsPort): FindOperations {
  return {
    exists: (absolutePath) => fs.exists(absolutePath),
    glob: (pattern, cwd, options) => fs.glob(pattern, cwd, options),
  };
}

/**
 * Assembles the `ToolsOptions` the native-tool factories take, wiring every
 * tool CAS can make safe onto the injected ports. `grep` is deliberately
 * absent (its spawn is not interceptable here); the session factory handles it.
 */
export function buildNativeToolOperations(ports: CasToolIoPorts): ToolsOptions {
  const bash = buildBashOperations(ports.terminal);
  return {
    bash: { operations: bash },
    powershell: { operations: bash },
    read: { operations: buildReadOperations(ports.fs) },
    edit: { operations: buildEditOperations(ports.fs) },
    write: { operations: buildWriteOperations(ports.fs) },
    ls: { operations: buildLsOperations(ports.fs) },
    find: { operations: buildFindOperations(ports.fs) },
  };
}
