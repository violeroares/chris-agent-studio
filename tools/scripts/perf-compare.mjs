/**
 * Summarizes and compares measurement files. Each file is one repetition of the same scenario, as
 * written by perf-proxy.mjs; files written by CAS_PERF_LOG are summarized apart.
 *
 *   node tools/scripts/perf-compare.mjs --before a1.jsonl a2.jsonl --after b1.jsonl b2.jsonl [--perf p1.jsonl]
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const total = (list, key) => list.reduce((sum, entry) => sum + (entry[key] ?? 0), 0);

export function median(values) {
  const sorted = values.filter((value) => value !== null).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The figures of one repetition seen from the server's side. */
export function summarizeRequests(entries) {
  const all = entries.filter((entry) => entry.kind === 'request').sort((a, b) => a.startedAt - b.startedAt);
  // Without both counts a request says nothing about what was read again.
  const counted = all.filter((entry) => entry.promptTokens !== null && entry.cachedTokens !== null);
  const prompt = total(counted, 'promptTokens');
  const cached = total(counted, 'cachedTokens');
  // After a reply with tools offered that simply ends, what follows is the person writing again.
  let waiting = 0;
  let between = 0;
  for (let i = 1; i < all.length; i += 1) {
    const gap = Math.max(0, all[i].startedAt - (all[i - 1].startedAt + all[i - 1].ms));
    if (all[i - 1].tools && all[i - 1].finish === 'stop' && !all[i - 1].toolCalls) waiting += gap;
    else between += gap;
  }
  const model = total(all, 'ms');
  return {
    requests: all.length,
    summaryRequests: all.filter((entry) => !entry.tools).length,
    failedRequests: all.filter((entry) => entry.status !== 200).length,
    requestsWithoutCounts: all.length - counted.length,
    workSeconds: (model + between) / 1000,
    modelSeconds: model / 1000,
    betweenRequestsSeconds: between / 1000,
    waitingForPersonSeconds: waiting / 1000,
    medianFirstTokenMs: median(all.map((entry) => entry.firstTokenMs)),
    promptTokens: prompt,
    newTokens: prompt - cached,
    cachedTokens: cached,
    reusePercent: prompt === 0 ? null : Math.round((cached / prompt) * 1000) / 10,
    outputTokens: total(all, 'completionTokens'),
    promptReadSeconds: total(all, 'promptMs') / 1000,
  };
}

/** The figures of a CAS_PERF_LOG file: what only the engine knows. */
export function summarizeEngine(entries) {
  const of = (kind) => entries.filter((entry) => entry.kind === kind);
  const inferences = of('inference');
  return {
    runs: of('run').length,
    runSeconds: total(of('run'), 'durationMs') / 1000,
    requests: inferences.length + total(of('compaction'), 'requests'),
    prepareSeconds: total(inferences, 'prepareMs') / 1000,
    medianFirstEventMs: median(inferences.map((entry) => entry.firstEventMs)),
    newTokens: total(inferences, 'uncachedInputTokens') + of('compaction').reduce((sum, e) => sum + (e.cachedInputTokens === null || e.inputTokens === null ? 0 : Math.max(0, e.inputTokens - e.cachedInputTokens)), 0),
    cachedTokens: total(inferences, 'cachedInputTokens') + total(of('compaction'), 'cachedInputTokens'),
    brokenPrefixRequests: inferences.filter((entry) => entry.unchangedMessages < entry.previousMessages).length,
    toolCalls: of('tool').length,
    toolSeconds: total(of('tool'), 'executionMs') / 1000,
    compactions: of('compaction').length,
    compactionSeconds: total(of('compaction'), 'durationMs') / 1000,
  };
}

const read = (file) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));

function medians(summaries) {
  if (summaries.length === 0) return {};
  return Object.fromEntries(Object.keys(summaries[0]).map((key) => [key, median(summaries.map((summary) => summary[key]))]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const groups = { before: [], after: [], perf: [] };
  let current = null;
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith('--')) current = groups[argument.slice(2)] ?? null;
    else current?.push(argument);
  }
  if (groups.before.length + groups.after.length + groups.perf.length === 0) {
    console.error('Usage: node tools/scripts/perf-compare.mjs --before a.jsonl … --after b.jsonl … [--perf p.jsonl …]');
    process.exit(1);
  }
  const before = medians(groups.before.map((file) => summarizeRequests(read(file))));
  const after = medians(groups.after.map((file) => summarizeRequests(read(file))));
  const keys = Object.keys(before.requests === undefined ? after : before);
  if (keys.length > 0) console.table(Object.fromEntries(keys.map((key) => [key, { before: before[key] ?? '-', after: after[key] ?? '-' }])));
  for (const file of groups.perf) {
    console.log(`Engine measurements of ${file}`);
    console.table(summarizeEngine(read(file)));
  }
}
