// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { ArtifactsPage } from './ArtifactsPage';

const item = (n: number, title: string, kind: 'document' | 'code', pinned = false) => ({
  id: `art_${String(n).padStart(26, '0')}`,
  threadId: n === 1 ? `thr_${'0'.repeat(26)}` : null,
  projectId: null,
  title,
  kind,
  preview: `vista ${title}`,
  pinned,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: `2026-01-0${String(n)}T00:00:00.000Z`,
});

beforeAll(async () => {
  await initI18n('es');
});
afterEach(cleanup);

describe('artifacts library', () => {
  it('filters, searches, puts pinned first and opens one with its conversation', async () => {
    const artifacts = [item(1, 'Informe', 'document'), item(2, 'guion.py', 'code'), item(3, 'Acta', 'document', true)];
    const client = {
      request: vi.fn(async (method: string) =>
        method === 'artifacts.list'
          ? { artifacts }
          : method === 'artifacts.get'
            ? { artifact: artifacts[0], content: '# Hallazgos' }
            : { projects: [] },
      ),
      onEvent: () => () => undefined,
    };
    const onOpenThread = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <ArtifactsPage client={client} openSearch={vi.fn()} onOpenThread={onOpenThread} onCreate={vi.fn()} />
      </I18nextProvider>,
    );
    const titles = () => [...document.querySelectorAll('.art-lib b')].map((node) => node.textContent);
    await waitFor(() => expect(titles()).toEqual(['Acta', 'guion.py', 'Informe']));
    fireEvent.change(screen.getByTestId('artifact-search'), { target: { value: 'informe' } });
    expect(titles()).toEqual(['Informe']);
    fireEvent.click(screen.getByText('Informe'));
    await waitFor(() => expect(screen.getByTestId('artifact-view').textContent).toContain('Hallazgos'));
    fireEvent.click(screen.getByText('Abrir conversación'));
    expect(onOpenThread).toHaveBeenCalledWith(artifacts[0]!.threadId);
  });
});
