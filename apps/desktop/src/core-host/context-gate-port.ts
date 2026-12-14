import { scopeAllows } from '@cas/core';
import type {
  AgentMessage,
  ContextGatePort,
  ContextGateRequest,
  TextContent,
  ToolCall,
} from '@cas/pi-engine';
import { DomainError, type TranscriptScope } from '@cas/protocol';

/**
 * The conversation-scope gate's decision port (ADR-111, E11.1a / R3.1).
 *
 * The Pi engine correlates each visible message with the `cas-scope` marker
 * that precedes it and hands the request here; this port applies CAS's own
 * scoping rule (`scopeAllows`) and shapes the request: a message gathered under
 * a scope the current one does not grant never travels — its content is replaced
 * by a host note, keeping the call/result structure the provider expects.
 *
 * Revoked turns include user content and attachments. SQLite retains the UI transcript.
 */

/** Stands where an answer is not sent: the shape stays, the content does not. */
export const WITHHELD_ANSWER_TEXT =
  '[Application note: the answer to this request is not included: it may hold information from access that is no longer granted.]';

/** Stands where a tool result belongs to a scope no longer granted. */
export const OMITTED_RESULT_TEXT = 'Omitted by the application: this result belongs to a different scope.';

/** The name a withheld tool call takes, so no tool identity leaks with it. */
const OMITTED_TOOL_NAME = 'omitted_tool';

function textNote(text: string): TextContent {
  return { type: 'text', text };
}

/** Shapes one withheld message: the structure stays, the gathered content goes. */
function withhold(message: AgentMessage): AgentMessage {
  if (message.role === 'assistant') {
    const calls = message.content.filter((part): part is ToolCall => part.type === 'toolCall');
    if (calls.length > 0) {
      // Keep the call/result pairing the provider expects; drop the text and
      // empty the arguments, so neither the tool's identity nor its inputs leak.
      return {
        ...message,
        content: calls.map((call): ToolCall => ({
          id: call.id,
          type: 'toolCall',
          name: OMITTED_TOOL_NAME,
          arguments: {},
        })),
      };
    }
    // A plain answer: it may repeat what the run saw, so it does not travel.
    return { ...message, content: [textNote(WITHHELD_ANSWER_TEXT)] };
  }
  if (message.role === 'toolResult') {
    return {
      role: 'toolResult',
      timestamp: message.timestamp,
      toolCallId: message.toolCallId,
      toolName: OMITTED_TOOL_NAME,
      content: [textNote(OMITTED_RESULT_TEXT)],
      isError: true,
    };
  }
  throw new DomainError('INVALID_REQUEST', 'Unexpected role');
}

/**
 * Builds the gate port. The current scope is the one the newest `cas-scope`
 * marker recorded — the run in force — and every earlier message is measured
 * against it. With no markers there is nothing to gate against (migrated or
 * pre-marker history travels), and a message no marker precedes travels too:
 * there is no recorded scope to withhold it under.
 */
export function buildContextGatePort(current: () => TranscriptScope): ContextGatePort {
  return ({ messages, scopes, messageScopes }: ContextGateRequest) => {
    const now = current();
    return messages.map((message, index) => {
      const stored = scopes[messageScopes[index] ?? -1];
      if (!stored || !stored.toolGroups || !now.toolGroups)
        throw new DomainError('INVALID_REQUEST', 'Unknown message origin');
      if (scopeAllows(stored, now)) return message;
      if (message.role === 'assistant' || message.role === 'toolResult') return withhold(message);
      return { role: 'user' as const, content: WITHHELD_ANSWER_TEXT, timestamp: 0 };
    });
  };
}
