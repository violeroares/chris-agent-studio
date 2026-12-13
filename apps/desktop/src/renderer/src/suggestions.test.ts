import { describe, expect, it } from 'vitest';
import type { PlanDTO, ToolCallDTO } from '@cas/protocol';
import { suggestionsFor } from './suggestions';

const write = (target: string): ToolCallDTO =>
  ({ toolName: 'fs.write_file', status: 'succeeded', view: { title: 'Create file', target, cwd: null, lines: [], preview: null, warnings: [] } }) as unknown as ToolCallDTO;
const ids = (input: Parameters<typeof suggestionsFor>[0]) => suggestionsFor(input).map((suggestion) => suggestion.id);
const plan = (state: PlanDTO['state']) =>
  ({ state, tasks: [{ title: 'Uno', status: 'completed' }, { title: 'Dos', status: 'pending' }] }) as unknown as PlanDTO;

describe('suggestionsFor', () => {
  it('says nothing after a plain answer', () => {
    expect(ids({ answer: 'Listo.', calls: [], plan: undefined })).toEqual([]);
  });

  it('offers review, and tests only for code nothing was run against', () => {
    expect(ids({ answer: 'Hecho.', calls: [write('C:\\w\\a.md')], plan: undefined })).toEqual(['review']);
    expect(ids({ answer: 'Hecho.', calls: [write('C:\\w\\a.ts')], plan: undefined })).toEqual(['review', 'test']);
  });

  it('names the next task of an unfinished plan, and not of a closed one', () => {
    expect(suggestionsFor({ answer: 'Parte hecha.', calls: [], plan: plan('active') })).toEqual([
      { id: 'continue', key: 'nextContinue', values: { task: 'Dos' } },
    ]);
    expect(ids({ answer: 'Fin.', calls: [], plan: plan('closed') })).toEqual([]);
  });

  it('stays out of the way of a question', () => {
    expect(ids({ answer: '¿Cuál de las dos preferís?', calls: [write('C:\\w\\a.ts')], plan: plan('active') })).toEqual([]);
  });

  it('offers a retry when the last operation failed', () => {
    expect(ids({ answer: 'No pude.', calls: [{ status: 'failed', toolName: 'terminal.run', view: null } as unknown as ToolCallDTO], plan: undefined })).toEqual(['retry']);
  });
});
