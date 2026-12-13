import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  DomainError,
  MAX_COMMAND_CHARS,
  type OperationWarning,
  type PreparedOperation,
  type ToolDefinition,
  type ToolOutput,
} from '@cas/protocol';
import { classifyCommand } from './command-classifier';
import { PathGuard, type ResolvedPath } from './path-guard';
import type { ProcessSupervisor } from './process-supervisor';
import { clip } from './util';

/**
 * terminal.run — N2 (SEGURIDAD §1). The process runs with every permission of
 * the Windows account: it can read and write any file the user can and reach
 * the network. The app controls only whether it starts, its working
 * directory, its environment, its time and output limits, and that its process
 * tree ends. The cwd restriction is a convenience, not a sandbox.
 */

export const DEFAULT_TIMEOUT_SECONDS = 120;
export const MAX_TIMEOUT_SECONDS = 600;
const MODEL_OUTPUT_CHARS = 16_000;

/** Variables a child may inherit: nothing secret and nothing that changes how Node or Electron start. */
const ENV_ALLOWLIST = [
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'COMSPEC',
  'WINDIR',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'USERNAME',
  'USERDOMAIN',
  'COMPUTERNAME',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'PROGRAMW6432',
  'PROGRAMDATA',
  'COMMONPROGRAMFILES',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
  'LANG',
  'HOME',
  'SHELL',
];
const SECRET_NAME = /token|secret|password|passwd|credential|apikey|api_key|private/i;

export function childEnvironment(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || SECRET_NAME.test(name)) continue;
    if (ENV_ALLOWLIST.includes(name.toUpperCase())) {
      env[name] = value;
    }
  }
  return env;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

function shellInvocation(shell: 'powershell' | 'cmd', command: string): { file: string; args: string[]; verbatim: boolean } {
  if (process.platform !== 'win32') {
    return { file: '/bin/sh', args: ['-c', command], verbatim: false };
  }
  if (shell === 'cmd') {
    return { file: 'cmd.exe', args: ['/d', '/s', '/c', `"${command}"`], verbatim: true };
  }
  const script = `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`;
  return {
    file: 'powershell.exe',
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    verbatim: false,
  };
}

const schema = z
  .object({
    command: z.string().min(1).max(MAX_COMMAND_CHARS),
    cwd: z.string().min(1).max(400).optional(),
    shell: z.enum(['powershell', 'cmd']).optional(),
    timeoutSeconds: z.number().int().min(1).max(MAX_TIMEOUT_SECONDS).optional(),
  })
  .strict();

export interface TerminalToolOptions {
  readonly supervisor: ProcessSupervisor;
  readonly protectedRoots: readonly string[];
  /** Test seam for the inherited environment. */
  readonly environment?: () => Record<string, string>;
}

