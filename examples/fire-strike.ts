import { Engine, C, P, S, E } from '../src/engine.js';
import type { OperationDefinition, HandlerSpec, SheetSpec, Theme } from '../src/index.js';
import { Presentation } from '../src/presentation.js';

export const light: Theme = {
  id: 'light',
  tokens: { surface: '#f3f4f6', text: '#222222', muted: '#667085', accent: '#1e85bd' },
  components: {
    stat: { background: 'var(--surface)', color: 'var(--text)' },
    resource: { background: 'var(--surface)', color: 'var(--text)' },
    text: { color: 'var(--text)' }
  },
  styles: { primary: { radius: 10, padding: 12 } },
  animations: { flash: { duration: 200, effect: 'opacity' } }
};
export const dark: Theme = {
  ...light,
  id: 'dark',
  tokens: { surface: '#292c35', text: '#f5f5f5', muted: '#afb1bb', accent: '#80caff' }
};
export const sheet: SheetSpec = {
  id: 'ajourney-character',
  version: 1,
  tabs: [
    {
      id: 'overview',
      title: 'Overview',
      elements: ['healthBar', 'equippedWeapon', 'might', 'deftness', 'warning']
    },
    { id: 'combat', title: 'Combat', elements: ['healthNumber', 'resistance', 'extraInfo'] },
    { id: 'inventory', title: 'Inventory', elements: ['handContainer', 'backpackContainer'] }
  ],
  elements: [
    {
      id: 'healthBar',
      type: 'resource',
      text: 'Health',
      bind: { property: 'defender', field: 'hp' },
      bindings: { maximum: { property: 'defender', field: 'maxHp' } },
      style: 'primary',
      icon: 'heart',
      animation: 'flash'
    },
    {
      id: 'healthNumber',
      type: 'stat',
      text: 'Health.current',
      bind: { property: 'defender', field: 'hp' }
    },
    {
      id: 'equippedWeapon',
      type: 'stat',
      text: 'Equipped weapon damage',
      bind: { via: { property: 'equipment', field: 'weapon' }, field: 'damage' }
    },
    {
      id: 'might',
      type: 'stat',
      text: 'Might',
      bind: { property: 'might', field: 'value' },
      order: 1
    },
    {
      id: 'deftness',
      type: 'stat',
      text: 'Deftness',
      bind: { property: 'deftness', field: 'value' },
      order: 2
    },
    {
      id: 'warning',
      type: 'text',
      text: 'Low Health!',
      visibleWhen: {
        kind: 'field',
        bind: { property: 'defender', field: 'hp' },
        op: 'lt',
        value: 20
      }
    },
    {
      id: 'resistance',
      type: 'section',
      text: 'Heat Resistance',
      children: ['extraInfo'],
      expanded: false
    },
    {
      id: 'extraInfo',
      type: 'text',
      textTemplate: 'Potency {potency} resistance',
      bindings: { potency: { property: 'heatResistance', field: 'potency' } }
    },
    {
      id: 'handContainer',
      type: 'collection',
      text: 'Hand',
      selector: { where: { category: 'item' }, fields: { container: 'hand' } },
      props: { container: 'hand' }
    },
    {
      id: 'backpackContainer',
      type: 'collection',
      text: 'Backpack',
      selector: { where: { category: 'item' }, fields: { container: 'backpack' } },
      props: { container: 'backpack' }
    }
  ]
};

