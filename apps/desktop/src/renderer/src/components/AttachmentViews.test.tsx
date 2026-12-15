import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ATTACHMENTS_IMAGE_METHOD, type AttachmentDTO } from '@cas/protocol';
import { i18n, initI18n } from '@cas/ui';
import type { ChatClient } from './ChatView';
import { AttachmentChips, AttachmentPreviewChips } from './AttachmentViews';

const TS = '2026-01-01T00:00:00.000Z';
const IMAGE_ID = `att_${'0'.repeat(25)}1`;

/** A stored PNG: `isDisplayImage` renders it as a thumbnail. */
const imageRecord: AttachmentDTO = {
  id: IMAGE_ID,
  messageId: null,
  threadId: `thr_${'0'.repeat(25)}1`,
  name: 'captura.png',
  mimeType: 'image/png',
  kind: 'image',
  sizeBytes: 2048,
  sha256: 'a'.repeat(64),
  status: 'ready',
  extractedChars: null,
  createdAt: TS,
};

function imageClient(): ChatClient {
  return {
    request: vi.fn(async (method: string) => {
      if (method === ATTACHMENTS_IMAGE_METHOD) return { dataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
      throw new Error(`unexpected method ${method}`);
    }),
    onEvent: () => () => undefined,
  };
}

beforeAll(async () => {
  await initI18n('es');
});
afterEach(cleanup);

describe('attachment thumbnails (0.0.16 dogfooding)', () => {
  it('gives the composer image chip one preview tile with the remove badge inside it', async () => {
    const onRemove = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <AttachmentChips
          client={imageClient()}
          items={[{ key: 'att_key_1', name: imageRecord.name, sizeBytes: imageRecord.sizeBytes, mimeType: imageRecord.mimeType, record: imageRecord }]}
          onRemove={onRemove}
          onOpenImage={vi.fn()}
        />
      </I18nextProvider>,
    );
    const chip = await screen.findByTestId('cmp-att-att_key_1');
    expect(chip.classList.contains('file-chip-img')).toBe(true);
    const thumb = chip.querySelector('.fc-thumb') as HTMLElement;
    expect(thumb).toBeTruthy();
    await waitFor(() => expect(thumb.querySelector('img')).toBeTruthy());
    // The remove control lives inside the tile's chip: the absolute badge is
    // positioned against it (Claude Desktop parity).
    expect(chip.contains(screen.getByTestId('cmp-att-remove-att_key_1'))).toBe(true);
  });

  it('keeps the queued-message previews on the same uniform tile classes', async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AttachmentPreviewChips
          client={imageClient()}
          attachments={[{ id: IMAGE_ID, name: imageRecord.name, sizeBytes: imageRecord.sizeBytes, mimeType: imageRecord.mimeType }]}
        />
      </I18nextProvider>,
    );
    const chip = await screen.findByTestId(`queue-att-${IMAGE_ID}`);
    expect(chip.classList.contains('file-chip-img')).toBe(true);
    const thumb = chip.querySelector('.fc-thumb') as HTMLElement;
    await waitFor(() => expect(thumb.querySelector('img')).toBeTruthy());
    // The queue row shows what the message carries; it never offers a remove.
    expect(chip.querySelector('.fc-remove')).toBeNull();
  });

  it('pins the uniform-surface contract in the stylesheet: square tile, cover, badge in the corner', () => {
    // jsdom does not apply external CSS; the source is the contract guard.
    const css = readFileSync(resolve(__dirname, '../styles.css'), 'utf8');
    // One uniform square for every image, whatever its proportions.
    expect(css).toMatch(/\.file-chip-img \.fc-thumb\s*{[^}]*width:\s*64px;[^}]*height:\s*64px;/);
    // The image covers the tile (center crop): never distorted, bytes untouched.
    expect(css).toMatch(/\.file-chip-img \.fc-thumb img\s*{[^}]*object-fit:\s*cover;/);
    // The old auto-size tile (the narrow strips of the 0.0.15 dogfooding) is gone.
    expect(css).not.toMatch(/\.file-chip-img \.fc-thumb\s*{[^}]*width:\s*auto/);
    expect(css).not.toMatch(/\.file-chip-img \.fc-thumb img\s*{[^}]*object-fit:\s*contain/);
    // Remove badge: small circle in the tile's top-right corner.
    expect(css).toMatch(/\.file-chip-img \.fc-remove\s*{[^}]*position:\s*absolute;[^}]*top:\s*4px;[^}]*right:\s*4px;[^}]*border-radius:\s*50%/);
    // Images show the tile only; the name stays hidden in the composer row.
    expect(css).toMatch(/\.file-chip-img \.fc-name\s*{[^}]*display:\s*none;/);
  });
});
