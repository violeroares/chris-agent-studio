import { describe, expect, it } from 'vitest';
import { GENERAL_SUGGESTIONS, suggestionsForRole } from './agent-suggestions';

const labels = (role: string) => suggestionsForRole(role).map((suggestion) => suggestion.labelKey);
const dev = ['suggestImplement', 'suggestFixBug', 'suggestReviewCode', 'suggestCreateTests'];
const general = ['suggestSummary', 'suggestMeeting', 'suggestConcept', 'suggestEmail'];

describe('suggestionsForRole', () => {
  it('keeps the general suggestions without a role or an unrecognized one', () => {
    expect(labels('')).toEqual(general);
    expect(labels('   ')).toEqual(general);
    expect(labels('Analista')).toEqual(general);
    expect(labels('Researcher')).toEqual(general);
  });

  it('offers development suggestions for a development role', () => {
    expect(labels('Desarrollador de software')).toEqual(dev);
    expect(labels('Desarrolladora')).toEqual(dev);
    expect(labels('Software Engineer')).toEqual(dev);
    expect(labels('Programador')).toEqual(dev);
    expect(labels('Ingeniero en desarrollo')).toEqual(dev);
    expect(labels('dev agent')).toEqual(dev);
    expect(labels('coding assistant')).toEqual(dev);
    expect(labels('Engineering lead')).toEqual(dev);
  });

  it('ignores accents, case and surrounding space', () => {
    expect(labels('  DESARROLLADOR DE SOFTWARE ')).toEqual(dev);
    expect(labels('Desarrolladora full-stack')).toEqual(dev);
    // More than one accent in the role.
    expect(labels('Diseñador y programación')).toEqual(dev);
  });

  it('shares the exact general fallback used by the Chat mode', () => {
    expect(suggestionsForRole('Analista')).toEqual(GENERAL_SUGGESTIONS);
  });
});
