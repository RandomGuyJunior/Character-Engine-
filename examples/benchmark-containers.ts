import { performance } from 'node:perf_hooks';
import { Engine, C, R, E } from '../src/engine.js';
import { ContainerRuntime } from '../src/containers.js';
import type { PropertySpec } from '../src/types.js';

/** Reproducible single-process microbenchmark, not a target-device guarantee. */
const count = 5000,
  moves = 1000;
const engine = new Engine();
const properties: PropertySpec[] = [
  {
    id: 'root',
    fields: {
      mass: { type: 'number' as const, value: 0 },
      capacity: { type: 'number' as const, value: 1000000 }
    }
  },
  { id: 'left', parent: 'root', fields: { mass: { type: 'number' as const, value: 1 } } },
  { id: 'right', parent: 'root', fields: { mass: { type: 'number' as const, value: 1 } } },
  ...Array.from({ length: count }, (_, i) => ({
    id: 'item' + i,
    parent: 'left',
    fields: { mass: { type: 'number' as const, value: 1 } }
  }))
];
const start = performance.now();
engine.addMany(properties);
const loaded = performance.now();
const containers = new ContainerRuntime(engine, {
  version: 1,
  aggregates: [{ id: 'load', sourceField: 'mass' }],
  constraints: [
    {
      id: 'capacity',
      container: 'root',
      phase: 'state',
      allowWhen: E('lte', R('proposed.load'), R('container.capacity'))
    }
  ]
});
const constructed = performance.now();
const original = engine.read.bind(engine);
let engineReads = 0;
engine.read = ((path: string) => {
  engineReads++;
  return original(path);
}) as Engine['read'];
for (let i = 0; i < moves; i++) {
  engine.move('item' + i, 'right');
}
const transferred = performance.now();
if (containers.total('root', 'load') !== count + 2) {
  throw Error('Root aggregate changed during internal transfers');
}
if (containers.total('left', 'load') !== count - moves + 1) {
  throw Error('Left aggregate mismatch');
}
if (containers.total('right', 'load') !== moves + 1) {
  throw Error('Right aggregate mismatch');
}
console.log(
  JSON.stringify(
    {
      items: count,
      moves,
      engineBuildMs: +(loaded - start).toFixed(2),
      aggregateBuildMs: +(constructed - loaded).toFixed(2),
      moveMs: +(transferred - constructed).toFixed(2),
      avgMoveUs: +(((transferred - constructed) / moves) * 1000).toFixed(2),
      engineReadsDuringMoves: engineReads
    },
    null,
    2
  )
);
containers.dispose();
