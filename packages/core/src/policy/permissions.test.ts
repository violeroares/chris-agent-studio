import { describe, expect, it } from 'vitest';
import type { OperationClassification, PermissionLayers } from '@cas/protocol';
import { evaluatePolicy } from './policy-engine';
import { effectivePermissions } from './permissions';

const folder = { id: 'f1', path: 'C:\\p', access: 'write' as const };
const nothing = { covers: () => null };

function classification(over: Partial<OperationClassification> = {}): OperationClassification {
  return {
    folderId: 'f1', folderRoot: 'C:\\p', needsWrite: false, sensitive: false, rule: null,
    checkpoint: { mode: 'none' }, dataLeavesDevice: false, ...over,
  };
}
const decide = (layers: PermissionLayers, group: 'files' | 'terminal', over: Partial<OperationClassification> = {}) =>
  evaluatePolicy({ classification: classification(over), folders: [folder], rules: nothing, group, layers }).kind;

const develop: PermissionLayers = { global: { mode: 'develop' } };
const full: PermissionLayers = { global: { mode: 'full' } };

describe('effective permissions', () => {
  it('asks for everything by default', () => {
    expect(effectivePermissions({})).toEqual({ mode: 'ask', read: 'ask', write: 'ask', command_read: 'ask', command: 'ask' });
  });

  it('takes the most specific mode: agent over project over global', () => {
    expect(effectivePermissions({ global: { mode: 'full' }, project: { mode: 'ask' } }).mode).toBe('ask');
  });

  it('never lets an agent widen the mode of the project', () => {
    expect(effectivePermissions({ project: { mode: 'ask' }, agent: { mode: 'full' } }).mode).toBe('ask');
    expect(effectivePermissions({ project: { mode: 'full' }, agent: { mode: 'ask' } }).mode).toBe('ask');
  });

  it('lets a project override the global value, and takes the stricter of project and agent', () => {
    expect(effectivePermissions({ global: { overrides: { write: 'ask' } }, project: { overrides: { write: 'allow' } } }).write).toBe('allow');
    expect(effectivePermissions({ project: { overrides: { write: 'ask' } }, agent: { overrides: { write: 'allow' } } }).write).toBe('ask');
  });

  it('keeps an explicit deny of any layer, whatever the others say', () => {
    const layers: PermissionLayers = { global: { overrides: { command: 'deny' } }, project: { mode: 'full', overrides: { command: 'allow' } } };
    expect(effectivePermissions(layers).command).toBe('deny');
  });
});

describe('modes in the policy engine', () => {
  it('development runs reads, edits and confined read-only commands without asking', () => {
    expect(decide(develop, 'files')).toBe('allow');
    expect(decide(develop, 'files', { needsWrite: true })).toBe('allow');
    expect(decide(develop, 'terminal', { confined: true })).toBe('allow');
    expect(decide(develop, 'terminal', { needsWrite: true })).toBe('ask');
  });

  it('does not run on its own a read-only command that reaches outside its folder', () => {
    expect(decide(develop, 'terminal', { confined: false })).toBe('ask');
  });

  it('full access runs commands, but never what is sensitive or destructive', () => {
    expect(decide(full, 'terminal', { needsWrite: true })).toBe('allow');
    expect(decide(full, 'files', { sensitive: true, needsWrite: true })).toBe('ask');
    expect(decide(full, 'terminal', { sensitive: true, needsWrite: true })).toBe('ask');
  });

  it('no mode grants what the folder grant does not', () => {
    const readOnly = { ...folder, access: 'read' as const };
    expect(evaluatePolicy({ classification: classification({ needsWrite: true }), folders: [readOnly], rules: nothing, group: 'files', layers: full }).kind).toBe('deny');
  });

  it('a deny wins over a rule the user created before', () => {
    const rules = { covers: () => 'always' as const };
    const rule = { kind: 'fs_write' as const, folder: 'C:\\p', command: null, cwd: null, shell: null, timeoutSeconds: null };
    expect(evaluatePolicy({ classification: classification({ needsWrite: true, rule }), folders: [folder], rules, group: 'files', layers: { project: { overrides: { write: 'deny' } } } }).kind).toBe('deny');
  });

  it('an explicit ask is not skipped by the mode, but a rule of the user still applies', () => {
    const layers: PermissionLayers = { global: { mode: 'full' }, project: { overrides: { write: 'ask' } } };
    expect(decide(layers, 'files', { needsWrite: true })).toBe('ask');
  });
});
