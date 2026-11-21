/** Reproducible operation-heap experiment. The comparison heap is the previous
 * linear-search implementation, retained here only as a benchmark baseline.
 * Times are synthetic and do not establish Encounter p95/p99 latency. */
import { performance } from 'node:perf_hooks';
import { BinaryHeap } from '../src/heap.js';

type Entry = { id: number; speed: number; sequence: number };
const above = (a: Entry, b: Entry) =>
  a.speed > b.speed || (a.speed === b.speed && a.sequence < b.sequence);

/** Old heap behavior for an apples-to-apples cancellation/revision comparison. */
class ScanHeap {
  private a: Entry[] = [];
  get size() {
    return this.a.length;
  }
  push(value: Entry) {
    const a = this.a;
    let i = a.length;
    a.push(value);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!above(value, a[p])) {
        break;
      }
      a[i] = a[p];
      i = p;
    }
    a[i] = value;
  }
  pop(): Entry | undefined {
    const a = this.a;
    if (!a.length) {
      return undefined;
    }
    const first = a[0],
      last = a.pop()!;
    if (a.length) {
      let i = 0;
      while (true) {
        const l = i * 2 + 1,
          r = l + 1;
        if (l >= a.length) {
          break;
        }
        let best = l;
        if (r < a.length && above(a[r], a[l])) {
          best = r;
        }
        if (!above(a[best], last)) {
          break;
        }
        a[i] = a[best];
        i = best;
      }
      a[i] = last;
    }
    return first;
  }
  remove(value: Entry) {
    const a = this.a,
      index = a.indexOf(value);
    if (index < 0) {
      return false;
    }
    const last = a.pop()!;
    if (index === a.length) {
      return true;
    }
    let i = index;
    if (i > 0 && above(last, a[(i - 1) >> 1])) {
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (!above(last, a[p])) {
          break;
        }
        a[i] = a[p];
        i = p;
      }
      a[i] = last;
    } else {
      while (true) {
        const l = i * 2 + 1,
          r = l + 1;
        if (l >= a.length) {
          break;
        }
        let best = l;
        if (r < a.length && above(a[r], a[l])) {
          best = r;
        }
        if (!above(a[best], last)) {
          break;
        }
        a[i] = a[best];
        i = best;
      }
      a[i] = last;
    }
    return true;
  }
}
let seed = 0x5eeda777;
const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
const n = 8000,
  revisions = 12000;
const speeds = Array.from({ length: n }, () => (next() % 41) - 20);
const targets = Array.from({ length: revisions }, () => next() % n);
const changes = Array.from({ length: revisions }, () => (next() % 41) - 20);
const measure = (kind: 'scan' | 'indexed') => {
  const entries = Array.from({ length: n }, (_, id) => ({ id, sequence: id, speed: speeds[id] }));
  const heap = kind === 'scan' ? new ScanHeap() : new BinaryHeap<Entry>(above);
  const started = performance.now();
  for (const e of entries) {
    heap.push(e);
  }
  const submitted = performance.now();
  for (let i = 0; i < revisions; i++) {
    const e = entries[targets[i]];
    if (!heap.remove(e)) {
      throw Error('Missing queued entry ' + i);
    }
    e.speed = changes[i];
    heap.push(e);
  }
  const revised = performance.now();
  let checksum = 0,
    previous: Entry | undefined;
  for (let i = 0; i < n; i++) {
    const entry = heap.pop();
    if (!entry) {
      throw Error('Missing drained entry');
    }
    if (previous && above(entry, previous)) {
      throw Error('Queue order regression');
    }
    checksum = (checksum * 31 + entry.id) | 0;
    previous = entry;
  }
  if (heap.size) {
    throw Error('Queue leak');
  }
  return {
    insertMs: submitted - started,
    revisionMs: revised - submitted,
    drainMs: performance.now() - revised,
    checksum
  };
};
const runs = 5,
  results = { scan: [] as number[], indexed: [] as number[] };
for (let i = 0; i < runs; i++) {
  const scan = measure('scan'),
    indexed = measure('indexed');
  if (scan.checksum !== indexed.checksum) {
    throw Error('Index changes scheduling order');
  }
  results.scan.push(scan.revisionMs);
  results.indexed.push(indexed.revisionMs);
}
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log(
  JSON.stringify({
    workload: { entries: n, priorityRevisions: revisions, runs },
    scanMedianRevisionMs: +median(results.scan).toFixed(3),
    indexedMedianRevisionMs: +median(results.indexed).toFixed(3),
    speedup: +(median(results.scan) / median(results.indexed)).toFixed(2)
  })
);
