import { CasError, newEntityId } from '@cas/protocol';
import type { SqlDriver } from './driver';
import { toIso } from './row-helpers';

interface CredentialRow {
  readonly id: string;
  readonly kind: string;
  readonly provider_kind: string;
  readonly label: string | null;
  readonly hint: string;
  readonly secret_ref: string;
  readonly created_at: number;
  readonly last_used_at: number | null;
}

/**
 * Credential metadata (never the secret). `hint` is the last 4 characters of
 * the key for identification; `secretRef` points at the encrypted blob in the
 * `secrets` table. This record is internal to the Core Host — the renderer
 * only ever receives `credentialId` + `hint` via ProviderDTO.
 */
export interface CredentialRecord {
  readonly id: string;
  readonly kind: string;
  readonly providerKind: string;
  readonly label: string | null;
  readonly hint: string;
  readonly secretRef: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

export interface CredentialCreateInput {
  readonly kind: string;
  readonly providerKind: string;
  readonly label?: string | null;
  readonly hint: string;
  readonly secretRef: string;
}

function toRecord(row: CredentialRow): CredentialRecord {
  return {
    id: row.id,
    kind: row.kind,
    providerKind: row.provider_kind,
    label: row.label,
    hint: row.hint,
    secretRef: row.secret_ref,
    createdAt: toIso(row.created_at),
    lastUsedAt: row.last_used_at === null ? null : toIso(row.last_used_at),
  };
}

const CREDENTIAL_COLUMNS = `id, kind, provider_kind, label, hint, secret_ref, created_at, last_used_at`;

/** Persists credential metadata. The encrypted blob lives in SecretRepository. */
export class CredentialRepository {
  constructor(private readonly driver: SqlDriver) {}

  create(input: CredentialCreateInput): CredentialRecord {
    if (input.hint.length !== 4) {
      throw new CasError('E_VALIDATION', 'credential hint must be exactly 4 characters');
    }
    const now = Date.now();
    const id = newEntityId('cred', now);
    this.driver.run(
      `INSERT INTO credentials (id, kind, provider_kind, label, hint, secret_ref, created_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
      [id, input.kind, input.providerKind, input.label ?? null, input.hint, input.secretRef, now],
    );
    return toRecord({
      id,
      kind: input.kind,
      provider_kind: input.providerKind,
      label: input.label ?? null,
      hint: input.hint,
      secret_ref: input.secretRef,
      created_at: now,
      last_used_at: null,
    });
  }

  get(credentialId: string): CredentialRecord | null {
    const row = this.driver.get<CredentialRow>(
      `SELECT ${CREDENTIAL_COLUMNS} FROM credentials WHERE id = ?`,
      [credentialId],
    );
    return row === undefined ? null : toRecord(row);
  }

  touchLastUsed(credentialId: string, at: number = Date.now()): void {
    this.driver.run('UPDATE credentials SET last_used_at = ? WHERE id = ?', [at, credentialId]);
  }

  /** Deletes the credential and its encrypted blob; providers unlink via FK. */
  delete(credentialId: string): void {
    const row = this.driver.get<{ secret_ref: string }>('SELECT secret_ref FROM credentials WHERE id = ?', [
      credentialId,
    ]);
    this.driver.run('DELETE FROM credentials WHERE id = ?', [credentialId]);
    if (row !== undefined) {
      this.driver.run('DELETE FROM secrets WHERE ref = ?', [row.secret_ref]);
    }
  }
}

/**
 * Stores DPAPI-encrypted credential blobs (safeStorage ciphertext, produced in
 * the main process). The Core Host writes the ciphertext returned by the
 * SecretBroker and reads it back only to hand it to main for decryption; the
 * plaintext never touches persistence, logs or the renderer (SEGURIDAD.md).
 */
export class SecretRepository {
  constructor(private readonly driver: SqlDriver) {}

  put(ref: string, ciphertext: string, at: number = Date.now()): void {
    this.driver.run(
      `INSERT INTO secrets (ref, ciphertext, created_at) VALUES (?, ?, ?)
       ON CONFLICT(ref) DO UPDATE SET ciphertext = excluded.ciphertext`,
      [ref, ciphertext, at],
    );
  }

  /** Returns the ciphertext (still encrypted). null when the ref is unknown. */
  get(ref: string): string | null {
    const row = this.driver.get<{ ciphertext: string }>('SELECT ciphertext FROM secrets WHERE ref = ?', [ref]);
    return row === undefined ? null : row.ciphertext;
  }

  delete(ref: string): void {
    this.driver.run('DELETE FROM secrets WHERE ref = ?', [ref]);
  }
}