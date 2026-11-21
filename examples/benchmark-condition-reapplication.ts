import { performance } from 'node:perf_hooks';
import { Engine } from '../src/engine.js';

/** Benchmarks indexed same-instance renewals without exercising browser frames. */
const instances = 3000,
  renewals = 12000;
const engine = new Engine();
engine.registerCondition({
  id: 'aura',
  contributions: [],
  duration: { event: 'round', ticks: 3 },
  reapply: 'refresh'
});
const start = performance.now();
for (let i = 0; i < instances; i++) {
  engine.applyCondition({
    id: 'aura-' + i,
    definition: 'aura',
    source: 'caster'
  });
}
const populated = performance.now();
const revision = engine.revision;
for (let i = 0; i < renewals; i++) {
  engine.applyCondition({
    id: 'aura-' + (i % instances),
    definition: 'aura',
    source: 'caster'
  });
}
const renewed = performance.now();
if (engine.revision !== revision) {
  throw Error('Renewal caused unintended character value changes');
}
if (engine.merging.getCondition('aura-0')?.remaining !== 3) {
  throw Error('Wrong timer after renewal');
}
const snapshot = engine.merging.snapshot();
if (snapshot.conditions.length !== instances || snapshot.contributions.length !== 0) {
  throw Error('Renewal duplicated condition instances or contributions');
}
console.log(
  JSON.stringify(
    {
      instances,
      renewals,
      createMs: +(populated - start).toFixed(2),
      renewMs: +(renewed - populated).toFixed(2),
      meanRenewUs: +(((renewed - populated) / renewals) * 1000).toFixed(2),
      characterRevisionChanged: false
    },
    null,
    2
  )
);
