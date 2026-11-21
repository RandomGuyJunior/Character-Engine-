declare module 'node:test' {
  export function test(name: string, fn: () => void | Promise<void>): void;
}
declare module 'node:assert' {
  export const strict: {
    equal(a: unknown, b: unknown, msg?: string): void;
    deepEqual(a: unknown, b: unknown, msg?: string): void;
    ok(v: unknown, msg?: string): void;
    throws(f: () => unknown, match?: RegExp): void;
    doesNotThrow(f: () => unknown): void;
    notEqual(a: unknown, b: unknown): void;
  };
}
declare module 'node:perf_hooks' {
  export const performance: { now(): number };
}
declare const process: { memoryUsage(): { heapUsed: number }; argv: string[] };
declare const global: { gc?: () => void };
