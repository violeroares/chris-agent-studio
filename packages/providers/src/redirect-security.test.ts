import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nodeFetch, type ProviderFetch, type ProviderFetchInit } from './http';
import { OpenAICompatibleProvider } from './openai-compatible.fixture';

/**
 * R1-UX.1 audit P1: "Probar con claves ficticias que una redirección entre
 * dos orígenes simulados nunca recibe la clave" — two real local HTTP
 * servers (different ports = different origins) exercise the authenticated
 * redirect block end to end through nodeFetch.
 */

const FAKE_KEY = 'sk-fake-redirect-key-9999';

let originA: Server;
let originB: Server;
let urlA = '';
let urlB = '';
let bPaths: string[] = [];
let bAuthHeaders: (string | undefined)[] = [];
let aAuthHeaders: (string | undefined)[] = [];

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve(address.port);
    });
  });
}

beforeAll(async () => {
  originA = createServer((request, response) => {
    aAuthHeaders.push(request.headers['authorization']);
    if (request.url === '/models') {
      response.writeHead(302, { location: `${urlB}/models` });
      response.end();
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end('{}');
  });
  originB = createServer((request, response) => {
    bPaths.push(request.url ?? '');
    bAuthHeaders.push(request.headers['authorization']);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ data: [{ id: 'remote-model' }] }));
  });
  const portA = await listen(originA);
  const portB = await listen(originB);
  urlA = `http://127.0.0.1:${String(portA)}`;
  urlB = `http://127.0.0.1:${String(portB)}`;
});

afterAll(async () => {
  await Promise.all([
    new Promise<void>((resolve) => {
      originA.close(() => resolve());
    }),
    new Promise<void>((resolve) => {
      originB.close(() => resolve());
    }),
  ]);
});

/** Wraps nodeFetch and records the redirect policy each request carries. */
function recordingFetch(): { fetchImpl: ProviderFetch; redirects: (string | undefined)[] } {
  const redirects: (string | undefined)[] = [];
  const fetchImpl: ProviderFetch = (url: string, init: ProviderFetchInit) => {
    redirects.push(init.redirect);
    return nodeFetch(url, init);
  };
  return { fetchImpl, redirects };
}

function reset(): void {
  bPaths = [];
  bAuthHeaders = [];
  aAuthHeaders = [];
}

describe('authenticated transport blocks redirects between origins (R1-UX.1 audit P1)', () => {
  it('never lets a 3xx carry the credential header to the other origin', async () => {
    reset();
    const { fetchImpl, redirects } = recordingFetch();
    const provider = new OpenAICompatibleProvider({
      baseUrl: urlA,
      apiKey: FAKE_KEY,
      fetchImpl,
    });
    // Origin A answers 302 → origin B; redirect:'error' must stop the request.
    await expect(provider.listModels(new AbortController().signal)).rejects.toMatchObject({
      code: 'CONNECTIVITY',
    });
    expect(redirects).toEqual(['error']);
    // The key reached the configured origin only.
    expect(aAuthHeaders).toEqual([`Bearer ${FAKE_KEY}`]);
    // The second origin was never contacted and never saw the key.
    expect(bPaths).toHaveLength(0);
    expect(bAuthHeaders).toHaveLength(0);
  });

  it('unauthenticated transport keeps following redirects (policy is credential-scoped)', async () => {
    reset();
    const { fetchImpl, redirects } = recordingFetch();
    const provider = new OpenAICompatibleProvider({ baseUrl: urlA, fetchImpl });
    const models = await provider.listModels(new AbortController().signal);
    expect(models.map((model) => model.id)).toEqual(['remote-model']);
    expect(redirects).toEqual([undefined]);
    expect(bPaths).toEqual(['/models']);
    expect(bAuthHeaders).toEqual([undefined]);
  });
});