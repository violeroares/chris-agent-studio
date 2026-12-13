import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DomainError } from '@cas/protocol';

/**
 * Content-addressed blob store (CAS 0.0.8, ADR-107; ALMACENAMIENTO.md `blobs`).
 * Attachment content is copied here as `<dir>/<sha256>` — never inside SQLite
 * and never referenced by the user's original path. Identical content keeps a
 * single physical copy (deduplication by hash) while at least one live
 * attachment references it; the caller decides when a copy may be removed.
 *
 * Writes are staged as `<hash>.<random>.tmp` and renamed atomically, so a
 * failure never leaves a half-written blob under its hash.
 */

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export class BlobStore {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  private blobPath(sha256: string): string {
    if (!SHA256_PATTERN.test(sha256)) {
      throw new DomainError('VALIDATION', 'blob hash must be a lowercase sha256 hex string');
    }
    return join(this.dir, sha256);
  }

  async ensureDir(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
  }

  /** sha256 of content, for staging before the copy. */
  static hash(content: Uint8Array): string {
    return createHash('sha256').update(content).digest('hex');
  }

  has(sha256: string): boolean {
    return existsSync(this.blobPath(sha256));
  }

  /**
   * Copies content into the store under its hash. Existing identical content
   * is kept as-is (never rewritten), so concurrent staging of the same file
   * cannot corrupt a blob.
   */
  async put(content: Uint8Array): Promise<string> {
    const sha256 = BlobStore.hash(content);
    const target = this.blobPath(sha256);
    if (existsSync(target)) {
      const size = (await stat(target)).size;
      if (size === content.length) {
        // Same hash and same size: trust the content-addressed copy.
        return sha256;
      }
      // Same hash but different size is a collision that must not happen with
      // sha256; fail honestly instead of overwriting known content.
      throw new DomainError('INTERNAL', 'blob hash collision: content differs for the same sha256');
    }
    await this.ensureDir();
    const staged = `${target}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}.tmp`;
    try {
      await writeFile(staged, content);
      await rename(staged, target);
    } catch (error) {
      await rm(staged, { force: true }).catch(() => undefined);
      if (error instanceof DomainError) throw error;
      throw new DomainError('INTERNAL', 'the attachment content could not be stored', {
        retryable: true,
        details: { cause: error instanceof Error ? error.message : String(error) },
      });
    }
    return sha256;
  }

  /** Reads a stored blob; throws a typed error when it is missing. */
  async get(sha256: string): Promise<Uint8Array> {
    const path = this.blobPath(sha256);
    try {
      return await readFile(path);
    } catch {
      throw new DomainError('VALIDATION', 'the attachment content is missing from storage', {
        retryable: false,
        details: { sha256 },
      });
    }
  }

  /** As `get`, for a caller that builds a request without waiting. */
  getSync(sha256: string): Uint8Array {
    const path = this.blobPath(sha256);
    try {
      return readFileSync(path);
    } catch {
      throw new DomainError('VALIDATION', 'the attachment content is missing from storage', { retryable: false, details: { sha256 } });
    }
  }

  /** Removes a blob when nothing else references it. Missing blobs are not an error. */
  async removeIfPresent(sha256: string): Promise<boolean> {
    try {
      await rm(this.blobPath(sha256), { force: true });
      return true;
    } catch {
      return false;
    }
  }

  /** Bytes on disk of every blob (for the storage usage view), when readable. */
  async usage(): Promise<{ count: number; bytes: number }> {
    let count = 0;
    let bytes = 0;
    let names: string[];
    try {
      const { readdir } = await import('node:fs/promises');
      names = await readdir(this.dir);
    } catch {
      return { count: 0, bytes: 0 };
    }
    for (const name of names) {
      if (!SHA256_PATTERN.test(name)) continue;
      count += 1;
      try {
        bytes += (await stat(join(this.dir, name))).size;
      } catch {
        // Unreadable entry: counted, not summed.
      }
    }
    return { count, bytes };
  }
}