# Configurable visual composition (v0.14; introduced v0.13)

**Visuals are data, not built-in game effects.** No magic-circle type, chain type or skill-tree type exists in the new composition API. The engine is unaware of HTML, SVG, CSS, timelines and animation frames. Creators compose whatever interface they want from standard DOM primitives and their own assets.

- [Runtime](../src/visual-composition.ts): validated node graph, value mappings, reusable tracks, timelines, triggers and interaction counters.
- [Browser adapter](../src/visual-dom.ts): builds native HTML/SVG and delegates animation to the Web Animations API.
- The retired browser demonstration page has been removed. The configuration runtime and native DOM adapter remain usable from Character Studio integrations.
- [Legacy visual effects](VISUAL.md): the earlier v0.12 connector/chains/circle/unlock API remains available for compatibility, but is not the recommended architecture for new authoring.

## JSON contract

`CompositionSpec` (version 1) contains:

| Collection | Meaning |
| --- | --- |
| `nodes` | Tree of generic HTML and SVG elements with IDs, attributes, CSS styles and classes |
| `mappings` | Presentation element/field to DOM text, attribute, style or class |
| `tracks` | Reusable native Web Animations keyframes and timing settings |
| `timelines` | Playback groups referencing tracks with relative offsets |
| `triggers` | UI events mapped to play, pause, reverse, cancel, timeline, commands or counters |
| `reducedMotion` | Skip native animations while applying key final display values |

All relationships use stable IDs. Node ID references are checked when loading. Animation tracks never contain JavaScript, functions, event handlers or arbitrary code.

### Example: draw *any* SVG path as a game value increases

```ts
const spec:CompositionSpec={
  version:1,
  nodes:[
    {id:'svg',namespace:'svg',tag:'svg',attributes:{viewBox:'0 0 300 120'}},
    {id:'line',parent:'svg',namespace:'svg',tag:'path',
      attributes:{d:'M 10 110 Q 140 10 290 110',pathLength:'1','stroke-dasharray':'1'},
      styles:{'stroke-dashoffset':'1',stroke:'#ffb45b',fill:'none'}}
  ],
  mappings:[{
    id:'fill',source:{element:'progress'},
    target:{node:'line',kind:'style',name:'stroke-dashoffset'},
    map:{type:'number',from:1,to:0,min:0,max:1}
  }]
};
const view=new DOMComposition(presentation,document.getElementById('sheet')!,spec);
```

The SVG might depict a flowing liquid channel, a magical sigil, a tattoo or a technological circuit. Changing the design is **editing the SVG and configuration**, not editing the engine.

### Example: reusable animation and configurable interaction

```ts
const spec:CompositionSpec={
 version:1,
 nodes:[{id:'seal',namespace:'html',tag:'button',text:'Unlock'}],
 tracks:[{id:'pulse',node:'seal',duration:550,
   keyframes:[{transform:'scale(1)'},{transform:'scale(1.1)'},{transform:'scale(1)'}]}],
 timelines:[{id:'opening',steps:[{track:'pulse',at:0}]}],
 triggers:[{id:'click',node:'seal',event:'click',actions:[
  {kind:'counter',id:'unlock-presses',threshold:4,onComplete:[
   {kind:'timeline',timeline:'opening'},
   {kind:'commands',commands:[{kind:'set',path:'core.unlocked',value:C(true)}]}
  ]}
 ]]}]
};
```

The counter remains independent from the game's authoritative unlocked property. Commands execute as a single Engine transaction and counter progress only commits after success.

## Efficiency and update discipline

1. At construction, the runtime builds direct indexes from Presentation element IDs to their dependent mappings.
2. When an Engine field changes, Presentation notifies the affected subscribed UI elements. The runtime caches the new view and patches **only the changed mapping outputs**.
3. The browser adapter uses `Element.animate()` for animation frames; no per-frame game formula evaluations, JS animation loops or high-frequency subscription updates are needed.
4. Every track plays directly on its target element through the native Web Animations API. Timelines schedule tracks through native animation delays.
5. CSS transforms and opacity are preferable for responsive animation. SVG stroke fill effects may incur painting; profile them on the target hardware instead of assuming every SVG filter is GPU-accelerated.
6. The adapter exposes `dispose()`, removing listeners, cancelling animations and disconnecting from Presentation.
7. Configuration is size-limited and checked for unsafe tags and executable event attributes. This is **defense in depth**, not a complete sanitizer for arbitrary untrusted HTML/CSS assets. Only allow trusted creators to provide arbitrary style values.

## Persistence and extensions

`CompositionRuntime.snapshot()` stores counter values, completed/committed markers and a topology compatibility signature. `restore(snapshot)` validates the entire incoming state before applying it. Saved animations can be restarted by explicit triggers, but the browser's per-frame playback position is not persisted.

The runtime prevents duplicate command execution when a counter is already marked committed, including if the user restores an earlier interaction state **within the same runtime**. This is a UI safety feature and **not** secure authorization; a server or the character Engine must validate actual game unlocks.

The generic runtime supports static node graphs, value-to-target bindings, native keyframes, timelines, mouse/pointer/keyboard triggers and repeated-interaction counters. For current editing capabilities see [Visual Editor](EDITOR.md). Future extensions include parameterized reusable components, reusable parameterized components, declarative state-machine transitions, contextual triggers from game events, visual editor tooling and rendering adapters other than DOM/SVG.

## Verification

- `test/visual-composition.test.ts` checks the generic runtime's subscriptions, configuration validation, native-track instructions, timeline ordering, atomic commands and snapshots.
- The workflow includes TypeScript compilation and browser script syntax checks.
- Actual in-browser end-to-end tests, GPU memory benchmarks and accessibility audits remain outstanding.

Run `npm test` to verify the composition runtime. The old standalone browser demo was retired; no public composition-demo route is exposed.
