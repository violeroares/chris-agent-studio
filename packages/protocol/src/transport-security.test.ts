import { describe, expect, it } from 'vitest';
import {
  CREDENTIAL_TRANSPORT_MESSAGE,
  isLoopbackHostname,
  isSecureEndpoint,
  parseHttpUrl,
} from './transport-security';

describe('isLoopbackHostname', () => {
  it('accepts localhost and ::1 in both bracket forms', () => {
    expect(isLoopbackHostname('localhost')).toBe(true);
    expect(isLoopbackHostname('LOCALHOST')).toBe(true);
    expect(isLoopbackHostname('::1')).toBe(true);
    expect(isLoopbackHostname('[::1]')).toBe(true);
  });

  it('accepts the whole 127.0.0.0/8 range', () => {
    expect(isLoopbackHostname('127.0.0.1')).toBe(true);
    expect(isLoopbackHostname('127.34.56.78')).toBe(true);
  });

  it('rejects other private, link-local and public hosts', () => {
    expect(isLoopbackHostname('10.0.0.1')).toBe(false);
    expect(isLoopbackHostname('192.168.1.5')).toBe(false);
    expect(isLoopbackHostname('172.16.0.1')).toBe(false);
    expect(isLoopbackHostname('0.0.0.0')).toBe(false);
    expect(isLoopbackHostname('128.0.0.1')).toBe(false);
    expect(isLoopbackHostname('example.com')).toBe(false);
    expect(isLoopbackHostname('fe80::1')).toBe(false);
  });
});

describe('parseHttpUrl', () => {
  it('parses absolute http(s) URLs', () => {
    expect(parseHttpUrl('http://127.0.0.1:8080/v1')?.hostname).toBe('127.0.0.1');
    expect(parseHttpUrl('https://api.example.com/v1')?.protocol).toBe('https:');
  });

  it('rejects malformed and non-HTTP schemes', () => {
    expect(parseHttpUrl('not a url')).toBeNull();
    expect(parseHttpUrl('file:///c:/temp')).toBeNull();
    expect(parseHttpUrl('ftp://example.com')).toBeNull();
    expect(parseHttpUrl('')).toBeNull();
  });
});

describe('isSecureEndpoint (R1-UX.1 audit P1 policy)', () => {
  it('allows HTTPS anywhere', () => {
    expect(isSecureEndpoint('https://api.example.com/v1')).toBe(true);
    expect(isSecureEndpoint('https://10.0.0.5:8443')).toBe(true);
  });

  it('allows plaintext HTTP on loopback only (local engines such as Basalt)', () => {
    expect(isSecureEndpoint('http://127.0.0.1:8080/v1')).toBe(true);
    expect(isSecureEndpoint('http://localhost:11434')).toBe(true);
    expect(isSecureEndpoint('http://[::1]:9090/v1')).toBe(true);
  });

  it('rejects plaintext HTTP on non-loopback endpoints', () => {
    expect(isSecureEndpoint('http://10.0.0.5:8080/v1')).toBe(false);
    expect(isSecureEndpoint('http://192.168.1.5:8080/v1')).toBe(false);
    expect(isSecureEndpoint('http://api.example.com/v1')).toBe(false);
  });

  it('rejects malformed URLs', () => {
    expect(isSecureEndpoint('')).toBe(false);
    expect(isSecureEndpoint('garbage')).toBe(false);
  });
});

describe('CREDENTIAL_TRANSPORT_MESSAGE', () => {
  it('is a safe CAS-generated sentence without remote material', () => {
    expect(CREDENTIAL_TRANSPORT_MESSAGE).toBe(
      'credentials require an HTTPS endpoint outside loopback',
    );
  });
});