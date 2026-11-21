/** Deterministic synthetic character scenario, deliberately independent of licensed game data. */
import { Engine, C, R, E, P } from '../src/engine.js';
import { Presentation, type Theme, type SheetSpec } from '../src/presentation.js';
import type { PropertySpec } from '../src/types.js';

const theme: Theme = {
  id: 'light',
  tokens: { surface: '#f5f5f5', text: '#111' },
  components: { stat: { background: 'surface' } }
};
export function buildRpgScenario(items = 900, abilities = 200) {
  const e = new Engine({ maxLog: 12 });
  const specs: PropertySpec[] = [];
  const statNames = ['might', 'deftness', 'endurance', 'intellect', 'will', 'spirit'];
  for (let i = 0; i < 6; i++) {
    specs.push({
      id: statNames[i],
      fields: {
        value: { type: 'number', value: 10 + i * 2 },
        modifier: {
          type: 'number',
          formula: E('floor', E('div', E('sub', { self: 'value' }, C(10)), C(2)))
        }
      }
    });
  }
  specs.push({
    id: 'defender',
    fields: { hp: { type: 'number', value: 1000 }, maxHp: { type: 'number', value: 1000 } }
  });
  specs.push({ id: 'aura', fields: { bonus: { type: 'number', value: 2 } } });
  specs.push({ id: 'stats', fields: { hits: { type: 'number', value: 0 } } });
  for (let i = 0; i < items; i++) {
    specs.push({
      id: `item_${i}`,
      name: `Sword ${i}`,
      metadata: { category: 'item', kind: 'weapon' },
      fields: {
        equipped: { type: 'boolean', value: i < 20 },
        container: { type: 'string', value: i < 20 ? 'hand' : 'backpack' },
        damage: { type: 'number', value: 2 + (i % 5) },
        weight: { type: 'number', value: 1 + (i % 3) }
      }
    });
  }
  for (let i = 0; i < abilities; i++) {
    specs.push({
      id: `ability_${i}`,
      name: `Technique ${i}`,
      metadata: { category: 'ability' },
      fields: {
        rank: { type: 'number', value: i % 4 },
        power: {
          type: 'number',
          formula: E('add', R(`${statNames[i % 6]}.modifier`), { self: 'rank' }, C(1))
        }
      }
    });
  }
  const begin = performance.now();
  e.addMany(specs);
  e.addModifier({
    id: 'weapon_aura',
    source: 'aura',
    selector: { where: { category: 'item' }, fields: { equipped: true } },
    field: 'damage',
    mode: 'add',
    amount: R('aura.bonus')
  });
  e.registerEvent({
    id: 'ten_hits',
    triggers: [{ kind: 'field', path: 'defender.hp', test: 'decreased' }],
    policy: { kind: 'everyN', n: 10 },
    actions: [{ kind: 'add', path: 'stats.hits', value: C(1) }]
  });
  e.registerOperationDefinition({
    id: 'ember_bolt',
    triggers: [],
    payloadSchema: { amount: 'number', path: 'string' },
    apply: [{ kind: 'fieldAdd', path: P('path'), value: E('neg', P('amount')) }]
  });
  const layout: SheetSpec = {
    id: 'rpg',
    tabs: [
      { id: 'overview', title: 'Overview', elements: ['hp', 'equipped', 'strong'] as string[] }
    ],
    elements: [
      {
        id: 'hp',
        type: 'resource',
        bind: { property: 'defender', field: 'hp' },
        bindings: { maximum: { property: 'defender', field: 'maxHp' } }
      },
      {
        id: 'equipped',
        type: 'collection',
        selector: { where: { category: 'item' }, fields: { equipped: true } }
      },
      {
        id: 'strong',
        type: 'text',
        text: 'Strong!',
        visibleWhen: {
          kind: 'field',
          bind: { property: 'might', field: 'value' },
          op: 'gte',
          value: 14
        }
      }
    ]
  };
  // The sheet is separate from the character tree; the caller owns its lifecycle.
  const p = new Presentation(e, layout, theme);
  return {
    engine: e,
    presentation: p,
    constructionMs: performance.now() - begin,
    items,
    abilities
  };
}

export function runScenario(items = 900, abilities = 200, operations = 400) {
  const { engine: e, presentation: p, constructionMs } = buildRpgScenario(items, abilities);
  const indexed = performance.now();
  for (let i = 0; i < Math.min(items, 100); i++) {
    e.set(`item_${i}.equipped`, i % 2 === 0);
    e.select({ where: { category: 'item' }, fields: { equipped: true } });
  }
  const indexingMs = performance.now() - indexed;
  const queued = performance.now();
  for (let i = 0; i < operations; i++) {
    e.submit({
      definition: 'ember_bolt',
      source: 'attacker',
      target: 'defender',
      speed: i % 11,
      payload: { amount: 1, path: 'defender.hp' }
    });
  }
  const queuedMs = performance.now() - queued;
  const resolution = performance.now();
  const first = e.run(Math.floor(operations / 2));
  if (first.status !== 'limit') {
    throw Error(`Expected partial execution; got ${first.status}`);
  }
  const saved = e.exportGame();
  p.dispose();
  const restored = Engine.fromGame(JSON.parse(JSON.stringify(saved)));
  const status = restored.run(operations * 5 + 20);
  if (status.status !== 'idle') {
    throw Error(`Expected completed operation queue; got ${status.status}`);
  }
  if (restored.read('defender.hp') !== 1000 - operations) {
    throw Error('Damage resolution mismatch');
  }
  if (restored.read('stats.hits') !== Math.floor(operations / 10)) {
    throw Error('Event-count recovery mismatch');
  }
  const resolutionMs = performance.now() - resolution;
  return {
    properties: e.properties.size,
    items,
    abilities,
    operations,
    constructionMs,
    indexingMs,
    queuedMs,
    resolutionMs,
    finalHealth: restored.read('defender.hp'),
    hitEvents: restored.read('stats.hits'),
    savedKilobytes: Math.round(JSON.stringify(saved).length / 1024)
  };
}

if (process.argv[1]?.endsWith('stress-rpg.js')) {
  console.log(JSON.stringify(runScenario(), null, 2));
}
