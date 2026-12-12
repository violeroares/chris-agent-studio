import { DomainError } from '@cas/protocol';

/**
 * A connection that drops while a reply is being read reaches the core as the transport raised it,
 * untyped: it is named, so that it can be tried again. Anything else is returned as it came.
 */
export function transportFailure(error: unknown): unknown {
  if (!(error instanceof Error) || error instanceof DomainError) return error;
  const codeOf = (value: unknown): unknown =>
    typeof value === 'object' && value !== null && 'code' in value ? value.code : undefined;
  const code = codeOf(error) ?? codeOf(error.cause);
  if (code === 'UND_ERR_BODY_TIMEOUT') return new DomainError('TIMEOUT', 'the provider stopped answering');
  const lost = ['ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET'];
  return (error instanceof TypeError && error.message === 'terminated') || (typeof code === 'string' && lost.includes(code))
    ? new DomainError('CONNECTIVITY', 'connection to the provider failed')
    : error;
}
