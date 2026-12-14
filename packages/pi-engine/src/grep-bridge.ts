import type {
  AgentToolResult,
  AgentToolUpdateCallback,
  ExtensionToolContext,
  GrepOperations,
  GrepToolDetails,
  GrepToolInput,
  TruncationResult,
} from '@earendil-works/pi-coding-agent' with { 'resolution-mode': 'import' };
import * as nodePath from 'node:path';

/** The supervised `execute()` shape, identical to Pi's native grep tool. */
export type SupervisedGrepExecute = (
  toolCallId: string,
  params: GrepToolInput,
  signal: AbortSignal | undefined,
  onUpdate: AgentToolUpdateCallback<GrepToolDetails | undefined> | undefined,
  ctx: ExtensionToolContext,
) => Promise<AgentToolResult<GrepToolDetails | undefined>>;

/**
 * Supervised `grep` for the Pi native tool (ADR-111 §8, execution-safety layer).
 *
 * Pi's built-in `grep` runs its search inside `execute()`: it resolves
 * ripgrep with `ensureTool("rg")` — which DOWNLOADS it from GitHub when missing
 * — and spawns it directly, outside any CAS supervision. `GrepOperations`
 * cannot intercept that spawn (it only supplies `isDirectory`/`readFile`), so
 * the override point Pi itself documents ("to search a remote system, override
 * the tool's execute()") is the only way to keep `grep` under CAS control.
 *
 * This module replaces `execute()` with a CAS-supervised search: the ripgrep
 * binary is resolved by the Core Host (never downloaded), launched through
 * `ProcessSupervisor` (timeout, output cap, tree kill on cancel), and the
 * `--json` stream is parsed into the EXACT native result format — same lines,
 * same truncation, same limit notices, same details — so the model and the UI
 * see nothing different from Pi's own grep.
 *
 * The truncation helpers are Pi's own (loaded once by the engine's dynamic
 * import and injected here) so the output never drifts from the native tool.
 */

/** Direct argv launch under CAS supervision; the Core Host implements it over ProcessSupervisor. */
export interface CasSupervisedSpawnPort {
  spawn(
    file: string,
    args: readonly string[],
    options: {
      readonly cwd: string;
      readonly env?: Readonly<Record<string, string>>;
      readonly timeoutMs: number;
      readonly signal: AbortSignal;
    },
  ): Promise<{
    readonly exitCode: number | null;
    readonly timedOut: boolean;
    readonly cancelled: boolean;
    /** Captured stdout (capped by the supervisor). */
    readonly output: string;
  }>;
}

/** Pi's output helpers, injected so the format is byte-identical to the native tool. */
export interface GrepFormatHelpers {
  readonly truncateHead: (content: string, options?: { maxLines?: number; maxBytes?: number }) => TruncationResult;
  readonly truncateLine: (line: string, maxChars?: number) => { text: string; wasTruncated: boolean };
  readonly formatSize: (bytes: number) => string;
  readonly defaultMaxBytes: number;
}

export interface SupervisedGrepDeps {
  readonly helpers: GrepFormatHelpers;
  /** Resolve a vetted ripgrep binary; `null` = unavailable (CAS never downloads). */
  readonly resolveRgPath: () => string | null;
  readonly supervisor: CasSupervisedSpawnPort;
  /** Folder-scoped directory check (PathGuard), mirroring GrepOperations.isDirectory. */
  readonly isDirectory: GrepOperations['isDirectory'];
  /** Wall-clock cap for one search; Pi's own grep has none, CAS bounds it. */
  readonly timeoutMs?: number;
}

/** Pi's built-in default match cap (grep.js `DEFAULT_LIMIT`, not exported). */
const DEFAULT_LIMIT = 100;
const DEFAULT_GREP_TIMEOUT_MS = 120_000;
/** Pi's per-line truncation cap (truncate.js `GREP_MAX_LINE_LENGTH`, not exported). */
const GREP_MAX_LINE_LENGTH = 500;

