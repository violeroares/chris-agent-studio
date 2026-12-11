import { messageText } from '@cas/protocol';
import type { ModelMessage } from '@cas/protocol';

/**
 * Heuristic token estimation (CONTEXTO-Y-MEMORIA §5), adapted from E5
 * `token-counter.ts` with a content-aware ratio (audit §4.4.4): ~3 characters
 * per token for prose, ~2.5 inside fenced code and one token per CJK
 * character. Always an estimate, never presented as exact.
 */
export const CHARS_PER_ESTIMATED_TOKEN = 3;
const CHARS_PER_ESTIMATED_CODE_TOKEN = 2.5;
/** Role and formatting overhead of every chat message. */
export const MESSAGE_OVERHEAD_TOKENS = 4;

const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/g;
const CODE_FENCE = /```[\s\S]*?(?:```|$)/g;

export function estimateTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  const cjk = text.match(CJK)?.length ?? 0;
  let code = 0;
  for (const block of text.match(CODE_FENCE) ?? []) {
    code += block.length;
  }
  const prose = Math.max(0, text.length - code - cjk);
  return Math.ceil(prose / CHARS_PER_ESTIMATED_TOKEN + code / CHARS_PER_ESTIMATED_CODE_TOKEN + cjk);
}

export function estimateMessagesTokens(messages: readonly ModelMessage[]): number {
  return messages.reduce(
    (total, message) => total + estimateTokens(messageText(message)) + MESSAGE_OVERHEAD_TOKENS,
    0,
  );
}
