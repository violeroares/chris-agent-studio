import { describe, expect, it } from 'vitest';
import { mergeSummaries, parseSummary, renderSummary } from './summary';

describe('parseSummary', () => {
  it('reads the JSON the model returns, even when wrapped in a fence', () => {
    const summary = parseSummary('```json\n{"narrative":"n","decisions":["usar SQLite"]}\n```');
    expect(summary).toMatchObject({ narrative: 'n', decisions: ['usar SQLite'], facts: [] });
  });

  it('keeps free text as narrative when the model ignores the format', () => {
    expect(parseSummary('  Hablamos de X.  ')).toMatchObject({ narrative: 'Hablamos de X.', decisions: [] });
  });

  it('falls back to narrative on JSON with the wrong shape', () => {
    expect(parseSummary('{"decisions": 4}').narrative).toBe('{"decisions": 4}');
  });
});

describe('mergeSummaries', () => {
  it('never drops earlier decisions or constraints', () => {
    const merged = mergeSummaries(
      parseSummary('{"narrative":"a","decisions":["d1"],"constraints":["c1"],"pendingTasks":["t1"]}'),
      parseSummary('{"narrative":"b","decisions":["d2","d1"]}'),
    );
    expect(merged.narrative).toBe('b');
    expect(merged.decisions).toEqual(['d1', 'd2']);
    expect(merged.constraints).toEqual(['c1']);
    // Pending tasks follow the newest summary: a finished task may disappear.
    expect(merged.pendingTasks).toEqual([]);
  });
});

describe('renderSummary', () => {
  it('lists only the sections with content', () => {
    const text = renderSummary(parseSummary('{"narrative":"n","decisions":["d1"]}'));
    expect(text).toContain('n');
    expect(text).toContain('- d1');
    expect(text).not.toContain('Open questions');
  });
});
