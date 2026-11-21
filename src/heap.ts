/** Binary max-heap for unique operation instances.
 * An identity-to-position index makes cancellation and priority revision O(log n)
 * rather than scanning the entire operation queue. */
export class BinaryHeap<T> {
  private a: T[] = [];
  private readonly positions = new Map<T, number>();
  constructor(private readonly above: (a: T, b: T) => boolean) {}
  get size() {
    return this.a.length;
  }
  peek(): T | undefined {
    return this.a[0];
  }
  private place(index: number, value: T): void {
    this.a[index] = value;
    this.positions.set(value, index);
  }
  private repair(index: number, value: T): void {
    const a = this.a;
    if (index > 0 && this.above(value, a[(index - 1) >> 1])) {
      let i = index;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (!this.above(value, a[parent])) {
          break;
        }
        this.place(i, a[parent]);
        i = parent;
      }
      this.place(i, value);
    } else {
      let i = index;
      while (true) {
        const left = i * 2 + 1,
          right = left + 1;
        if (left >= a.length) {
          break;
        }
        let best = left;
        if (right < a.length && this.above(a[right], a[left])) {
          best = right;
        }
        if (!this.above(a[best], value)) {
          break;
        }
        this.place(i, a[best]);
        i = best;
      }
      this.place(i, value);
    }
  }
  push(value: T): void {
    if (this.positions.has(value)) {
      throw Error('Duplicate operation heap entry');
    }
    const index = this.a.length;
    this.a.push(value);
    this.repair(index, value);
  }
  pop(): T | undefined {
    const a = this.a;
    if (!a.length) {
      return undefined;
    }
    const first = a[0],
      last = a.pop()!;
    this.positions.delete(first);
    if (a.length) {
      this.repair(0, last);
    }
    return first;
  }
  remove(value: T): boolean {
    const index = this.positions.get(value);
    if (index === undefined) {
      return false;
    }
    const last = this.a.pop()!;
    this.positions.delete(value);
    if (index < this.a.length) {
      this.repair(index, last);
    }
    return true;
  }
  clear(): void {
    this.a.length = 0;
    this.positions.clear();
  }
}
