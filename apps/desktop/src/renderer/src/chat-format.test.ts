import { describe, expect, it } from 'vitest';
import { formatContextWindow, formatCount } from './chat-format';

describe('formatCount', () => {
  it('formats integers with the locale group separator', () => {
    expect(formatCount(42, 'es')).toBe('42');
    expect(formatCount(1234567, 'es')).toBe('1.234.567');
    expect(formatCount(1234567, 'en')).toBe('1,234,567');
  });
});

describe('formatContextWindow', () => {
  it('renders the K suffix below one million tokens', () => {
    expect(formatContextWindow(196_608, 'es')).toBe('192K');
    expect(formatContextWindow(1024, 'es')).toBe('1K');
    expect(formatContextWindow(1500, 'en')).toBe('1K');
  });

  it('renders the M suffix above one million tokens', () => {
    expect(formatContextWindow(1_000_000, 'es')).toBe('1M');
    expect(formatContextWindow(2_000_000, 'en')).toBe('2M');
    expect(formatContextWindow(1_500_000, 'en')).toBe('1.5M');
    expect(formatContextWindow(1_500_000, 'es')).toBe('1,5M');
  });

  it('rounds K values and switches to M with one decimal at the boundary', () => {
    expect(formatContextWindow(999_999, 'es')).toBe('977K');
    expect(formatContextWindow(1_024_000, 'es')).toBe('1,0M');
    expect(formatContextWindow(1_024_000, 'en')).toBe('1.0M');
  });

  it('returns null when the contract carries no value', () => {
    expect(formatContextWindow(null, 'es')).toBeNull();
    expect(formatContextWindow(null, 'en')).toBeNull();
  });
});