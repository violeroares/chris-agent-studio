import { describe, expect, it } from 'vitest';
import type { OperationClassification, PermissionLayers } from '@cas/protocol';
import { effectivePermissions, wideningChanges } from './permissions';
import { evaluatePolicy } from './policy-engine';

const folder = { id: 'fld_1', path: 'C:\\work', access: 'write' as const };

function op(over: Partial<OperationClassification> = {}): OperationClassification {
  return {
    folderId: folder.id,
    folderRoot: folder.path,
    access: 'execute',
    subject: 'pnpm test',
    parts: ['pnpm test'],
    needsWrite: true,
    protected: false,
    critical: false,
    confined: false,
    checkpoint: { mode: 'none' },
    dataLeavesDevice: false,
    ...over,
  };
}
const decide = (layers: PermissionLayers, over: Partial<OperationClassification> = {}, session: string[] = []) =>
  evaluatePolicy({ classification: op(over), folders: [folder], layers, sessionAllow: session });
const bypass: PermissionLayers = { project: { mode: 'bypass' } };
const edit = { access: 'edit' as const, subject: 'src/a.ts', parts: null };
const read = { access: 'read' as const, subject: 'src/a.ts', parts: null, needsWrite: false };

describe('permission modes', () => {
  it('manual reads and runs confined queries, asks to edit and to run anything else', () => {
    expect(decide({}, read).kind).toBe('allow');
    expect(decide({}, { needsWrite: false, confined: true }).kind).toBe('allow');
    expect(decide({}, edit).kind).toBe('ask');
    expect(decide({}).kind).toBe('ask');
    expect(decide({}, { needsWrite: false, confined: false }).kind).toBe('ask');
    expect(decide({}, { ...read, protected: true }).kind).toBe('ask');
  });

  it('acceptEdits also edits, but not protected files, and still asks for commands', () => {
    const layers: PermissionLayers = { project: { mode: 'acceptEdits' } };
    expect(decide(layers, edit).kind).toBe('allow');
    expect(decide(layers, { ...edit, protected: true }).kind).toBe('ask');
    expect(decide(layers).kind).toBe('ask');
  });

  it('bypass asks for nothing routine, however the command is written', () => {
    for (const subject of ['pnpm test', 'node -e "1"', 'del x && rmdir /s /q out 2>nul & pnpm check', 'git push --force', '$x | % { $_ }']) {
      expect(decide(bypass, { subject, parts: null }).kind, subject).toBe('allow');
    }
    expect(decide(bypass, { ...edit, protected: true }).kind).toBe('allow');
    expect(decide(bypass, { ...read, protected: true }).kind).toBe('allow');
  });

  it('bypass still asks before removing a critical path, and offers no rule for it', () => {
    const verdict = decide(bypass, { subject: 'rm -rf /', critical: true });
    expect(verdict).toMatchObject({ kind: 'ask', rule: null });
  });

  it('grants are hard limits in every mode', () => {
    const readOnly = [{ ...folder, access: 'read' as const }];
    expect(evaluatePolicy({ classification: op(), folders: readOnly, layers: bypass }).kind).toBe('deny');
    expect(evaluatePolicy({ classification: op(), folders: [], layers: bypass }).kind).toBe('deny');
  });
});

