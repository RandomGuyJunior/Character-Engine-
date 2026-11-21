import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine } from '../src/engine.js';
import { buildRpgScenario, runScenario } from '../examples/stress-rpg.js';

test('deterministic synthetic RPG scenario: inventory, abilities, events, operations and save/restore', () => {
  const result = runScenario(120, 60, 100);
  assert.equal(result.properties, 189);
  assert.equal(result.finalHealth, 900);
  assert.equal(result.hitEvents, 10);
});

test('realistic character UI collections use equipped bool regardless of property hierarchy', () => {
  const { engine: e, presentation: p } = buildRpgScenario(80, 30);
  const revision = e.revision;
  assert.equal(p.view('equipped').members?.length, 20);
  e.set('item_0.equipped', false);
  assert.equal(p.view('equipped').members?.length, 19);
  e.move('item_1', 'defender');
  assert.equal(p.view('equipped').members?.length, 19);
  assert.equal(e.read('item_1.damage'), 5);
  assert.ok(e.revision > revision);
  p.dispose();
});

test('complete game snapshot and independently-exported sheet can be reattached', () => {
  const { engine: e, presentation: p } = buildRpgScenario(20, 10);
  const layout = p.exportLayout();
  const game = JSON.parse(JSON.stringify(e.exportGame()));
  p.dispose();
  const restored = Engine.fromGame(game);
  assert.equal(restored.read('might.modifier'), 0);
  assert.equal(restored.read('ability_0.power'), 1);
  assert.equal(layout.id, 'rpg');
});
