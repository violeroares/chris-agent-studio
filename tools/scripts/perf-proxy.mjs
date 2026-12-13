/**
 * Measuring proxy between CAS and a local OpenAI-compatible server. It forwards everything as it
 * is and writes one JSON line per completion with counts and times only: never text, headers or
 * paths of the person. It measures any build of CAS the same way.
 *
 *   node tools/scripts/perf-proxy.mjs --out run.jsonl [--port 8099] [--upstream http://127.0.0.1:8080]
 */
import { appendFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { pathToFileURL } from 'node:url';

const number = (value) => (typeof value === 'number' ? value : null);

/** Reads a completion reply, streamed or whole, keeping only figures. */
export function createMeter(startedAt, now = Date.now) {
  const seen = { firstTokenMs: null, promptTokens: null, cachedTokens: null, completionTokens: null, promptMs: null, predictedMs: null, finish: null, toolCalls: false };
  let rest = '';
  const read = (data) => {
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      return;
    }
    const choice = payload.choices?.[0];
    const delta = choice?.delta ?? choice?.message;
    if (seen.firstTokenMs === null && (delta?.content || delta?.reasoning_content || delta?.reasoning || delta?.tool_calls)) {
      seen.firstTokenMs = now() - startedAt;
    }
    if (delta?.tool_calls) seen.toolCalls = true;
    if (choice?.finish_reason) seen.finish = choice.finish_reason;
    if (payload.usage) {
      seen.promptTokens = number(payload.usage.prompt_tokens);
      seen.completionTokens = number(payload.usage.completion_tokens);
      seen.cachedTokens = number(payload.usage.prompt_tokens_details?.cached_tokens);
    }
    if (payload.timings) {
      seen.promptMs = number(payload.timings.prompt_ms);
      seen.predictedMs = number(payload.timings.predicted_ms);
    }
  };
  return {
    push(chunk) {
      rest += chunk;
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const line of lines) if (line.startsWith('data:')) read(line.slice(5).trim());
    },
    end() {
      // A reply that was not a stream is one document.
      if (rest.trim().startsWith('{')) read(rest);
      else if (rest.startsWith('data:')) read(rest.slice(5).trim());
      return seen;
    },
  };
}

export function createProxy({ upstream, record }) {
  const target = new URL(upstream);
  return createServer((incoming, outgoing) => {
    const startedAt = Date.now();
    const measured = incoming.method === 'POST' && incoming.url.endsWith('/chat/completions');
    const meter = measured ? createMeter(startedAt) : null;
    const body = [];
    const forwarded = httpRequest(
      { hostname: target.hostname, port: target.port, path: incoming.url, method: incoming.method, headers: { ...incoming.headers, host: target.host, 'accept-encoding': 'identity' } },
      (reply) => {
        outgoing.writeHead(reply.statusCode, reply.headers);
        reply.on('data', (chunk) => {
          meter?.push(chunk.toString('utf8'));
          outgoing.write(chunk);
        });
        reply.on('end', () => {
          outgoing.end();
          done(reply.statusCode);
        });
      },
    );
    let finished = false;
    function done(status) {
      if (meter === null || finished) return;
      finished = true;
      let tools = false;
      let messages = null;
      try {
        const sent = JSON.parse(Buffer.concat(body).toString('utf8'));
        tools = Array.isArray(sent.tools) && sent.tools.length > 0;
        messages = Array.isArray(sent.messages) ? sent.messages.length : null;
      } catch {
        // Not measurable; the figures of the reply still count.
      }
      record({ kind: 'request', startedAt, ms: Date.now() - startedAt, status, tools, messages, ...meter.end() });
    }
    // Stopping in CAS has to stop the server too.
    outgoing.on('close', () => {
      if (!outgoing.writableFinished) {
        forwarded.destroy();
        done(0);
      }
    });
    forwarded.on('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
      done(502);
    });
    incoming.on('data', (chunk) => {
      if (measured) body.push(chunk);
      forwarded.write(chunk);
    });
    incoming.on('end', () => forwarded.end());
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at > 0 ? process.argv[at + 1] : fallback;
  };
  const out = option('out');
  if (!out) {
    console.error('Usage: node tools/scripts/perf-proxy.mjs --out run.jsonl [--port 8099] [--upstream http://127.0.0.1:8080]');
    process.exit(1);
  }
  const port = Number(option('port', '8099'));
  const upstream = option('upstream', 'http://127.0.0.1:8080');
  let count = 0;
  createProxy({
    upstream,
    record: (entry) => {
      appendFileSync(out, `${JSON.stringify(entry)}\n`);
      console.log(`#${++count} ${entry.ms} ms · prompt ${entry.promptTokens} · cached ${entry.cachedTokens} · output ${entry.completionTokens}`);
    },
  }).listen(port, '127.0.0.1', () => console.log(`Measuring proxy on http://127.0.0.1:${port}/v1 -> ${upstream}. Records in ${out}`));
}