export function createTerminalTool(options: TerminalToolOptions): ToolDefinition {
  return {
    name: 'terminal.run',
    version: '1.0.0',
    description:
      'For reading, searching, listing or editing files prefer the fs__ tools. Run one command (PowerShell by default) in a granted folder and return its exit code and output. The command runs with the full permissions of the user account and can touch any file or the network: the user approves each command. Non-interactive; output is limited.',
    group: 'terminal',
    inputSchema: schema,
    effects: ['exec', 'write_fs', 'network'],
    idempotent: false,
    source: 'native',
    trustLevel: 'N2',
    async prepare(input, ctx): Promise<PreparedOperation> {
      const args = schema.parse(input);
      if (args.command.includes('\u0000')) {
        throw new DomainError('VALIDATION', 'the command contains a NUL character', { retryable: false });
      }
      const shell = args.shell ?? 'powershell';
      if (shell === 'cmd' && /[\r\n]/.test(args.command)) {
        throw new DomainError('VALIDATION', 'cmd commands must be a single line', { retryable: false });
      }
      const guard = await PathGuard.create(ctx.folders, { protectedRoots: options.protectedRoots });
      const cwd: ResolvedPath = await guard.resolve(args.cwd ?? '.', { expect: 'dir' });
      // ADR-055: a sensitive file is asked for one by one, in every mode, and never becomes a rule.
      const { readOnly, destructive, sensitiveFile, confined, repeatable } = classifyCommand(args.command, shell, (name) => existsSync(join(cwd.absolute, name)));
      const timeoutSeconds = args.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
      const warnings: OperationWarning[] = ['n2_full_permissions', 'network_not_controlled'];
      if (!readOnly) warnings.push('command_not_read_only');
      if (destructive) warnings.push('destructive_command');
      if (sensitiveFile) warnings.push('sensitive_file');
      return {
        canonical: { shell, command: args.command, cwd: cwd.absolute, timeoutSeconds, envAdded: {} },
        view: {
          title: 'Run command',
          target: args.command,
          cwd: cwd.absolute,
          lines: [
            { label: 'shell', value: shell },
            { label: 'timeout', value: `${timeoutSeconds} s` },
          ],
          preview: null,
          warnings,
        },
        classification: {
          folderId: cwd.folder.id,
          folderRoot: cwd.root,
          // A command can write anywhere, so a read-only grant only covers commands that provably do not.
          needsWrite: !readOnly,
          sensitive: destructive || sensitiveFile,
          // ADR-055: only commands that provably do not write may become a reusable rule.
          // Anything that writes or looks destructive needs an individual approval every time.
          rule:
            destructive || sensitiveFile || !readOnly
              ? null
              : { kind: 'command', folder: cwd.root, command: args.command, cwd: cwd.absolute, shell, timeoutSeconds },
          checkpoint: readOnly ? { mode: 'none' } : { mode: 'folder' },
          dataLeavesDevice: false,
          confined,
          repeatable,
        },
        handle: { shell, command: args.command, cwd, timeoutSeconds },
      };
    },
    async execute(prepared, ctx): Promise<ToolOutput> {
      const { shell, command, cwd, timeoutSeconds } = prepared.handle as {
        shell: 'powershell' | 'cmd';
        command: string;
        cwd: ResolvedPath;
        timeoutSeconds: number;
      };
      // The directory must still be the one that was approved.
      const guard = await PathGuard.create(ctx.folders, { protectedRoots: options.protectedRoots });
      const again = await guard.resolve(cwd.absolute, { expect: 'dir' });
      if (again.identity !== cwd.identity) {
        throw new DomainError('PERMISSION_DENIED', 'the working directory changed after approval', { retryable: false });
      }
      const invocation = shellInvocation(shell, command);
      const result = await options.supervisor.run({
        file: invocation.file,
        args: invocation.args,
        cwd: again.absolute,
        // cmd would otherwise run a `git.bat` of the working folder in place of git.
        env: { ...(options.environment ?? childEnvironment)(), NoDefaultCurrentDirectoryInExePath: '1' },
        timeoutMs: timeoutSeconds * 1000,
        signal: ctx.signal,
        bucket: ctx.projectId ?? again.root,
        verbatimArguments: invocation.verbatim,
      });
      const text = result.output.replace(ANSI, '');
      const head = result.timedOut
        ? `The command was stopped after ${timeoutSeconds} s (timeout).`
        : result.cancelled
          ? 'The command was cancelled.'
          : `Exit code: ${result.exitCode ?? 'unknown'}`;
      const half = Math.floor(MODEL_OUTPUT_CHARS / 2);
      const clipped = text.length > MODEL_OUTPUT_CHARS ? `${text.slice(0, half)}\n… [${text.length - MODEL_OUTPUT_CHARS} characters omitted] …\n${text.slice(-half)}` : text;
      const dropped = result.discardedBytes > 0 ? `\n[${result.discardedBytes} bytes of output beyond the capture limit were discarded]` : '';
      return {
        text: `${head}\n${clip(clipped, MODEL_OUTPUT_CHARS + 200)}${dropped}`,
        isError: result.timedOut || (result.exitCode !== 0 && result.exitCode !== null) || result.cancelled,
        truncated: text.length > MODEL_OUTPUT_CHARS || result.discardedBytes > 0,
        timedOut: result.timedOut,
      };
    },
  };
}

