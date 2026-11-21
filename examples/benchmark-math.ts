import { performance } from 'node:perf_hooks';
import { Engine, C, R, E } from '../src/engine.js';
/** Compare with v0.3 using the same methodology: one long dependency chain. */
const nodes = Math.min(5000, Math.max(100, Number(process.argv[2] ?? 2000)));
const engine = new Engine({ maxLog: 0 });
engine.add({ id: 'source', fields: { value: { type: 'number', value: 1 } } });
engine.add({
  id: 'rounded',
  fields: { value: { type: 'number', formula: E('floor', E('div', R('source.value'), C(100))) } }
});
for (let i = 0; i < nodes; i++) {
  engine.add({
    id: `n${i}`,
    fields: {
      value: { type: 'number', formula: E('add', R(i ? `n${i - 1}.value` : 'rounded.value'), C(1)) }
    }
  });
}
engine.read(`n${nodes - 1}.value`);
const original = engine.eval.bind(engine);
let expressionCalls = 0;
engine.eval = ((...args: Parameters<Engine['eval']>) => {
  expressionCalls++;
  return original(...args);
}) as Engine['eval'];
function run(next: number) {
  expressionCalls = 0;
  const start = performance.now();
  engine.set('source.value', next);
  const result = engine.read(`n${nodes - 1}.value`);
  return {
    result,
    expressionCalls,
    elapsedMs: Math.round((performance.now() - start) * 100) / 100
  };
}
console.log(
  JSON.stringify({ nodes, unchangedIntermediate: run(2), changedIntermediate: run(201) }, null, 2)
);
