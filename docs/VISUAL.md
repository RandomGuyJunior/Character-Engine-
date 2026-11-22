# Legacy VisualRuntime — shape-specific effects (v0.12 compatibility)

**Legacy API:** The four special-purpose effects described here are preserved for compatibility. **New designs should use the generic [CompositionRuntime](COMPOSITION.md) and [Visual Editor](EDITOR.md)**, which are configurable with HTML/SVG nodes, native tracks, timelines and triggers. The legacy browser example is a prototype, not a general design framework.

Ajourney's character Engine stores the authoritative game state. `Presentation` owns UI elements, bindings, themes, and tabs. `VisualRuntime` owns **only ephemeral or saved visual-interaction state** and provides small, renderer-independent instructions for animation.

The visual runtime is implemented in [`src/visual.ts`](../src/visual.ts). The standalone browser demo has been retired; its generic runtime concepts remain available for integrations.

## Design contract

- **No calculation per frame.** The visual runtime subscribes to Presentation elements once, caches their most recent `ElementView`, and only recomputes visual targets when a subscribed element changes.
- **No visual objects stored as character Properties.** Each effect has one configuration and a compact animation state.
- **Bounded frame work.** Only transitions and currently visible ambient effects are iterated on animation frames; idle elements are skipped. The browser demo caches path geometry samples when the layout is measured, not every frame.
- **Separate clocks.** The host passes a monotonic timestamp (usually from `requestAnimationFrame`). The Engine does not own frame timers.
- **UI does not unlock abilities merely because an animation completed.** Only an explicitly configured engine command changes game state. Commands execute in one Engine transaction.
- **Reduced motion.** The runtime can switch to immediate visual targets and disable ambient animation, while retaining the same game behavior. The demo also reads the operating system's reduced-motion preference.
- **Saved interaction state is separate from character and layout state.** Saving a game can combine `engine.exportGame()`, `presentation.exportLayout()` and `visual.snapshot()`; restore the authoritative game first, then the presentation and visuals.

## Visual effect definitions

Four effects exist in the initial implementation. All are JSON data, not embedded scripts:

| Effect | Purpose | Data |
| --- | --- | --- |
| `connector` | Engraved link between element IDs with smoothly filling progress | `from`, `to`, `progress`, optional `range`, `duration`, `flowSpeed`, `color` |
| `chains` | Locked overlay whose visibility follows another UI value | `element`, `lockedWhen`, `duration` |
| `circle` | Multi-ring diagram revealed and optionally rotated with progress | `element`, `progress`, `rings`, `spinSpeed`, `duration` |
| `unlock` | Press N times to complete a visual seal and optionally execute game commands | `element`, `presses`, `commands`, `duration` |

`VisualBinding` is `{element:'elementId', field?:'namedBinding'}`. Without `field`, the value comes from the Presentation element's `view.value`; with `field`, from its `view.values[field]`. This preserves arbitrary property/field definitions and does not hardcode Ajourney's Potency or Origin terminology into the engine.

## Example

```ts
import {VisualRuntime} from '../src/visual.js';
import type {VisualSheet} from '../src/visual.js';
import {C} from '../src/engine.js';

const sheet:VisualSheet={
  version:1,
  reducedMotion:false,
  effects:[
    {id:'engraving',type:'connector',
     from:'core',to:'ability',progress:{element:'progress'},
     range:[0,10],duration:850,flowSpeed:0.5},
    {id:'ability-chains',type:'chains',
     element:'ability',lockedWhen:{element:'isLocked'},duration:900},
    {id:'magic-circle',type:'circle',
     element:'core',progress:{element:'progress'},rings:4,spinSpeed:0.1},
    {id:'break-seal',type:'unlock',element:'ability',presses:5,
     commands:[{kind:'set',path:'character.abilityUnlocked',value:C(true)}]}
  ]
};
const visual=new VisualRuntime(presentation,sheet);
// After property changes: visual.sync(currentTimestamp);
// Per frame, render only the effects reported by visual.animated(currentTimestamp).
// To interact: visual.press('break-seal',currentTimestamp).
```

`press` returns `true` only when the unlock threshold has been reached. Attempts to activate a hidden effect return `false`. Failed commands throw and leave the visual touch count unchanged.

## Safeguarding unlock effects

`visual.reset(effectId,time)` restarts the **visual progress** but does not clear the committed-command marker. Completing the same sequence again does **not** dispatch its game commands twice.

`visual.snapshot()` serializes each unlock's touches, completed state, and commit marker. `visual.restore(snapshot,time)` validates all entries before applying them. Restoring an older visual snapshot in the **same runtime** cannot undo a committed marker. The authoritative game save must still be protected against tampering and stale state; a visual snapshot is not a security or authorization boundary for multiplayer games.

## Renderer contract and implementation notes

The visual runtime intentionally does not implement UI widgets, particles, SVG paths or HTML directly. It gives the renderer small records from `visual.view(id,time)`:

- `visible`, `progress`, `target`, `playing`
- Connector endpoints `from`/`to`, and ambient `phase`
- Ring count and rotation phase for circles
- Locked or completed state for overlays and unlocks

The browser demo uses one SVG overlay for its ornament layer, paired with ordinary accessible HTML buttons and range inputs. SVG paths are measured only on layout/resize, then the glow fill is updated using a normalized stroke dash offset. Spark positions interpolate a cached short path table instead of calling `getPointAtLength` each animation frame.

```sh
npm install
npm run web
# The standalone visual demo page was retired; use the runtime API/tests.
```

For high visual-object counts, the host must virtualize hidden tabs and set an ambient animation/frame budget. Avoid hundreds of continuously rotating offscreen glyphs. Renderers may use SVG for static ornament paths, CSS transitions for ordinary UI, and Canvas/WebGL for many particles.

## Testing and current limits

- `test/visual.test.ts`: interpolation, reduced motion, repeated-click unlocking, non-replay, save/restore, disposal and validation.
- `test/visual-performance.test.ts`: hundreds of visual effects do not read Engine values or recalculate character fields during frames; precise dirty notifications.
- The Node tests cover state semantics, not browser pixel rendering. Browser E2E, accessibility audits, device/GPU profiling and deterministic visual screenshots remain to be done.
- Runtime effects currently have four concrete types. This legacy runtime does not have a general timeline sequencer, arbitrary effect composition or customizable layouts; the newer generic composition runtime implements basic configurable timelines and supports generic HTML/SVG elements. Particle emitters, audio cues and comprehensive graphical timeline editing remain future work.
- Visual references need a stable Presentation element ID; dynamic removal/re-addition of referenced elements is not yet handled automatically.
- State is not an anti-cheat mechanism. Game permissions and authoritative unlock rules belong in the character Engine/server.

See [the operation scheduler](OPERATIONS.md) and [requirements matrix](REQUIREMENTS.md).
