/** Browser adapter for generic visual compositions.
 * Uses CSS/SVG + the native Web Animations API. No JavaScript frame loop.
 */
import type { Presentation } from './presentation.js';
import {
  CompositionRuntime,
  type CompositionSpec,
  type CompositionHost,
  type VisualTrack,
  type RenderPatch,
  type VisualTrigger
} from './visual-composition.js';

const svgNamespace = 'http://www.w3.org/2000/svg';
const safeName = /^(?:--[a-zA-Z0-9_-]+|[a-zA-Z][a-zA-Z0-9-]*)$/;
const safeCss = (value: string) =>
  !/(?:url\s*\(|expression\s*\(|@import|javascript\s*:)/i.test(value);
const safeAttr = (name: string, value: string) =>
  !/^on/i.test(name) &&
  !/^(?:href|src|srcdoc|innerhtml|outerhtml|style)$/i.test(name) &&
  /^[a-zA-Z_:][a-zA-Z0-9_:.-]*$/.test(name) &&
  safeCss(value);

/** Native animations are driven by the browser compositor where supported.
 * The character Engine is not referenced from any animation callback.
 */
export class DOMComposition implements CompositionHost {
  readonly runtime: CompositionRuntime;
  readonly elements = new Map<string, Element>();
  private readonly animations = new Map<string, Animation>();
  private readonly listeners: Array<() => void> = [];
  private disposed = false;
  constructor(
    readonly presentation: Presentation,
    readonly root: HTMLElement | SVGElement,
    readonly spec: CompositionSpec
  ) {
    // Validate the whole declarative composition before touching the DOM.
    const buffered: RenderPatch[] = [];
    const validationHost: CompositionHost = {
      patch: change => buffered.push(change),
      play: () => {},
      control: () => {}
    };
    const runtime = new CompositionRuntime(presentation, spec, validationHost);
    try {
      for (const node of runtime.nodes.values()) {
        const el =
          node.namespace === 'svg'
            ? document.createElementNS(svgNamespace, node.tag)
            : document.createElement(node.tag);
        el.setAttribute('data-visual-id', node.id);
        if (node.text !== undefined) {
          el.textContent = node.text;
        }
        for (const className of node.classes ?? []) {
          if (!/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(className)) {
            throw Error('Unsafe visual class');
          }
          el.classList.add(className);
        }
        for (const [key, value] of Object.entries(node.attributes ?? {})) {
          if (!safeAttr(key, value)) {
            throw Error('Unsafe visual attribute ' + key);
          }
          el.setAttribute(key, value);
        }
        for (const [key, value] of Object.entries(node.styles ?? {})) {
          if (!safeName.test(key) || !safeCss(value)) {
            throw Error('Unsafe visual style');
          }
          (el as HTMLElement).style.setProperty(key, value);
        }
        this.elements.set(node.id, el);
      }
      for (const node of runtime.nodes.values()) {
        const target = this.elements.get(node.id)!;
        const container = node.parent ? this.elements.get(node.parent)! : root;
        container.appendChild(target);
      }
      for (const patch of buffered) {
        this.patch(patch);
      }
      for (const trigger of runtime.triggers.values()) {
        const element = this.elements.get(trigger.node)!;
        const listener = (event: Event) => {
          if (
            trigger.event === 'keydown' &&
            trigger.key &&
            (event as KeyboardEvent).key !== trigger.key
          ) {
            return;
          }
          this.runtime.dispatch(trigger.node, trigger.event, (event as KeyboardEvent).key);
        };
        element.addEventListener(trigger.event, listener);
        this.listeners.push(() => element.removeEventListener(trigger.event, listener));
      }
      // Replace validation-only host without duplicating Presentation subscriptions.
      // The runtime host is a forwarding reference, so its methods now target this adapter.
      validationHost.patch = patch => this.patch(patch);
      validationHost.play = (track, delay) => this.play(track, delay);
      validationHost.control = (track, control) => this.control(track, control);
      this.runtime = runtime;
    } catch (error) {
      runtime.dispose();
      for (const undo of this.listeners) {
        undo();
      }
      for (const el of this.elements.values()) {
        el.remove();
      }
      this.elements.clear();
      throw error;
    }
  }
  patch(change: RenderPatch): void {
    if (this.disposed) {
      return;
    }
    const element = this.elements.get(change.target.node);
    if (!element) {
      return;
    }
    const { kind, name } = change.target,
      value = change.value;
    switch (kind) {
      case 'text':
        element.textContent = value;
        break;
      case 'attribute':
        if (!name || !safeAttr(name, value)) {
          throw Error('Unsafe bound visual attribute');
        }
        if (value === '') {
          element.removeAttribute(name);
        } else {
          element.setAttribute(name, value);
        }
        break;
      case 'style':
        if (!name || !safeName.test(name) || !safeCss(value)) {
          throw Error('Unsafe bound visual style');
        }
        (element as HTMLElement).style.setProperty(name, value);
        break;
      case 'class':
        if (!name || !/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(name)) {
          throw Error('Unsafe bound visual class');
        }
        element.classList.toggle(name, value !== '' && value !== 'false' && value !== '0');
        break;
    }
  }
  play(track: VisualTrack, delay: number): void {
    if (this.disposed) {
      return;
    }
    const node = this.elements.get(track.node);
    if (!node) {
      return;
    }
    this.animations.get(track.id)?.cancel();
    if (this.spec.reducedMotion) {
      const final = track.keyframes.at(-1);
      if (final) {
        for (const [key, value] of Object.entries(final)) {
          if (key === 'opacity' || key === 'transform' || key === 'filter') {
            (node as HTMLElement).style.setProperty(key, String(value));
          }
        }
      }
      return;
    }
    const animation = node.animate(track.keyframes as Keyframe[], {
      duration: track.duration,
      delay: delay + (track.delay ?? 0),
      iterations: track.iterations === 'infinite' ? Infinity : (track.iterations ?? 1),
      easing: track.easing ?? 'linear',
      direction: track.direction ?? 'normal',
      fill: track.fill ?? 'both',
      composite: track.composite ?? 'replace'
    });
    this.animations.set(track.id, animation);
  }
  control(track: string, operation: 'pause' | 'reverse' | 'cancel'): void {
    const animation = this.animations.get(track);
    if (!animation) {
      return;
    }
    if (operation === 'pause') {
      animation.pause();
    } else if (operation === 'reverse') {
      animation.reverse();
    } else {
      animation.cancel();
      this.animations.delete(track);
    }
  }
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const remove of this.listeners) {
      remove();
    }
    for (const animation of this.animations.values()) {
      animation.cancel();
    }
    this.animations.clear();
    this.runtime.dispose();
    for (const node of this.elements.values()) {
      node.remove();
    }
    this.elements.clear();
  }
}
