import type { ModelMessage } from '@cas/protocol';

/**
 * Image parts of a message as wire content (CAS 0.0.8, E5; ADR-107). Shared
 * by the OpenAI-compatible adapter and the Anthropic one: what crosses the
 * wire is real image content (base64 data), never a local path or a file
 * name. A message with image parts and no text still carries the image.
 */

/**
 * Chat-completions content of a message: a plain string when there are no
 * images, the multimodal parts array when there are, `null` when the message
 * carries nothing sendable (matches the wire shape of an empty message with
 * tool calls).
 */
export function chatContent(
  parts: readonly ModelMessage['parts'][number][],
): string | readonly Record<string, unknown>[] | null {
  const text = parts
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('');
  const images = parts.filter((part): part is Extract<ModelMessage['parts'][number], { type: 'image' }> => part.type === 'image');
  if (images.length === 0) {
    return text === '' ? null : text;
  }
  const blocks: Record<string, unknown>[] = [];
  if (text !== '') {
    blocks.push({ type: 'text', text });
  }
  for (const image of images) {
    blocks.push({
      type: 'image_url',
      image_url: { url: `data:${image.mimeType};base64,${image.data}` },
    });
  }
  return blocks;
}

/** Anthropic Messages content blocks of a message's parts (text and images). */
export function anthropicBlocks(
  parts: readonly ModelMessage['parts'][number][],
): Record<string, unknown>[] {
  const blocks: Record<string, unknown>[] = [];
  for (const part of parts) {
    if (part.type === 'text' && part.text !== '') {
      blocks.push({ type: 'text', text: part.text });
    } else if (part.type === 'image') {
      blocks.push({
        type: 'image',
        source: { type: 'base64', media_type: part.mimeType, data: part.data },
      });
    }
  }
  return blocks;
}

/**
 * Responses-API input content of a message: a plain string when there are no
 * images, the multimodal input array when there are. `undefined` when the
 * message carries nothing sendable.
 */
export function responsesContent(
  parts: readonly ModelMessage['parts'][number][],
): string | readonly Record<string, unknown>[] | undefined {
  const text = parts
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('');
  const images = parts.filter((part): part is Extract<ModelMessage['parts'][number], { type: 'image' }> => part.type === 'image');
  if (images.length === 0) {
    return text === '' ? undefined : text;
  }
  const blocks: Record<string, unknown>[] = [];
  if (text !== '') {
    blocks.push({ type: 'input_text', text });
  }
  for (const image of images) {
    blocks.push({ type: 'input_image', image_url: `data:${image.mimeType};base64,${image.data}` });
  }
  return blocks;
}
