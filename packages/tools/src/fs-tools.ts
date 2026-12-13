import { randomBytes } from 'node:crypto';
import { mkdir, readdir, lstat, open, rename, rm, stat } from 'node:fs/promises';
import * as nodePath from 'node:path';
import { z } from 'zod';
import {
  DomainError,
  type GrantedFolder,
  type JsonValue,
  type OperationView,
  type OperationWarning,
  type PreparedOperation,
  type ToolContext,
  type ToolDefinition,
  type ToolOutput,
} from '@cas/protocol';
import { PathDeniedError, PathGuard, identityOf, type ResolvedPath } from './path-guard';
import {
  MAX_READ_BYTES,
  MAX_SEARCH_FILE_BYTES,
  MAX_WRITE_BYTES,
  ToolInputError,
  clip,
  globToRegExp,
  looksBinary,
  sha256Hex,
  stripBom,
} from './util';

/**
 * File tools (N1, SEGURIDAD §1): the app itself performs each operation, so
 * it knows exactly what is touched. Every call re-resolves its paths through
 * PathGuard; none of them trusts a previous resolution or a model-supplied
 * hash it has not verified.
 */

export interface FileToolsOptions {
  /** Locations of the app itself (database, secrets, checkpoints): never reachable. */
  readonly protectedRoots: readonly string[];
}

const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules']);
const LIST_MAX_ENTRIES = 500;
const SEARCH_MAX_FILES = 20_000;
const SEARCH_BUDGET_MS = 10_000;

const hexHash = z.string().regex(/^[0-9a-f]{64}$/, 'expected a 64-character lowercase sha256');
const pathArg = z.string().min(1).max(400);

function view(partial: Partial<OperationView> & Pick<OperationView, 'title' | 'target'>): OperationView {
  return { cwd: null, lines: [], preview: null, warnings: [], ...partial };
}

function describeGuardFailure(error: unknown): never {
  if (error instanceof PathDeniedError) throw error;
  if (error instanceof ToolInputError) throw new DomainError('VALIDATION', error.message, { retryable: false });
  throw error;
}

async function guardFor(ctx: ToolContext, options: FileToolsOptions): Promise<PathGuard> {
  return PathGuard.create(ctx.folders, { protectedRoots: options.protectedRoots });
}

function readRule(resolved: ResolvedPath) {
  return resolved.sensitive ? null : { kind: 'fs_read' as const, folder: resolved.root, command: null, cwd: null, shell: null, timeoutSeconds: null };
}

function warningsFor(resolved: ResolvedPath, extra: OperationWarning[] = []): OperationWarning[] {
  const warnings = [...extra];
  if (resolved.sensitive) warnings.push('sensitive_file');
  if ((resolved.nlink ?? 1) > 1) warnings.push('hardlink');
  return warnings;
}

