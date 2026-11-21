import { Engine, C, P, S, E } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';
import type { EncounterAction, EncounterInput } from '../src/encounter.js';

export function createEncounterDemo() {
  const encounter = new Encounter('ruins');
  for (const [id, hp] of [
    ['mage', 30],
    ['knight', 30],
    ['goblin1', 30],
    ['goblin2', 25]
  ] as const) {
    const engine = new Engine();
    engine.add({
      id: 'stats',
      name: id,
      fields: { hp: { type: 'number', value: hp }, maxHp: { type: 'number', value: 40 } }
    });
    engine.add({ id: 'resistance', fields: { potency: { type: 'number', value: 1 } } });
    engine.add({ id: 'counter', fields: { value: { type: 'number', value: 1 } } });
    encounter.addCharacter(id, engine);
    encounter.join(id.startsWith('goblin') ? 'enemies' : 'allies', id);
  }
  const siphon: EncounterAction = {
    id: 'life_siphon',
    targets: [
      { id: 'victim', group: 'enemies', min: 1, max: 1, excludeSource: true },
      { id: 'recipient', group: 'allies', min: 1, max: 1 }
    ],
    payloadSchema: { amount: 'number', type: 'string', potency: 'number' },
    stages: [
      {
        slot: 'victim',
        group: 'damage',
        effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: E('neg', P('amount')) }]
      },
      {
        slot: 'recipient',
        group: 'healing',
        effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: P('amount') }]
      }
    ]
  };
  const counter: EncounterAction = {
    id: 'counter_strike',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    stages: [
      {
        slot: 'victim',
        group: 'damage',
        effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: E('neg', P('amount')) }]
      }
    ],
    payloadSchema: { amount: 'number' }
  };
  encounter.registerAction(siphon);
  encounter.registerAction(counter);
  const goblin = encounter.actor('goblin1');
  goblin.registerHandler({
    id: 'counter_reaction',
    owner: 'counter',
    target: '@character',
    group: 'damage',
    order: 10,
    effects: [
      {
        kind: 'decision',
        prompt: 'Counterattack the caster?',
        choices: ['yes', 'no'],
        onChoice: {
          yes: [
            {
              kind: 'submit',
              definition: 'counter_strike',
              source: { actor: 'target' },
              target: { actor: 'source' },
              speed: C(8),
              payload: { amount: C(3) }
            }
          ],
          no: []
        }
      }
    ]
  });
  goblin.registerHandler({
    id: 'heat_resistance',
    owner: 'resistance',
    target: '@character',
    group: 'damage',
    order: 20,
    when: E('and', E('eq', P('type'), C('heat')), E('lte', P('potency'), S('potency'))),
    effects: [{ kind: 'payloadSet', key: 'amount', value: E('floor', E('div', P('amount'), C(2))) }]
  });
  return encounter;
}
export const lifeSiphonInput: EncounterInput = {
  definition: 'life_siphon',
  source: 'mage',
  targets: { victim: ['goblin1'], recipient: ['knight'] },
  speed: 5,
  payload: { amount: 10, type: 'heat', potency: 1 }
};

if (typeof process !== 'undefined' && process.argv[1]?.endsWith('encounter-life-siphon.js')) {
  const e = createEncounterDemo(),
    op = e.submit(lifeSiphonInput);
  console.log('Target roles:', op.targets);
  console.log(
    'Before:',
    Object.fromEntries([...e.characters].map(([id, c]) => [id, c.read('stats.hp')]))
  );
  console.log('Resolution:', e.run());
  e.decide(op.id, 'yes');
  console.log('After decision:', e.run());
  console.log(
    'After:',
    Object.fromEntries([...e.characters].map(([id, c]) => [id, c.read('stats.hp')]))
  );
  console.log('History:', e.log);
}