export function createDemo() {
  const engine = new Engine({ retainCompletedOperations: true });
  engine.addMany([
    { id: 'attacker', fields: { hp: { type: 'number', value: 30 } } },
    {
      id: 'defender',
      fields: { hp: { type: 'number', value: 30 }, maxHp: { type: 'number', value: 30 } }
    },
    { id: 'heatResistance', fields: { potency: { type: 'number', value: 1 } } },
    { id: 'counter', fields: { value: { type: 'number', value: 1 } } },
    { id: 'afterCounter', fields: { times: { type: 'number', value: 0 } } },
    { id: 'equipment', fields: { weapon: { type: 'string', value: 'ironSword' } } },
    {
      id: 'ironSword',
      name: 'Iron Sword',
      metadata: { category: 'item', icon: '⚔️' },
      fields: {
        damage: { type: 'number', value: 6 },
        container: { type: 'string', value: 'hand' },
        equipped: { type: 'boolean', value: true }
      }
    },
    {
      id: 'steelSword',
      name: 'Steel Sword',
      metadata: { category: 'item', icon: '🗡️' },
      fields: {
        damage: { type: 'number', value: 9 },
        container: { type: 'string', value: 'backpack' },
        equipped: { type: 'boolean', value: false }
      }
    },
    { id: 'might', fields: { value: { type: 'number', value: 12 } } },
    { id: 'deftness', fields: { value: { type: 'number', value: 10 } } }
  ]);
  const fire: OperationDefinition = {
    id: 'fire_strike',
    triggers: [{ on: 'target', group: 'damage' }],
    apply: [{ kind: 'fieldAdd', path: P('hpPath'), value: E('neg', P('amount')) }]
  };
  const counter: OperationDefinition = {
    id: 'counter_strike',
    triggers: [{ on: 'target', group: 'damage' }],
    apply: [{ kind: 'fieldAdd', path: P('hpPath'), value: E('neg', P('amount')) }]
  };
  engine.registerOperationDefinition(fire);
  engine.registerOperationDefinition(counter);
  const handler: HandlerSpec = {
    id: 'counter_reaction',
    owner: 'counter',
    target: 'defender',
    group: 'damage',
    order: 10,
    effects: [
      {
        kind: 'decision',
        prompt: 'Use Counter Strike?',
        choices: ['yes', 'no'],
        onChoice: {
          yes: [
            {
              kind: 'submit',
              definition: 'counter_strike',
              source: { actor: 'target' },
              target: { actor: 'source' },
              speed: C(8),
              payload: {
                amount: C(3),
                hpPath: P('attackerHpPath'),
                type: C('physical'),
                potency: C(1)
              }
            }
          ],
          no: []
        }
      }
    ]
  };
  engine.registerHandler(handler);
  engine.registerHandler({
    id: 'heat_resistance',
    owner: 'heatResistance',
    target: 'defender',
    group: 'damage',
    order: 20,
    when: E('and', E('eq', P('type'), C('heat')), E('lte', P('potency'), S('potency'))),
    effects: [{ kind: 'payloadSet', key: 'amount', value: E('floor', E('div', P('amount'), C(2))) }]
  });
  engine.registerHandler({
    id: 'third_handler',
    owner: 'afterCounter',
    target: 'defender',
    group: 'damage',
    order: 30,
    effects: [{ kind: 'fieldAdd', path: C('afterCounter.times'), value: C(1) }]
  });
  const presentation = new Presentation(engine, sheet, light);
  return { engine, presentation };
}

if (typeof process !== 'undefined' && process.argv[1]?.endsWith('fire-strike.js')) {
  const { engine, presentation } = createDemo();
  const op = engine.submit({
    definition: 'fire_strike',
    source: 'attacker',
    target: 'defender',
    speed: 5,
    payload: {
      type: 'heat',
      potency: 1,
      amount: 10,
      hpPath: 'defender.hp',
      attackerHpPath: 'attacker.hp'
    }
  });
  console.log('Initial:', {
    attacker: engine.read('attacker.hp'),
    defender: engine.read('defender.hp')
  });
  console.log('Run:', engine.run());
  engine.decide(op.id, 'yes');
  console.log('Resume:', engine.run());
  console.log('Final:', {
    attacker: engine.read('attacker.hp'),
    defender: engine.read('defender.hp'),
    resumedHandler: engine.read('afterCounter.times')
  });
  console.log('Execution history:', engine.log);
  console.log('UI health:', presentation.view('healthBar'));
  presentation.dispose();
}
