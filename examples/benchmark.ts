import { performance } from 'node:perf_hooks';
import { Engine, C, R, E } from '../src/engine.js';
import { Presentation } from '../src/presentation.js';
import type { PropertySpec, SheetSpec, Theme } from '../src/index.js';

const round = (x: number) => Math.round(x * 100) / 100;
const time = (fn: () => void) => {
  const start = performance.now();
  fn();
  return round(performance.now() - start);
};
const e = new Engine({ maxLog: 0 });
const size = Math.min(12000, Math.max(1000, Number(process.argv[2] ?? 4000)));
const specs: PropertySpec[] = [];
for (let i = 0; i < size; i++) {
  specs.push({
    id: `stat_${i}`,
    metadata: { category: i % 5 === 0 ? 'armor' : 'attribute', index: i },
    fields: { value: { type: 'number', value: i } }
  });
}
const loading = time(() => e.addMany(specs));
const selectors = time(() => {
  for (let i = 0; i < 1000; i++) {
    e.select({ where: { category: 'armor' } });
  }
});
const target = e.read('stat_0.value');
const mutations = time(() => {
  for (let i = 0; i < 1000; i++) {
    e.set('stat_0.value', i);
  }
});
let renders = 0;
const sheet: SheetSpec = {
  id: 'bench',
  tabs: [{ id: 'main', title: 'Stats', elements: [] }],
  elements: []
};
for (let i = 0; i < Math.min(size, 500); i++) {
  const id = `visual_${i}`;
  sheet.tabs[0].elements.push(id);
  sheet.elements.push({ id, type: 'stat', bind: { property: `stat_${i}`, field: 'value' } });
}
const theme: Theme = {
  id: 'light',
  tokens: { surface: '#eee' },
  components: { stat: { background: 'var(--surface)' } }
};
const uiInit = time(() => {
  const p = new Presentation(e, sheet, theme);
  for (const el of sheet.elements) {
    p.subscribe(el.id, () => {
      renders++;
    });
  }
  for (let i = 0; i < 500; i++) {
    e.set('stat_0.value', i + 2000);
  }
  p.dispose();
});
const bytes = process.memoryUsage().heapUsed;
console.log(
  JSON.stringify(
    {
      propertyCount: size,
      observedUIElements: sheet.elements.length,
      metricsMs: {
        construct: loading,
        oneThousandIndexedQueries: selectors,
        oneThousandIsolatedMutations: mutations,
        uiInitAndFiveHundredUpdates: uiInit
      },
      uiNotifications: renders,
      heapUsedMiB: round(bytes / 1024 / 1024),
      sourceBeforeMutations: target
    },
    null,
    2
  )
);
