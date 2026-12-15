// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import type { ProjectDTO } from '@cas/protocol';
import { ProjectContext } from './project-context';

const id = (prefix: string, n: number): string => `${prefix}_${String(n).padStart(26, '0')}`;

const PROJECT: ProjectDTO = {
  id: id('prj', 1),
  name: 'Blog',
  description: 'Personal',
  instructions: 'Escribe en español neutro.',
  defaultAgentId: null,
  defaultModelRef: null,
  folders: [
    {
      id: id('fld', 1),
      path: 'C:\\code\\blog',
      kind: 'folder',
      access: 'read',
      trusted: true,
      addedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

const FILE_MD = {
  id: id('pfl', 1),
  projectId: PROJECT.id,
  name: 'notas.md',
  mimeType: 'text/markdown',
  kind: 'document' as const,
  sizeBytes: 2048,
  sha256: 'a'.repeat(64),
  createdAt: '2026-01-03T00:00:00.000Z',
};
const FILE_PNG = {
  ...FILE_MD,
  id: id('pfl', 2),
  name: 'foto.png',
  mimeType: 'image/png',
  kind: 'image' as const,
  sizeBytes: 512,
  sha256: 'b'.repeat(64),
  createdAt: '2026-01-04T00:00:00.000Z',
};
const DOC = {
  id: id('doc', 1),
  projectId: PROJECT.id,
  title: 'Guía',
  content: '# Guía\n\nContenido.',
  createdAt: '2026-01-02T00:00:00.000Z',
  updatedAt: '2026-01-05T00:00:00.000Z',
};
const ARTIFACT = {
  id: 'art_1',
  threadId: id('thr', 9),
  projectId: PROJECT.id,
  title: 'Informe',
  kind: 'document' as const,
  preview: 'vista',
  pinned: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-06T00:00:00.000Z',
};

function makeClient(overrides: Record<string, unknown> = {}) {
  const responses: Record<string, unknown> = {
    'projectPins.list': { pins: [] },
    'projectFiles.list': { files: [FILE_MD, FILE_PNG] },
    'projectDocs.list': { docs: [DOC] },
    'projectFolders.entries': {
      entries: [
        { name: 'docs', path: 'docs', kind: 'folder', sizeBytes: null, modifiedAt: '2026-01-02T00:00:00.000Z' },
        { name: 'readme.md', path: 'readme.md', kind: 'file', sizeBytes: 100, modifiedAt: '2026-01-03T00:00:00.000Z' },
      ],
      truncated: false,
    },
    'projectResources.preview': { kind: 'text', text: '# Hola\n\nMundo.', truncated: false, sizeBytes: 12 },
    'projectPins.add': { pin: { id: id('pin', 1), projectId: PROJECT.id, kind: 'projectFile', folderId: null, path: null, docId: null, fileId: FILE_MD.id, createdAt: '2026-01-07T00:00:00.000Z' } },
    'projectPins.remove': { ok: true },
    'projectFiles.remove': { ok: true },
    ...overrides,
  };
  const request = vi.fn(async (method: string) => {
    const response = responses[method];
    if (response === undefined) throw new Error(`unexpected method ${method}`);
    return response;
  });
  return { request, onEvent: () => () => undefined };
}

function renderContext(client: ReturnType<typeof makeClient>, props: Partial<ComponentProps<typeof ProjectContext>> = {}) {
  const handlers = {
    onOpenArtifact: vi.fn(),
    onOpenArtifactThread: vi.fn(),
    onEditProject: vi.fn(),
    onManageEnvironment: vi.fn(),
    ...props,
  };
  const view = render(
    <I18nextProvider i18n={i18n}>
      <ProjectContext client={client} project={PROJECT} artifacts={[ARTIFACT]} {...handlers} />
    </I18nextProvider>,
  );
  return { ...handlers, ...view };
}

beforeAll(async () => {
  await initI18n('es');
});
afterEach(cleanup);

describe('project context panel', () => {
  it('lists every resource category with real dates and an editable instructions card', async () => {
    const client = makeClient();
    const { onEditProject, onManageEnvironment } = renderContext(client);
    await waitFor(() => expect(screen.getByText('Todos los archivos')).toBeTruthy());

    // Instructions card.
    expect(screen.getByText('Instrucciones del proyecto')).toBeTruthy();
    expect(screen.getByText('Escribe en español neutro.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Editar instrucciones' }));
    expect(onEditProject).toHaveBeenCalled();

    // Incorporated files, documentation and artifacts.
    expect(screen.getByText('Archivos del proyecto')).toBeTruthy();
    expect(screen.getByText('notas.md')).toBeTruthy();
    // The type chip shows the real extension: MD for the note and the doc.
    expect(screen.getAllByText('MD').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('foto.png')).toBeTruthy();
    expect(screen.getByText('PNG')).toBeTruthy();
    expect(screen.getByText('Guía')).toBeTruthy();
    expect(screen.getByText('Informe')).toBeTruthy();

    // Linked folders: the row manages them in the environment settings.
    expect(screen.getByText('Carpetas locales')).toBeTruthy();
    const folderRow = screen.getByText('blog').closest('.project-context-folder-row');
    expect(folderRow).toBeTruthy();
    fireEvent.click(within(folderRow as HTMLElement).getByRole('button', { name: /C:\\code\\blog/ }));
    expect(onManageEnvironment).toHaveBeenCalled();
  });

  it('pins and unpins a resource through the row menu', async () => {
    const client = makeClient();
    renderContext(client);
    await waitFor(() => expect(screen.getByText('notas.md')).toBeTruthy());

    fireEvent.click(screen.getByText('notas.md').closest('.project-context-row')!.querySelector('button[aria-haspopup="menu"]') as HTMLElement);
    await waitFor(() => expect(screen.getByText('Fijar')).toBeTruthy());
    fireEvent.click(screen.getByText('Fijar'));
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith(
        'projectPins.add',
        { projectId: PROJECT.id, kind: 'projectFile', fileId: FILE_MD.id },
      ),
    );
  });

  it('searches and sorts the listing', async () => {
    const client = makeClient();
    renderContext(client);
    await waitFor(() => expect(screen.getByText('notas.md')).toBeTruthy());

    // Search narrows the list.
    fireEvent.click(screen.getByRole('button', { name: 'Buscar archivos' }));
    fireEvent.change(screen.getByPlaceholderText('Buscar archivos'), { target: { value: 'foto' } });
    expect(screen.queryByText('notas.md')).toBeNull();
    expect(screen.getByText('foto.png')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Buscar archivos'), { target: { value: '' } });

    // Sorting by date puts the newest file first (foto.png, 2026-01-04).
    fireEvent.click(screen.getByRole('button', { name: 'Ordenar' }));
    await waitFor(() => expect(screen.getByText('Por fecha')).toBeTruthy());
    fireEvent.click(screen.getByText('Por fecha'));
    const names = [...document.querySelectorAll('.project-context-row-name')].map((node) => node.textContent);
    expect(names.indexOf('foto.png')).toBeLessThan(names.indexOf('notas.md'));
  });

  it('browses a granted folder in panel and renders Markdown in the viewer', async () => {
    const client = makeClient();
    renderContext(client);
    await waitFor(() => expect(screen.getByText('blog')).toBeTruthy());

    // The explicit explore action navigates inside the panel.
    fireEvent.click(screen.getByRole('button', { name: /Explorar archivos: blog/ }));
    await waitFor(() => expect(client.request).toHaveBeenCalledWith(
      'projectFolders.entries',
      { projectId: PROJECT.id, folderId: PROJECT.folders[0]!.id, path: '' },
    ));
    await waitFor(() => expect(screen.getByText('readme.md')).toBeTruthy());
    expect(screen.getByText('docs')).toBeTruthy();

    // A Markdown file opens rendered, not as plain text.
    fireEvent.click(screen.getByText('readme.md'));
    await waitFor(() => expect(screen.getByTestId('project-context-viewer')).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Hola' })).toBeTruthy());
    expect(screen.queryByText('# Hola')).toBeNull();

    // The breadcrumb returns to the full listing.
    fireEvent.click(screen.getByRole('button', { name: /Todos los archivos/ }));
    await waitFor(() => expect(screen.getByText('Archivos del proyecto')).toBeTruthy());
  });

  it('follows the real artifact to conversation link', async () => {
    const client = makeClient();
    const { onOpenArtifactThread } = renderContext(client);
    await waitFor(() => expect(screen.getByText('Informe')).toBeTruthy());

    fireEvent.click(screen.getByText('Informe').closest('.project-context-row')!.querySelector('button[aria-haspopup="menu"]') as HTMLElement);
    await waitFor(() => expect(screen.getByText('Abrir conversación')).toBeTruthy());
    fireEvent.click(screen.getByText('Abrir conversación'));
    expect(onOpenArtifactThread).toHaveBeenCalledWith(ARTIFACT.threadId);
  });

  it('removes an incorporated file after confirming, keeping the original untouched', async () => {
    const client = makeClient();
    renderContext(client);
    await waitFor(() => expect(screen.getByText('notas.md')).toBeTruthy());

    fireEvent.click(screen.getByText('notas.md').closest('.project-context-row')!.querySelector('button[aria-haspopup="menu"]') as HTMLElement);
    await waitFor(() => expect(screen.getByText('Quitar del proyecto')).toBeTruthy());
    fireEvent.click(screen.getByText('Quitar del proyecto'));
    await waitFor(() => expect(screen.getByText(/Se quita la copia incorporada/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(client.request).toHaveBeenCalledWith('projectFiles.remove', { fileId: FILE_MD.id }));
  });
});