/** Decode one ripgrep JSON text field: `text` when UTF-8, `bytes` (base64) otherwise. */
function decodeRgText(data: unknown): string {
  if (data === null || typeof data !== 'object') return '';
  const field = data as { text?: unknown; bytes?: unknown };
  if (typeof field.text === 'string') return field.text;
  if (typeof field.bytes === 'string') return Buffer.from(field.bytes, 'base64').toString('utf-8');
  return '';
}

/** Resolve a search path against the working directory (the gate already scoped it). */
function resolveSearchPath(input: string, base: string): string {
  return nodePath.isAbsolute(input) ? nodePath.normalize(input) : nodePath.resolve(base, input);
}

/**
 * Builds the supervised `execute()` for Pi's `grep`, faithful to the native
 * implementation's output. Returns a function with the same signature as
 * `ToolDefinition.execute`, so it drops onto a native definition unchanged.
 */
export function buildSupervisedGrepExecute(cwd: string, deps: SupervisedGrepDeps): SupervisedGrepExecute {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_GREP_TIMEOUT_MS;
  const { helpers } = deps;
  return async function execute(
    _toolCallId: string,
    params: GrepToolInput,
    signal: AbortSignal | undefined,
    _onUpdate: AgentToolUpdateCallback<GrepToolDetails | undefined> | undefined,
    ctx: ExtensionToolContext,
  ): Promise<AgentToolResult<GrepToolDetails | undefined>> {
    const { pattern, path: searchDir, glob, ignoreCase, literal, context, limit } = params;
    if (signal?.aborted === true) {
      throw new Error('Operation aborted');
    }
    const rgPath = deps.resolveRgPath();
    if (rgPath === null) {
      throw new Error('ripgrep (rg) is not available and CAS does not download it');
    }
    const searchPath = resolveSearchPath(searchDir || '.', ctx?.cwd || cwd);
    let isDirectory: boolean;
    try {
      isDirectory = await deps.isDirectory(searchPath);
    } catch {
      throw new Error(`Path not found: ${searchPath}`);
    }

    const contextValue = context !== undefined && context > 0 ? Math.min(Math.floor(context), Number.MAX_SAFE_INTEGER) : 0;
    const effectiveLimit = Math.max(1, Math.floor(limit ?? DEFAULT_LIMIT));
    const formatPath = (filePath: string): string => {
      if (isDirectory) {
        const relative = nodePath.relative(searchPath, nodePath.resolve(searchPath, filePath));
        if (relative !== '' && !relative.startsWith('..')) {
          return relative.replace(/\\/g, '/');
        }
      }
      return nodePath.basename(filePath);
    };

    // --no-config: the tool contract must not depend on ambient user config.
    const args: string[] = ['--no-config', '--json', '--line-number', '--color=never', '--hidden'];
    if (ignoreCase === true) args.push('--ignore-case');
    if (literal === true) args.push('--fixed-strings');
    // rg never matches a leading "./"; "!" negates.
    if (glob !== undefined) args.push('--glob', glob.replace(/^(!?)(\.\/)+/, '$1'));
    if (contextValue > 0) args.push('--context', String(contextValue));
    args.push('--', pattern, isDirectory ? '.' : searchPath);

    const result = await deps.supervisor.spawn(rgPath, args, {
      cwd: isDirectory ? searchPath : nodePath.resolve(searchPath, '..'),
      timeoutMs,
      signal: signal ?? new AbortController().signal,
    });
    if (signal?.aborted || result.cancelled) {
      throw new Error('Operation aborted');
    }
    if (result.timedOut) {
      throw new Error(`ripgrep timed out after ${timeoutMs}ms`);
    }
    // rg exits 1 when nothing matched (not an error); 2+ is a real failure.
    if (result.exitCode !== null && result.exitCode !== 0 && result.exitCode !== 1) {
      throw new Error(`ripgrep exited with code ${result.exitCode}`);
    }

    // Parse the captured --json stream into the native line format.
    let matchCount = 0;
    let matchLimitReached = false;
    let linesTruncated = false;
    let lastFile: string | undefined;
    let trailingContextEnd = 0;
    let outputBytes = 0;
    let outputLineCount = 0;
    const outputLines: string[] = [];
    const pushLine = (filePath: string, lineNumber: number, lineText: string, isMatch: boolean): void => {
      lastFile = filePath;
      const relativePath = formatPath(filePath);
      const sanitized = lineText.replace(/\r?\n?$/, '');
      const { text: truncatedText, wasTruncated } = helpers.truncateLine(sanitized);
      if (wasTruncated) linesTruncated = true;
      const line = isMatch ? `${relativePath}:${lineNumber}: ${truncatedText}` : `${relativePath}-${lineNumber}- ${truncatedText}`;
      if (outputBytes - 1 <= helpers.defaultMaxBytes) outputLines.push(line);
      outputBytes += Buffer.byteLength(line, 'utf-8') + 1;
      outputLineCount++;
    };

    for (const raw of result.output.split('\n')) {
      if (!raw.trim()) continue;
      let event: { type?: unknown; data?: Record<string, unknown> };
      try {
        event = JSON.parse(raw) as { type?: unknown; data?: Record<string, unknown> };
      } catch {
        continue;
      }
      const isMatch = event.type === 'match';
      if (!isMatch && event.type !== 'context') continue;
      const data = event.data ?? {};
      const filePath = decodeRgText(data['path']);
      const lineNumber = data['line_number'];
      if (filePath === '' || typeof lineNumber !== 'number') continue;
      const lineText = decodeRgText(data['lines']);
      if (!matchLimitReached) {
        pushLine(filePath, lineNumber, lineText, isMatch);
        if (!isMatch) continue;
        matchCount++;
        if (matchCount >= effectiveLimit) {
          matchLimitReached = true;
          trailingContextEnd = lineNumber + contextValue;
        }
        continue;
      }
      const inWindow = filePath === lastFile && lineNumber <= trailingContextEnd;
      if (inWindow) pushLine(filePath, lineNumber, lineText, false);
      // Only another match outside the window proves the limit cut results off.
      if (isMatch && !inWindow) break;
    }

    if (matchCount === 0) {
      return { content: [{ type: 'text', text: 'No matches found' }], details: undefined };
    }
    const rawOutput = outputLines.join('\n');
    const truncation = helpers.truncateHead(rawOutput, { maxLines: Number.MAX_SAFE_INTEGER });
    truncation.totalLines = outputLineCount;
    truncation.totalBytes = Math.max(0, outputBytes - 1);
    let output = truncation.content;
    const details: GrepToolDetails = {};
    const notices: string[] = [];
    if (matchLimitReached) {
      notices.push(`${effectiveLimit} matches limit reached. Use limit=${effectiveLimit * 2} for more, or refine pattern`);
      details.matchLimitReached = effectiveLimit;
    }
    if (truncation.truncated === true) {
      notices.push(`${helpers.formatSize(helpers.defaultMaxBytes)} limit reached`);
      details.truncation = truncation;
    }
    if (linesTruncated) {
      notices.push(`Some lines truncated to ${GREP_MAX_LINE_LENGTH} chars. Use read tool to see full lines`);
      details.linesTruncated = true;
    }
    if (notices.length > 0) output += `\n\n[${notices.join('. ')}]`;
    return {
      content: [{ type: 'text', text: output }],
      details: Object.keys(details).length > 0 ? details : undefined,
    };
  };
}

/**
 * Builds the supervised `grep` definition: the native Pi tool (name, label,
 * description, schema, prompt contributions) with its `execute()` replaced by
 * the CAS-supervised search. `createNative` is the engine's
 * `createGrepToolDefinition`; the caller supplies the folder-scoped
 * `isDirectory` operation. The result is the native definition object with the
 * supervised execute dropped in (typed loosely: Pi's render hooks are
 * invariant, and the session factory widens the assembled tool list once).
 */
export function buildSupervisedGrepDefinition(
  cwd: string,
  createNative: (cwd: string, options: { operations: GrepOperations }) => object,
  deps: SupervisedGrepDeps,
): object {
  const native = createNative(cwd, { operations: { isDirectory: deps.isDirectory } });
  return { ...native, execute: buildSupervisedGrepExecute(cwd, deps) };
}
