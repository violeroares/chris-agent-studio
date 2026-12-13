import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createSqlDriver, migrate, ModelRepository, ProviderRepository } from '@cas/persistence';
import { newEntityId, THREADS_CREATE_METHOD } from '@cas/protocol';
import type { AttachmentPart } from '@cas/core';
import type { SecretChannel } from '../shared/secrets';
import { createAttachmentService, type AttachmentFileInput } from './attachments-service';
import { createCoreHostServices } from './composition';
import { extractAttachment } from './attachment-extraction';

/** The secret channel a composition needs; this suite never stores secrets. */
function testSecretChannel(): SecretChannel {
  return {
    async encrypt(plaintext: string): Promise<string> {
      return plaintext;
    },
    async decrypt(ciphertext: string): Promise<string> {
      return ciphertext;
    },
    close(): void {},
  };
}



/**
 * E8 (CAS 0.0.9): the attachment journey end to end — staged content is
 * inspected by its real bytes, recorded honestly (extractedChars, transformed)
 * and reaches the model as parts: images as multimodal content, documents as
 * extracted text framed as data, scanned documents as an honest note.
 */

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cas-attachments-'));
  dirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of dirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best effort: the temporary directory dies with the process anyway.
    }
  }
});

/** A minimal DOCX: a zip container carrying word/document.xml with two paragraphs. */
function docx(paragraphs: readonly string[]): Uint8Array {
  const body = paragraphs.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('');
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;
  return zipStore([
    { name: '[Content_Types].xml', data: new TextEncoder().encode('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: 'word/document.xml', data: new TextEncoder().encode(xml) },
  ]);
}

/**
 * A scanned-looking PDF: the page paints a full-page image XObject (the scan)
 * and carries no text-showing operators in any stream.
 */
function scannedPdf(): Uint8Array {
  const content = '%PDF-1.4\n1 0 obj<</Type/Page/MediaBox[0 0 612 792]/Resources<</XObject<</Im1 3 0 R>>/ProcSet[/PDF/ImageC]>>/Contents 2 0 R>>endobj\n' +
    '2 0 obj<</Length 30>>stream\n/Im1 Do 612 0 0 792 0 0 cm Q\nendstream endobj\n' +
    '3 0 obj<</Type/XObject/Subtype/Image/Width 8/Height 8/ColorSpace/DeviceRGB>>stream\n' + 'A'.repeat(192) + ' endstream endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF\n';
  return new TextEncoder().encode(content);
}

/** A text-bearing PDF: a content stream that shows text with Tj operators. */
function textPdf(): Uint8Array {
  const content = '%PDF-1.4\n1 0 obj<</Type/Page/MediaBox[0 0 612 792]/Contents 2 0 R>>endobj\n' +
    '2 0 obj<</Length 40>>stream\nBT /F1 12 Tf (Hello CAS) Tj ET\nendstream endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF\n';
  return new TextEncoder().encode(content);
}

/** The smallest valid ZIP (store method) for the test fixtures above. */
function zipStore(entries: readonly { name: string; data: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(8, 0, true);
    localView.setUint32(14, crc32(entry.data), true);
    localView.setUint32(18, entry.data.length, true);
    localView.setUint32(22, entry.data.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    localParts.push(local, entry.data);
    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint32(16, crc32(entry.data), true);
    centralView.setUint32(20, entry.data.length, true);
    centralView.setUint32(24, entry.data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centralParts.push(central);
    offset += local.length + entry.data.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  const total = offset + centralSize + end.length;
  const result = new Uint8Array(total);
  let position = 0;
  for (const part of [...localParts, ...centralParts, end]) {
    result.set(part, position);
    position += part.length;
  }
  return result;
}

function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ -1) >>> 0;
}

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

function file(name: string, bytes: Uint8Array): AttachmentFileInput {
  return { name, sizeBytes: bytes.length, data: Buffer.from(bytes).toString('base64') };
}

describe('attachments end to end (E8)', () => {
  it('inspects real content and records what extraction could read', async () => {
    const dir = tempDir();
    const driver = await createSqlDriver({ path: join(dir, 'cas.sqlite') });
    migrate(driver);
    const host = createCoreHostServices({ driver, secretChannel: testSecretChannel() });
    const service = createAttachmentService({ driver, blobsDir: join(dir, 'blobs') });
    try {
      const threadId = (host.handlers[THREADS_CREATE_METHOD]?.({}) as { thread: { id: string } }).thread.id;
      const docxRecord = await service.stageFile(threadId, file('informe.docx', docx(['Primer párrafo', 'Segundo párrafo'])));
      expect(docxRecord.mimeType).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      // The record says how much could be read, without reading the blob again.
      const stored = service.stagedRecord(docxRecord.id);
      expect(stored?.extractedChars).toBe('Primer párrafo\nSegundo párrafo'.length);
      expect(stored?.transformed).toBe(false);

      const scanned = await service.stageFile(threadId, file('escaneado.pdf', scannedPdf()));
      const scannedStored = service.stagedRecord(scanned.id);
      // Honest: nothing was extracted, and the record does not claim otherwise.
      expect(scannedStored?.extractedChars).toBeNull();

      const image = await service.stageFile(threadId, file('foto.png', PNG_BYTES));
      expect(image.mimeType).toBe('image/png');
      expect(image.kind).toBe('image');
      expect(service.stagedRecord(image.id)?.extractedChars).toBeNull();
    } finally {
      host.dispose();
      driver.close();
    }
  });

  it('rejects forged claims: content decides, not the name', async () => {
    const dir = tempDir();
    const driver = await createSqlDriver({ path: join(dir, 'cas.sqlite') });
    migrate(driver);
    const host = createCoreHostServices({ driver, secretChannel: testSecretChannel() });
    const service = createAttachmentService({ driver, blobsDir: join(dir, 'blobs') });
    try {
      const threadId = (host.handlers[THREADS_CREATE_METHOD]?.({}) as { thread: { id: string } }).thread.id;
      // A DOCX in name only: real bytes are plain text.
      const forged = await service.stageFile(threadId, file('falso.docx', new TextEncoder().encode('solo texto plano')));
      expect(forged.mimeType).toBe('text/plain');
      expect(forged.kind).toBe('document');
      // Unknown binary is stored but never presented as processed.
      const binary = await service.stageFile(threadId, file('desconocido.bin', Uint8Array.from([1, 2, 3, 250, 251, 252])));
      expect(binary.kind).toBe('other');
    } finally {
      host.dispose();
      driver.close();
    }
  });

  it('turns staged attachments into honest model parts, including scans and vision limits', async () => {
    const dir = tempDir();
    const driver = await createSqlDriver({ path: join(dir, 'cas.sqlite') });
    migrate(driver);
    const service = createAttachmentService({ driver, blobsDir: join(dir, 'blobs') });
    const host = createCoreHostServices({
      driver,
      secretChannel: testSecretChannel(),
      attachments: service,
    });
    try {
      const thread = host.handlers[THREADS_CREATE_METHOD]?.({}) as { thread: { id: string } };
      const threadId = thread.thread.id;
      const docxRecord = await service.stageFile(threadId, file('notas.docx', docx(['Idea principal', 'Detalle de apoyo'])));
      const scanned = await service.stageFile(threadId, file('escaneado.pdf', scannedPdf()));
      const image = await service.stageFile(threadId, file('foto.png', PNG_BYTES));
      // Confirm them against a message, as chat.send would.
      const confirmed = service.handlers['attachments.confirm']?.({ threadId, messageId: newEntityId('msg'), ids: [docxRecord.id, scanned.id, image.id] });
      expect((confirmed as { attachments?: unknown[] }).attachments?.length ?? 0).toBeGreaterThan(0);

      // A model without vision gets an honest note, never the image.
      const noVision = await hostParts(host, threadId, [docxRecord.id, scanned.id, image.id], { providerId: 'prv_test', modelId: 'm' });
      expect(noVision.map((part) => part.kind)).toEqual(['text', 'text', 'text']);
      const docxPart = noVision[0];
      expect(docxPart?.kind === 'text' ? docxPart.text : '').toContain('Idea principal');
      const scannedPart = noVision[1];
      // Honest: nothing was read from a scan, and the note says why.
      expect(scannedPart?.kind === 'text' ? scannedPart.text : '').toContain('no content could be extracted');
      expect(['scanned_pages', 'no_text']).toContain(scannedPart?.kind === 'text' ? scannedPart.reason : undefined);
      const imagePart = noVision[2];
      expect(imagePart?.kind === 'text' ? imagePart.text : '').toContain('was not sent');
      expect(imagePart?.kind === 'text' ? imagePart.reason : undefined).toBe('model_without_vision');

      // A vision-capable model receives the image as real multimodal content.
      const provider = new ProviderRepository(driver).create({ kind: 'openai', name: 'P', location: 'cloud', baseUrl: 'https://api.openai.com/v1' });
      const models = new ModelRepository(driver);
      models.upsert({
        providerId: provider.id,
        model: {
          id: 'm-vision',
          displayName: 'M Vision',
          contextWindow: 8192,
          maxOutputTokens: 1024,
          capabilities: ['vision', 'streaming'],
          source: 'user_override',
        },
      });
      const visionParts = await hostParts(host, threadId, [image.id], { providerId: provider.id, modelId: 'm-vision' });
      expect(visionParts[0]?.kind).toBe('image');
    } finally {
      host.dispose();
      driver.close();
    }
  });

  it('extracts honestly: text-bearing and scanned documents are told apart', () => {
    expect(extractText(docx(['Idea principal', 'Detalle de apoyo']), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('Idea principal\nDetalle de apoyo');
    // A scanned page: no text operators, and the record says so.
    expect(extractText(scannedPdf(), 'application/pdf')).toBeNull();
    // The honest reason never claims text that was not read.
    expect(['scanned_pages', 'no_text']).toContain(scanReason(scannedPdf()));
    expect(extractText(textPdf(), 'application/pdf')).toContain('Hello CAS');
    // Images are never "extracted": they travel as multimodal content.
    expect(extractText(PNG_BYTES, 'image/png')).toBeNull();
  });
});

/** Resolves the composition's parts through the runtime-facing seam (E8). */
async function hostParts(
  host: { attachmentParts: ((threadId: string, ids: readonly string[], modelRef: { readonly providerId: string; readonly modelId: string }) => Promise<readonly AttachmentPart[]>) | null },
  threadId: string,
  ids: readonly string[],
  modelRef: { readonly providerId: string; readonly modelId: string },
): Promise<readonly AttachmentPart[]> {
  if (host.attachmentParts === null) {
    throw new Error('the composition has no attachment service');
  }
  return host.attachmentParts(threadId, ids, modelRef);
}

function extractionRecord(bytes: Uint8Array, mimeType: string) {
  return {
    id: 'att_x',
    threadId: 'thr_test',
    messageId: null,
    name: 'doc',
    mimeType,
    kind: 'document' as const,
    sizeBytes: bytes.length,
    sha256: 'x',
    status: 'pending' as const,
    extractedChars: null,
    transformed: false,
    createdAt: Date.now(),
  };
}

function extractText(bytes: Uint8Array, mimeType: string): string | null {
  return extractAttachment(extractionRecord(bytes, mimeType), bytes).text;
}

function scanReason(bytes: Uint8Array): string | undefined {
  return extractAttachment(extractionRecord(bytes, 'application/pdf'), bytes).reason;
}