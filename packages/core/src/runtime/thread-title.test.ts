import { describe, expect, it } from 'vitest';
import { deriveTitle } from './thread-title';

describe('deriveTitle', () => {
  it('uses the first meaningful line without markdown', () => {
    expect(deriveTitle('\n## **Revisar** el `login`\nmás detalle')).toBe('Revisar el login');
  });

  it('cuts long text at a word', () => {
    const title = deriveTitle('necesito que revises por completo el flujo de autenticación de la aplicación de escritorio')!;
    expect(title.length).toBeLessThanOrEqual(61);
    expect(title.endsWith('…')).toBe(true);
    expect(title).not.toMatch(/ …$/);
  });

  it('gives up when there is nothing to name it with', () => {
    expect(deriveTitle('```\ncode\n```')).toBeNull();
    expect(deriveTitle('   ')).toBeNull();
  });
});
