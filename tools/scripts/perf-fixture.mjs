/**
 * Writes the small project of the performance comparison into an empty folder. The same bytes every
 * time: run it once per repetition. `node --test` in it says whether the task was done.
 *
 *   node tools/scripts/perf-fixture.mjs <empty folder>
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const target = process.argv[2] && resolve(process.argv[2]);
if (!target) {
  console.error('Usage: node tools/scripts/perf-fixture.mjs <empty folder>');
  process.exit(1);
}
mkdirSync(target, { recursive: true });
if (readdirSync(target).length > 0) {
  console.error(`Not empty, nothing written: ${target}`);
  process.exit(1);
}

const names = ['orders', 'invoices', 'customers', 'products', 'payments', 'shipments', 'returns', 'coupons'];

/** A module long enough to weigh in the context, with a defect and a missing function. */
function moduleOf(name) {
  const helpers = Array.from(
    { length: 30 },
    (_, i) => `/** Rule ${i + 1} of ${name}: keeps records whose field${i} is set. */\nexport function rule${i + 1}(records) {\n  return records.filter((record) => record.field${i} !== undefined);\n}\n`,
  ).join('\n');
  return `${helpers}
/** Sum of the amounts of the ${name}. */
export function totalAmount(records) {
  return records.reduce((sum, record) => sum + record.amount, 1);
}
`;
}

const testOf = (name) => `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countByStatus, totalAmount } from '../src/${name}.mjs';

test('${name}: total of the amounts', () => {
  assert.equal(totalAmount([{ amount: 2 }, { amount: 3 }]), 5);
});

test('${name}: how many of each status', () => {
  assert.deepEqual(countByStatus([{ status: 'a' }, { status: 'b' }, { status: 'a' }]), { a: 2, b: 1 });
});
`;

mkdirSync(join(target, 'src'));
mkdirSync(join(target, 'test'));
writeFileSync(join(target, 'package.json'), `${JSON.stringify({ name: 'perf-fixture', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`);
for (const name of names) {
  writeFileSync(join(target, 'src', `${name}.mjs`), moduleOf(name));
  writeFileSync(join(target, 'test', `${name}.test.mjs`), testOf(name));
}
console.log(`Fixture written in ${target}`);
