import { describe, expect, it } from 'vitest';
import { CREDENTIAL_TRANSPORT_MESSAGE, DomainError } from '@cas/protocol';
import { AnthropicProvider } from './anthropic.fixture';
import { OpenAICompatibleProvider } from './openai-compatible.fixture';
import { OpenAIProvider } from './openai.fixture';
import { assertCredentialTransport } from './security';

const INSECURE = 'http://10.0.0.5:8080/v1';

describe('assertCredentialTransport', () => {
  it('never restricts unauthenticated adapters', () => {
    expect(() => assertCredentialTransport(INSECURE, false)).not.toThrow();
  });

  it('allows credentials on HTTPS anywhere', () => {
    expect(() => assertCredentialTransport('https://api.example.com/v1', true)).not.toThrow();
  });

  it('allows credentials on plaintext loopback (local engines such as Basalt)', () => {
    expect(() => assertCredentialTransport('http://127.0.0.1:8080/v1', true)).not.toThrow();
    expect(() => assertCredentialTransport('http://localhost:11434', true)).not.toThrow();
  });

  it('rejects credentials on plaintext non-loopback with a typed safe error', () => {
    try {
      assertCredentialTransport('http://api.example.com/v1', true);
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      const domain = error as DomainError;
      expect(domain.code).toBe('PERMISSION_DENIED');
      expect(domain.retryable).toBe(false);
      expect(domain.message).toBe(CREDENTIAL_TRANSPORT_MESSAGE);
    }
  });

  it('rejects malformed base URLs when a credential is present', () => {
    expect(() => assertCredentialTransport('garbage', true)).toThrow(DomainError);
  });
});

describe('adapter construction guards (R1-UX.1 audit P1)', () => {
  it('OpenAICompatibleProvider refuses a key over plaintext non-loopback', () => {
    expect(() => new OpenAICompatibleProvider({ baseUrl: INSECURE, apiKey: 'sk-fake' })).toThrow(
      DomainError,
    );
    expect(() => new OpenAICompatibleProvider({ baseUrl: INSECURE })).not.toThrow();
    expect(() =>
      new OpenAICompatibleProvider({ baseUrl: 'http://127.0.0.1:8080/v1', apiKey: 'sk-fake' }),
    ).not.toThrow();
    expect(() =>
      new OpenAICompatibleProvider({ baseUrl: 'https://api.example.com/v1', apiKey: 'sk-fake' }),
    ).not.toThrow();
  });

  it('AnthropicProvider refuses a key over plaintext non-loopback (x-api-key header)', () => {
    expect(() => new AnthropicProvider({ baseUrl: INSECURE, apiKey: 'sk-fake' })).toThrow(
      DomainError,
    );
    expect(() =>
      new AnthropicProvider({ baseUrl: 'https://api.anthropic.com/v1', apiKey: 'sk-fake' }),
    ).not.toThrow();
  });

  it('OpenAIProvider refuses a key over plaintext non-loopback', () => {
    expect(() => new OpenAIProvider({ baseUrl: INSECURE, apiKey: 'sk-fake' })).toThrow(DomainError);
    expect(() =>
      new OpenAIProvider({ baseUrl: 'http://127.0.0.1:9090/v1', apiKey: 'sk-fake' }),
    ).not.toThrow();
  });

  it('the thrown error carries the safe CAS message', () => {
    try {
      new OpenAICompatibleProvider({ baseUrl: INSECURE, apiKey: 'sk-fake' });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect((error as DomainError).message).toBe(CREDENTIAL_TRANSPORT_MESSAGE);
    }
  });
});