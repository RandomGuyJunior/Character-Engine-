import { performance } from 'node:perf_hooks';
import { Engine } from '../src/engine.js';

/** Reproducible field-specific dirty-bucket microbenchmark. */
const n = Math.min(12000, Math.max(100, Number(process.argv[2] ?? 2500)));
const engine = new Engine({ maxLog: 0 });
for (let i = 0; i < n; i++) {
  engine.add({
    id: `item${i}`,
    fields: {
      equipped: { type: 'boolean', value: i === 0 },
      weight: { type: 'number', value: 0 }
    }
  });
}
const equipped = { where: {}, fields: { equipped: true } };
engine.select(equipped);
engine.select({ where: {}, fields: { weight: 0 } });
const t = performance.now();
for (let i = 0; i < n; i++) {
  engine.set(`item${i}.weight`, i + 1);
  const result = engine.select(equipped);
  if (result.length !== 1 || result[0] !== 'item0') {
    throw Error('Incorrect indexed selection');
  }
}
const elapsedMs = performance.now() - t;
console.log(
  JSON.stringify(
    { n, updates: n, queries: n, elapsedMs, operationsPerSecond: (n / elapsedMs) * 1000 },
    null,
    2
  )
);
