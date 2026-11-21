import { performance } from 'node:perf_hooks';
import { Encounter } from '../src/encounter.js';
import { Engine, C, P, E } from '../src/engine.js';

const actorCount = 200,
  operationCount = 1600;
const encounter = new Encounter('benchmark', { maxLog: 0 });
const start = performance.now();
for (let i = 0; i < actorCount; i++) {
  const engine = new Engine({ maxLog: 0 });
  engine.add({
    id: 'stats',
    fields: { hp: { type: 'number', value: 5000 }, maxHp: { type: 'number', value: 5000 } }
  });
  encounter.addCharacter(`actor_${i}`, engine);
  encounter.join(i < 100 ? 'allies' : 'enemies', `actor_${i}`);
}
encounter.registerAction({
  id: 'transfer',
  targets: [
    { id: 'victim', group: 'enemies', min: 1, max: 1 },
    { id: 'recipient', group: 'allies', min: 1, max: 1 }
  ],
  stages: [
    {
      slot: 'victim',
      effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: E('neg', P('amount')) }]
    },
    { slot: 'recipient', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: P('amount') }] }
  ],
  payloadSchema: { amount: 'number' }
});
const created = performance.now();
for (let i = 0; i < operationCount; i++) {
  encounter.submit({
    definition: 'transfer',
    source: 'actor_0',
    targets: { victim: [`actor_${100 + (i % 100)}`], recipient: [`actor_${i % 100}`] },
    speed: (i % 7) + 1,
    payload: { amount: 1 }
  });
}
const submitted = performance.now();
const snapshot = encounter.exportSession(),
  bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
const result = encounter.run(100000);
const done = performance.now();
if (result.status !== 'idle') {
  throw Error(`Encounter benchmark failed: ${result.status} ${result.error ?? ''}`);
}
let allies = 0,
  enemies = 0;
for (let i = 0; i < actorCount; i++) {
  const hp = Number(encounter.actor(`actor_${i}`).read('stats.hp'));
  if (i < 100) {
    allies += hp;
  } else {
    enemies += hp;
  }
}
if (allies !== 500000 + operationCount || enemies !== 500000 - operationCount) {
  throw Error('Benchmark value mismatch');
}
console.log(
  JSON.stringify(
    {
      actorCount,
      operationCount,
      characterConstructionMs: +(created - start).toFixed(2),
      queueSetupMs: +(submitted - created).toFixed(2),
      resolutionMs: +(done - submitted).toFixed(2),
      serializedSessionBytes: bytes,
      remainingOperations: encounter.operations.size,
      valuesCorrect: true
    },
    null,
    2
  )
);
