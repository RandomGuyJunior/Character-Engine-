import { performance } from 'node:perf_hooks';
import { Engine } from '../src/engine.js';

/** Intentionally reverse-ordered hierarchy; tests import topological sort. */
const n = Math.min(12000, Math.max(100, Number(process.argv[2] ?? 4000)));
const specs = Array.from({ length: n }, (_, i) => ({
  id: `node${i}`,
  parent: i ? `node${i - 1}` : undefined,
  fields: { value: { type: 'number' as const, value: i } }
})).reverse();
const engine = new Engine({ maxLog: 0 });
const t = performance.now();
engine.addMany(specs);
const elapsedMs = performance.now() - t;
if (engine.read(`node${n - 1}.value`) !== n - 1) {
  throw Error('Incorrect hierarchy');
}
console.log(JSON.stringify({ n, elapsedMs, properties: engine.properties.size }, null, 2));
