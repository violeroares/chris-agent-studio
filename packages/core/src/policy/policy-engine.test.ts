import { describe, expect, it } from 'vitest';
import type { GrantedFolder, OperationClassification, RulePattern } from '@cas/protocol';
import { evaluatePolicy } from './policy-engine';

const folder: GrantedFolder = { id: 'fld_1', path: 'C:\\work', access: 'write' };
const rule: RulePattern = { kind: 'fs_write', folder: 'C:\\work', command: null, cwd: null, shell: null, timeoutSeconds: null };
const classification = (overrides: Partial<OperationClassification> = {}): OperationClassification => ({
  folderId: folder.id,
  folderRoot: folder.path,
  needsWrite: true,
  sensitive: false,
  rule,
  checkpoint: { mode: 'none' },
  dataLeavesDevice: false,
  ...overrides,
});
const none = { covers: () => null };
const covers = (kind: 'session' | 'always') => ({ covers: (pattern: RulePattern) => (pattern.kind === 'fs_write' ? kind : null) });

describe('PolicyEngine', () => {
  it('asks by default and never allows without a rule the user created', () => {
    expect(evaluatePolicy({ classification: classification(), folders: [folder], rules: none })).toEqual({ kind: 'ask' });
  });

  it('allows only when a rule covers the exact pattern', () => {
    expect(evaluatePolicy({ classification: classification(), folders: [folder], rules: covers('session') })).toEqual({ kind: 'allow', via: 'session_rule' });
    expect(evaluatePolicy({ classification: classification(), folders: [folder], rules: covers('always') })).toEqual({ kind: 'allow', via: 'persistent_rule' });
  });

  it('sensitive operations and operations without a pattern always ask', () => {
    expect(evaluatePolicy({ classification: classification({ sensitive: true }), folders: [folder], rules: covers('always') }).kind).toBe('ask');
    expect(evaluatePolicy({ classification: classification({ rule: null }), folders: [folder], rules: covers('always') }).kind).toBe('ask');
  });

  it('denies when no folder is involved or the grant does not match the current one', () => {
    expect(evaluatePolicy({ classification: classification({ folderId: null, folderRoot: null }), folders: [folder], rules: covers('always') }).kind).toBe('deny');
    expect(evaluatePolicy({ classification: classification(), folders: [], rules: covers('always') }).kind).toBe('deny');
    expect(evaluatePolicy({ classification: classification({ folderRoot: 'C:\\elsewhere' }), folders: [folder], rules: covers('always') }).kind).toBe('deny');
  });

  it('denies writes to a read-only grant even with a matching rule', () => {
    const readOnly: GrantedFolder = { ...folder, access: 'read' };
    expect(evaluatePolicy({ classification: classification(), folders: [readOnly], rules: covers('always') })).toMatchObject({ kind: 'deny', code: 'ACCESS_NOT_GRANTED' });
    expect(evaluatePolicy({ classification: classification({ needsWrite: false }), folders: [readOnly], rules: none }).kind).toBe('ask');
  });

  it('a command rule never allows a command that writes, nor one without interpreter and timeout (H1)', () => {
    const command: RulePattern = { kind: 'command', folder: 'C:\\work', command: 'git status', cwd: 'C:\\work', shell: 'cmd', timeoutSeconds: 30 };
    const all = { covers: () => 'always' as const };
    expect(evaluatePolicy({ classification: classification({ rule: command, needsWrite: false }), folders: [folder], rules: all })).toEqual({ kind: 'allow', via: 'persistent_rule' });
    expect(evaluatePolicy({ classification: classification({ rule: command, needsWrite: true }), folders: [folder], rules: all })).toEqual({ kind: 'ask' });
    expect(evaluatePolicy({ classification: classification({ rule: { ...command, shell: null }, needsWrite: false }), folders: [folder], rules: all })).toEqual({ kind: 'ask' });
    expect(evaluatePolicy({ classification: classification({ rule: { ...command, timeoutSeconds: null }, needsWrite: false }), folders: [folder], rules: all })).toEqual({ kind: 'ask' });
  });
});