describe('rules: deny, then ask, then allow', () => {
  const rules = (mode: 'manual' | 'bypass', over: { allow?: string[]; ask?: string[]; deny?: string[] }): PermissionLayers => ({
    project: { mode, rules: over },
  });

  it('deny and ask apply in bypass too; deny wins', () => {
    expect(decide(rules('bypass', { deny: ['Terminal(git push *)'] }), { subject: 'git push origin main', parts: ['git push origin main'] }).kind).toBe('deny');
    expect(decide(rules('bypass', { ask: ['Terminal(git push *)'] }), { subject: 'git push', parts: ['git push'] }).kind).toBe('ask');
    expect(decide(rules('bypass', { allow: ['Terminal(git *)'], ask: ['Terminal(git *)'], deny: ['Terminal'] })).kind).toBe('deny');
    // Inside a compound line, whatever the reader can follow.
    expect(decide(rules('bypass', { deny: ['Terminal(git push *)'] }), { subject: 'pnpm test && git push origin', parts: null }).kind).toBe('deny');
  });

  it('an allow rule must cover every command of the line', () => {
    const layers = rules('manual', { allow: ['Terminal(pnpm *)'] });
    expect(decide(layers, { subject: 'pnpm test', parts: ['pnpm test'] }).kind).toBe('allow');
    expect(decide(layers, { subject: 'pnpm test; del x', parts: ['pnpm test', 'del x'] }).kind).toBe('ask');
    expect(decide(layers, { subject: 'pnpm $(evil)', parts: null }).kind).toBe('ask');
  });

  it('matches files by folder-relative globs', () => {
    expect(decide(rules('bypass', { deny: ['Read(*.env)'] }), { ...read, subject: 'config/prod.env' }).kind).toBe('deny');
    expect(decide(rules('bypass', { deny: ['Edit(dist/**)'] }), { ...edit, subject: 'dist/a/b.js' }).kind).toBe('deny');
    expect(decide(rules('manual', { allow: ['Edit(src/*)'] }), edit).kind).toBe('allow');
    expect(decide(rules('manual', { allow: ['Edit(src/*)'] }), { ...edit, subject: 'src/deep/a.ts' }).kind).toBe('ask');
  });

  it('a protected file needs a rule that names it, and is never offered one', () => {
    const secret = { ...read, subject: '.env', protected: true };
    expect(decide({}, secret)).toMatchObject({ kind: 'ask', rule: null });
    expect(decide(rules('manual', { allow: ['Read'] }), secret).kind).toBe('ask');
    expect(decide(rules('manual', { allow: ['Read(.env)'] }), secret).kind).toBe('allow');
    expect(decide({}, edit)).toMatchObject({ kind: 'ask', rule: 'Edit' });
  });

  it('a session allow covers exactly the command that was approved', () => {
    const verdict = decide({}, { subject: 'echo a*b', parts: ['echo a*b'] });
    expect(verdict.kind).toBe('ask');
    const rule = verdict.kind === 'ask' ? verdict.rule! : '';
    expect(decide({}, { subject: 'echo a*b', parts: ['echo a*b'] }, [rule]).kind).toBe('allow');
    expect(decide({}, { subject: 'echo aXXb', parts: ['echo aXXb'] }, [rule]).kind).toBe('ask');
  });
});

describe('inheritance never escalates', () => {
  it('an agent only restricts: lower mode, extra deny and ask, no allows', () => {
    const layers: PermissionLayers = {
      global: { mode: 'manual' },
      project: { mode: 'bypass' },
      agent: { mode: 'bypass', rules: { allow: ['Terminal'], deny: ['Edit'] } },
    };
    expect(effectivePermissions(layers)).toEqual({ mode: 'bypass', rules: { allow: [], ask: [], deny: ['Edit'] } });
    expect(effectivePermissions({ project: { mode: 'manual' }, agent: { mode: 'bypass' } }).mode).toBe('manual');
    expect(effectivePermissions({ project: { mode: 'bypass' }, agent: { mode: 'manual' } }).mode).toBe('manual');
  });

  it('a delegated agent cannot exceed whoever delegated', () => {
    const child = effectivePermissions({ project: { mode: 'bypass' } }, { mode: 'acceptEdits', rules: { deny: ['Terminal(git push *)'] } });
    expect(child).toMatchObject({ mode: 'acceptEdits', rules: { deny: ['Terminal(git push *)'] } });
  });

  it('lists what a change widens', () => {
    expect(wideningChanges({ mode: 'manual' }, { mode: 'bypass' })).toEqual(['mode:bypass']);
    expect(wideningChanges({ mode: 'bypass' }, { mode: 'manual' })).toEqual([]);
    expect(wideningChanges({ rules: { deny: ['Edit'] } }, {})).toEqual(['deny-removed:Edit']);
    expect(wideningChanges({}, { rules: { allow: ['Terminal'], deny: ['Read'] } })).toEqual(['allow:Terminal']);
  });
});