async function readWhole(guard: PathGuard, resolved: ResolvedPath): Promise<Buffer> {
  const handle = await guard.openChecked(resolved, 'r');
  try {
    const stats = await handle.stat();
    if (stats.size > MAX_READ_BYTES) {
      throw new ToolInputError(`the file is ${stats.size} bytes; the limit is ${MAX_READ_BYTES}`);
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

function decodeText(buffer: Buffer): string {
  if (looksBinary(buffer)) {
    throw new ToolInputError('the file is binary; only text files can be read or edited');
  }
  return stripBom(buffer.toString('utf8'));
}

// ---------------------------------------------------------------- fs.list

const listSchema = z
  .object({
    path: pathArg.optional(),
    recursive: z.boolean().optional(),
    maxEntries: z.number().int().min(1).max(LIST_MAX_ENTRIES).optional(),
  })
  .strict();

async function listDirectory(
  guard: PathGuard,
  start: ResolvedPath,
  recursive: boolean,
  maxEntries: number,
  signal: AbortSignal,
): Promise<{ lines: string[]; truncated: boolean }> {
  const lines: string[] = [];
  let truncated = false;
  const walk = async (directory: string, prefix: string, depth: number): Promise<void> => {
    const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (signal.aborted) throw new DomainError('CANCELLED', 'cancelled');
      if (lines.length >= maxEntries) {
        truncated = true;
        return;
      }
      const absolute = nodePath.join(directory, entry.name);
      const label = `${prefix}${entry.name}`;
      if (entry.isSymbolicLink()) {
        lines.push(`l ${label}  (link, not followed)`);
        continue;
      }
      // Excluded names are not even listed: they must not be discoverable.
      const resolved = await guard.resolve(absolute, { mustExist: true }).catch(() => null);
      if (resolved === null) continue;
      if (entry.isDirectory()) {
        lines.push(`d ${label}/`);
        if (recursive && depth < 4 && !SKIPPED_DIRECTORIES.has(entry.name.toLowerCase())) {
          await walk(absolute, `${label}/`, depth + 1);
        }
      } else if (entry.isFile()) {
        const size = await stat(absolute).then((s) => s.size).catch(() => 0);
        lines.push(`f ${label}  (${size} bytes)`);
      }
    }
  };
  await walk(start.absolute, '', 0);
  return { lines, truncated };
}

export function createListTool(options: FileToolsOptions): ToolDefinition {
  return {
    name: 'fs.list',
    version: '1.0.0',
    description:
      'List files and folders in a directory of a granted folder. Relative paths start at the first granted folder. Links are shown but never followed.',
    group: 'files',
    inputSchema: listSchema,
    effects: ['read_fs'],
    idempotent: true,
    source: 'native',
    trustLevel: 'N1',
    async prepare(input, ctx): Promise<PreparedOperation> {
      const args = listSchema.parse(input);
      const guard = await guardFor(ctx, options);
      const resolved = await guard.resolve(args.path ?? '.', { expect: 'dir' }).catch(describeGuardFailure);
      const recursive = args.recursive ?? false;
      const maxEntries = args.maxEntries ?? 200;
      return {
        canonical: { path: resolved.absolute, recursive, maxEntries } satisfies Record<string, JsonValue>,
        view: view({
          title: 'List directory',
          target: resolved.absolute,
          lines: [{ label: 'recursive', value: String(recursive) }],
          warnings: warningsFor(resolved),
        }),
        classification: {
          folderId: resolved.folder.id,
          folderRoot: resolved.root,
          needsWrite: false,
          sensitive: false,
          rule: readRule(resolved),
          checkpoint: { mode: 'none' },
          dataLeavesDevice: false,
        },
        handle: { resolved, recursive, maxEntries },
      };
    },
    async execute(prepared, ctx): Promise<ToolOutput> {
      const { resolved, recursive, maxEntries } = prepared.handle as { resolved: ResolvedPath; recursive: boolean; maxEntries: number };
      const guard = await guardFor(ctx, options);
      const again = await guard.resolve(resolved.absolute, { expect: 'dir' });
      if (again.identity !== resolved.identity) throw new PathDeniedError('changed', 'the directory changed');
      const { lines, truncated } = await listDirectory(guard, again, recursive, maxEntries, ctx.signal);
      const body = lines.length === 0 ? '(empty directory)' : lines.join('\n');
      return { text: `${again.absolute}\n${body}${truncated ? `\n… more than ${maxEntries} entries; narrow the path` : ''}`, truncated };
    },
  };
}

// ---------------------------------------------------------- fs.read_file

const readSchema = z
  .object({
    path: pathArg,
    startLine: z.number().int().min(1).optional(),
    maxLines: z.number().int().min(1).max(5000).optional(),
  })
  .strict();

export function createReadTool(options: FileToolsOptions): ToolDefinition {
  return {
    name: 'fs.read_file',
    version: '1.0.0',
    description:
      'Read a UTF-8 text file (up to 2 MB). Returns the content and its sha256, which fs.edit and fs.write_file need as expectedSha256.',
    group: 'files',
    inputSchema: readSchema,
    effects: ['read_fs'],
    idempotent: true,
    source: 'native',
    trustLevel: 'N1',
    async prepare(input, ctx): Promise<PreparedOperation> {
      const args = readSchema.parse(input);
      const guard = await guardFor(ctx, options);
      const resolved = await guard.resolve(args.path, { expect: 'file' }).catch(describeGuardFailure);
      const startLine = args.startLine ?? 1;
      const maxLines = args.maxLines ?? 2000;
      return {
        canonical: { path: resolved.absolute, startLine, maxLines },
        view: view({
          title: 'Read file',
          target: resolved.absolute,
          lines: [{ label: 'lines', value: `${startLine}–${startLine + maxLines - 1}` }],
          warnings: warningsFor(resolved),
        }),
        classification: {
          folderId: resolved.folder.id,
          folderRoot: resolved.root,
          needsWrite: false,
          sensitive: resolved.sensitive,
          rule: readRule(resolved),
          checkpoint: { mode: 'none' },
          dataLeavesDevice: false,
        },
        handle: { resolved, startLine, maxLines },
      };
    },
    async execute(prepared, ctx): Promise<ToolOutput> {
      const { resolved, startLine, maxLines } = prepared.handle as { resolved: ResolvedPath; startLine: number; maxLines: number };
      const guard = await guardFor(ctx, options);
      const buffer = await readWhole(guard, resolved);
      const text = decodeText(buffer);
      const all = text.split('\n');
      const slice = all.slice(startLine - 1, startLine - 1 + maxLines);
      const more = startLine - 1 + maxLines < all.length;
      const header = `${resolved.absolute} · ${all.length} lines · ${buffer.length} bytes · sha256 ${sha256Hex(buffer)}`;
      return { text: `${header}\n\n${slice.join('\n')}${more ? `\n… ${all.length - (startLine - 1 + maxLines)} more lines` : ''}`, truncated: more };
    },
  };
}

// -------------------------------------------------------------- fs.search

const searchSchema = z
  .object({
    query: z.string().min(1).max(200),
    path: pathArg.optional(),
    glob: z.string().min(1).max(100).optional(),
    caseSensitive: z.boolean().optional(),
    maxResults: z.number().int().min(1).max(200).optional(),
  })
  .strict();

export function createSearchTool(options: FileToolsOptions): ToolDefinition {
  return {
    name: 'fs.search',
    version: '1.0.0',
    description:
      'Search for a literal text in the files of a directory (not a regular expression). Optional file-name glob using * and ?. Skips .git, node_modules, binary files and sensitive files.',
    group: 'files',
    inputSchema: searchSchema,
    effects: ['read_fs'],
    idempotent: true,
    source: 'native',
    trustLevel: 'N1',
    async prepare(input, ctx): Promise<PreparedOperation> {
      const args = searchSchema.parse(input);
      const guard = await guardFor(ctx, options);
      const resolved = await guard.resolve(args.path ?? '.', { expect: 'dir' }).catch(describeGuardFailure);
      const maxResults = args.maxResults ?? 50;
      const caseSensitive = args.caseSensitive ?? false;
      return {
        canonical: { path: resolved.absolute, query: args.query, glob: args.glob ?? null, caseSensitive, maxResults },
        view: view({
          title: 'Search text',
          target: resolved.absolute,
          lines: [
            { label: 'query', value: args.query },
            ...(args.glob === undefined ? [] : [{ label: 'glob', value: args.glob }]),
          ],
          warnings: [],
        }),
        classification: {
          folderId: resolved.folder.id,
          folderRoot: resolved.root,
          needsWrite: false,
          sensitive: false,
          rule: readRule(resolved),
          checkpoint: { mode: 'none' },
          dataLeavesDevice: false,
        },
        handle: { resolved, args: { ...args, maxResults, caseSensitive } },
      };
    },
    async execute(prepared, ctx): Promise<ToolOutput> {
      const { resolved, args } = prepared.handle as {
        resolved: ResolvedPath;
        args: z.infer<typeof searchSchema> & { maxResults: number; caseSensitive: boolean };
      };
      const guard = await guardFor(ctx, options);
      const start = await guard.resolve(resolved.absolute, { expect: 'dir' });
      const needle = args.caseSensitive ? args.query : args.query.toLowerCase();
      const glob = args.glob === undefined ? null : globToRegExp(args.glob);
      const deadline = Date.now() + SEARCH_BUDGET_MS;
      const matches: string[] = [];
      let scanned = 0;
      let incomplete = false;
      const walk = async (directory: string): Promise<void> => {
        const entries = await readdir(directory, { withFileTypes: true });
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
          if (ctx.signal.aborted) throw new DomainError('CANCELLED', 'cancelled');
          if (matches.length >= args.maxResults || scanned >= SEARCH_MAX_FILES || Date.now() > deadline) {
            incomplete = true;
            return;
          }
          if (entry.isSymbolicLink()) continue;
          const absolute = nodePath.join(directory, entry.name);
          if (entry.isDirectory()) {
            if (SKIPPED_DIRECTORIES.has(entry.name.toLowerCase())) continue;
            if ((await guard.resolve(absolute, { expect: 'dir' }).catch(() => null)) === null) continue;
            await walk(absolute);
            continue;
          }
          if (!entry.isFile() || (glob !== null && !glob.test(entry.name))) continue;
          const file = await guard.resolve(absolute, { expect: 'file' }).catch(() => null);
          if (file === null || file.sensitive) continue;
          const size = (await stat(absolute).catch(() => null))?.size ?? Infinity;
          if (size > MAX_SEARCH_FILE_BYTES) continue;
          scanned += 1;
          let buffer: Buffer;
          try {
            buffer = await readWhole(guard, file);
          } catch {
            continue;
          }
          if (looksBinary(buffer)) continue;
          const lines = stripBom(buffer.toString('utf8')).split('\n');
          for (let index = 0; index < lines.length && matches.length < args.maxResults; index += 1) {
            const line = lines[index] as string;
            if ((args.caseSensitive ? line : line.toLowerCase()).includes(needle)) {
              matches.push(`${nodePath.relative(start.root, absolute).replace(/\\/g, '/')}:${index + 1}: ${clip(line.trim(), 200)}`);
            }
          }
        }
      };
      await walk(start.absolute);
      const head = `${matches.length} match(es) in ${scanned} file(s)${incomplete ? ' — search stopped at a limit; narrow it' : ''}`;
      return { text: matches.length === 0 ? head : `${head}\n${matches.join('\n')}`, truncated: incomplete };
    },
  };
}

// ----------------------------------------------- atomic replacement helper

interface AtomicWriteInput {
  readonly guard: PathGuard;
  readonly resolved: ResolvedPath;
  readonly data: Buffer;
  /** sha256 the file must still have (null = the file must not exist). */
  readonly expectedExistingSha256: string | null;
  readonly signal: AbortSignal;
}

/**
 * Writes `data` to a temp file in the destination directory, re-verifies the
 * directory and the target, then renames over the target. The rename is the
 * only step that changes the destination, so a failure or cancellation before
 * it leaves the original untouched.
 */
async function atomicWrite(input: AtomicWriteInput): Promise<string> {
  const { guard, resolved, data, expectedExistingSha256, signal } = input;
  for (const directory of resolved.missingDirs) {
    // Created one level at a time: each parent was verified not to be a link.
    await mkdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const made = await lstat(directory);
    if (!made.isDirectory() || made.isSymbolicLink()) throw new PathDeniedError('changed', 'a directory was replaced while it was being created');
  }
  // Re-resolve now: what exists at this instant decides, not what existed at preparation.
  const fresh = await guard.resolve(resolved.absolute, { mustExist: false, expect: 'file' });
  if (fresh.exists !== resolved.exists || (resolved.exists && fresh.identity !== resolved.identity)) {
    throw new PathDeniedError('changed', 'the file changed while the operation was waiting');
  }
  if (resolved.missingDirs.length === 0 && fresh.parentIdentity !== resolved.parentIdentity) {
    throw new PathDeniedError('changed', 'the destination directory changed while the operation was waiting');
  }
  await guard.assertParentUnchanged(fresh);
  if (expectedExistingSha256 !== null) {
    const current = await readWhole(guard, fresh);
    if (sha256Hex(current) !== expectedExistingSha256) {
      throw new DomainError('VALIDATION', 'the file changed since it was read; read it again', { retryable: false });
    }
  } else if (fresh.exists) {
    throw new PathDeniedError('already_exists', 'the file was created while the operation was waiting');
  }
  const temp = nodePath.join(fresh.parent, `.cas-${randomBytes(6).toString('hex')}.tmp`);
  const handle = await open(temp, 'wx');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(temp, { force: true });
    throw error;
  }
  await handle.close();
  try {
    if (signal.aborted) throw new DomainError('CANCELLED', 'cancelled before the file was replaced');
    await guard.assertParentUnchanged(fresh);
    if (fresh.exists) {
      const now = await stat(fresh.absolute, { bigint: true });
      if (identityOf(now) !== fresh.identity) throw new PathDeniedError('changed', 'the file was replaced while it was being written');
    }
    await rename(temp, fresh.absolute);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  const written = sha256Hex(data);
  const verify = await readWhole(guard, await guard.resolve(fresh.absolute, { expect: 'file' }));
  if (sha256Hex(verify) !== written) {
    throw new DomainError('TOOL_FAILED', 'the written file does not match the intended content', { retryable: false });
  }
  return written;
}

function lineDiffSummary(before: string, after: string): string {
  const a = before.split('\n');
  const b = after.split('\n');
  return `${a.length} → ${b.length} lines`;
}

/** Lines that are new and lines that are gone, however they moved: "+3 -1". */
export function lineCounts(before: string | null, after: string): string {
  const split = (text: string): string[] => (text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/));
  const left = new Map<string, number>();
  for (const line of split(before ?? '')) left.set(line, (left.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of split(after)) {
    const count = left.get(line) ?? 0;
    if (count > 0) left.set(line, count - 1);
    else added += 1;
  }
  const removed = [...left.values()].reduce((total, count) => total + count, 0);
  return `+${String(added)} -${String(removed)}`;
}

function previewOf(text: string): string {
  const lines = text.split('\n');
  return clip(lines.slice(0, 40).join('\n') + (lines.length > 40 ? `\n… ${lines.length - 40} more lines` : ''), 4_000);
}

function writeClassification(resolved: ResolvedPath) {
  return {
    folderId: resolved.folder.id,
    folderRoot: resolved.root,
    needsWrite: true,
    sensitive: resolved.sensitive,
    rule: resolved.sensitive ? null : { kind: 'fs_write' as const, folder: resolved.root, command: null, cwd: null, shell: null, timeoutSeconds: null },
    checkpoint: { mode: 'files' as const, files: [resolved.absolute] },
    dataLeavesDevice: false,
  };
}

function assertWritable(resolved: ResolvedPath): void {
  if (resolved.gitInternal) {
    throw new PathDeniedError('git_internal', 'writing inside .git is not allowed');
  }
}

// ------------------------------------------------------------ fs.write_file

const writeSchema = z
  .object({
    path: pathArg,
    content: z.string().max(MAX_WRITE_BYTES),
    expectedSha256: hexHash.optional(),
    createDirectories: z.boolean().optional(),
  })
  .strict();

export function createWriteTool(options: FileToolsOptions): ToolDefinition {
  return {
    name: 'fs.write_file',
    version: '1.0.0',
    description:
      'Create a text file or replace one completely (up to 1 MB). Replacing an existing file requires expectedSha256 from fs.read_file. Prefer fs.edit for small changes.',
    group: 'files',
    inputSchema: writeSchema,
    effects: ['write_fs'],
    idempotent: false,
    source: 'native',
    trustLevel: 'N1',
    async prepare(input, ctx): Promise<PreparedOperation> {
      const args = writeSchema.parse(input);
      const data = Buffer.from(args.content, 'utf8');
      if (data.length > MAX_WRITE_BYTES) throw new DomainError('VALIDATION', `content exceeds ${MAX_WRITE_BYTES} bytes`, { retryable: false });
      const guard = await guardFor(ctx, options);
      const resolved = await guard
        .resolve(args.path, { expect: 'file', mustExist: false, allowMissingParents: args.createDirectories === true })
        .catch(describeGuardFailure);
      assertWritable(resolved);
      let existingSha: string | null = null;
      let before = '';
      if (resolved.exists) {
        const current = await readWhole(guard, resolved).catch(describeGuardFailure);
        existingSha = sha256Hex(current);
        before = looksBinary(current) ? '' : stripBom(current.toString('utf8'));
        if (args.expectedSha256 === undefined) {
          throw new DomainError('VALIDATION', 'the file exists: read it with fs.read_file and pass its sha256 as expectedSha256', { retryable: false });
        }
        if (args.expectedSha256 !== existingSha) {
          throw new DomainError('VALIDATION', 'expectedSha256 does not match the current file; read it again', { retryable: false });
        }
      }
      const newSha = sha256Hex(data);
      const warnings = warningsFor(resolved, [resolved.exists ? 'overwrites_existing' : 'creates_file']);
      return {
        canonical: {
          path: resolved.absolute,
          newSha256: newSha,
          bytes: data.length,
          existingSha256: existingSha,
          createsDirectories: [...resolved.missingDirs],
        },
        view: view({
          title: resolved.exists ? 'Replace file' : 'Create file',
          target: resolved.absolute,
          lines: [
            { label: 'size', value: `${data.length} bytes` },
            ...(resolved.exists ? [{ label: 'change', value: lineDiffSummary(before, args.content) }] : []),
            { label: 'diff', value: lineCounts(resolved.exists ? before : null, args.content) },
            ...(resolved.missingDirs.length > 0 ? [{ label: 'new folders', value: String(resolved.missingDirs.length) }] : []),
          ],
          preview: previewOf(args.content),
          warnings,
        }),
        classification: { ...writeClassification(resolved), stateBound: true },
        handle: { resolved, data, existingSha, newSha },
      };
    },
    async execute(prepared, ctx): Promise<ToolOutput> {
      const { resolved, data, existingSha, newSha } = prepared.handle as {
        resolved: ResolvedPath;
        data: Buffer;
        existingSha: string | null;
        newSha: string;
      };
      if (existingSha === newSha) return { text: `No change: ${resolved.absolute} already has this content (sha256 ${newSha})` };
      const guard = await guardFor(ctx, options);
      const written = await atomicWrite({ guard, resolved, data, expectedExistingSha256: existingSha, signal: ctx.signal });
      return { text: `${resolved.exists ? 'Replaced' : 'Created'} ${resolved.absolute} (${data.length} bytes, sha256 ${newSha})`, effectHash: written };
    },
    async reconcile(canonical, folders) {
      return reconcileByHash(canonical, folders, options);
    },
  };
}

// ---------------------------------------------------------------- fs.edit

const editSchema = z
  .object({
    path: pathArg,
    oldText: z.string().min(1).max(200_000),
    newText: z.string().max(200_000),
    expectedSha256: hexHash,
    replaceAll: z.boolean().optional(),
  })
  .strict();

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return count;
    count += 1;
    from = at + needle.length;
  }
}

export function createEditTool(options: FileToolsOptions): ToolDefinition {
  return {
    name: 'fs.edit',
    version: '1.0.0',
    description:
      'Replace an exact piece of text in an existing file. oldText must appear exactly once (or set replaceAll). expectedSha256 is the sha256 from fs.read_file, so the edit is rejected if the file changed.',
    group: 'files',
    inputSchema: editSchema,
    effects: ['write_fs'],
    idempotent: false,
    source: 'native',
    trustLevel: 'N1',
    async prepare(input, ctx): Promise<PreparedOperation> {
      const args = editSchema.parse(input);
      const guard = await guardFor(ctx, options);
      const resolved = await guard.resolve(args.path, { expect: 'file' }).catch(describeGuardFailure);
      assertWritable(resolved);
      const buffer = await readWhole(guard, resolved).catch(describeGuardFailure);
      const currentSha = sha256Hex(buffer);
      if (currentSha !== args.expectedSha256) {
        throw new DomainError('VALIDATION', 'expectedSha256 does not match the current file; read it again', { retryable: false });
      }
      const text = decodeText(buffer);
      let oldText = args.oldText;
      let newText = args.newText;
      if (!text.includes(oldText) && text.includes('\r\n') && !oldText.includes('\r\n')) {
        // The file uses CRLF and the model wrote LF: match on the file's own line endings.
        oldText = oldText.replace(/\n/g, '\r\n');
        newText = newText.replace(/\r?\n/g, '\r\n');
      }
      const occurrences = countOccurrences(text, oldText);
      if (occurrences === 0) {
        const applied = newText !== '' && text.includes(newText) ? '; the file already contains newText, so this edit seems to be applied: read the file before editing again' : '';
        throw new DomainError('VALIDATION', `oldText was not found in the file${applied}`, { retryable: false });
      }
      if (occurrences > 1 && args.replaceAll !== true) {
        throw new DomainError('VALIDATION', `oldText appears ${occurrences} times; make it unique or set replaceAll`, { retryable: false });
      }
      const updated = args.replaceAll === true ? text.split(oldText).join(newText) : text.replace(oldText, () => newText);
      const data = Buffer.from(updated, 'utf8');
      if (data.length > MAX_READ_BYTES) throw new DomainError('VALIDATION', 'the edited file would exceed the size limit', { retryable: false });
      const newSha = sha256Hex(data);
      return {
        canonical: {
          path: resolved.absolute,
          existingSha256: currentSha,
          newSha256: newSha,
          replacements: args.replaceAll === true ? occurrences : 1,
          bytes: data.length,
          // The change asked for, whatever the file holds: the result hash differs when it is doubled.
          intentSha256: sha256Hex(Buffer.from(JSON.stringify([args.oldText, args.newText, args.replaceAll === true]), 'utf8')),
        },
        view: view({
          title: 'Edit file',
          target: resolved.absolute,
          lines: [
            { label: 'replacements', value: String(args.replaceAll === true ? occurrences : 1) },
            { label: 'change', value: lineDiffSummary(text, updated) },
            { label: 'diff', value: lineCounts(text, updated) },
          ],
          preview: clip(`- ${oldText.split('\n').slice(0, 12).join('\n- ')}\n+ ${newText.split('\n').slice(0, 12).join('\n+ ')}`, 4_000),
          warnings: warningsFor(resolved, ['overwrites_existing']),
        }),
        classification: {
          ...writeClassification(resolved),
          stateBound: true,
          // An insertion next to its own anchor: every `oldText` already sits inside a `newText`.
          effectPresent:
            newText.includes(oldText) && newText !== oldText && text.includes(newText) && occurrences === countOccurrences(text, newText) * countOccurrences(newText, oldText),
        },
        handle: { resolved, data, existingSha: currentSha, newSha },
      };
    },
    async execute(prepared, ctx): Promise<ToolOutput> {
      const { resolved, data, existingSha, newSha } = prepared.handle as {
        resolved: ResolvedPath;
        data: Buffer;
        existingSha: string;
        newSha: string;
      };
      const guard = await guardFor(ctx, options);
      const written = await atomicWrite({ guard, resolved, data, expectedExistingSha256: existingSha, signal: ctx.signal });
      return { text: `Edited ${resolved.absolute} (sha256 ${newSha})`, effectHash: written };
    },
    async reconcile(canonical, folders) {
      return reconcileByHash(canonical, folders, options);
    },
  };
}

/** After a crash: the file has the new hash → it happened; the old hash (or none) → it did not. */
async function reconcileByHash(
  canonical: { readonly [key: string]: JsonValue },
  folders: readonly GrantedFolder[],
  options: FileToolsOptions,
): Promise<'succeeded' | 'failed' | 'unknown'> {
  const path = canonical['path'];
  const newSha = canonical['newSha256'];
  const oldSha = canonical['existingSha256'];
  if (typeof path !== 'string' || typeof newSha !== 'string') return 'unknown';
  try {
    const guard = await PathGuard.create(folders, { protectedRoots: options.protectedRoots });
    const resolved = await guard.resolve(path, { expect: 'file', mustExist: false });
    if (!resolved.exists) return oldSha === null ? 'failed' : 'unknown';
    const current = sha256Hex(await readWhole(guard, resolved));
    if (current === newSha) return 'succeeded';
    if (oldSha !== null && current === oldSha) return 'failed';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export function createFileTools(options: FileToolsOptions): ToolDefinition[] {
  return [
    createListTool(options),
    createReadTool(options),
    createSearchTool(options),
    createWriteTool(options),
    createEditTool(options),
  ];
}
