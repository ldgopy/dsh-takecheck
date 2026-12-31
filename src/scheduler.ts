import { availableParallelism, freemem } from "node:os";

// One host may serve several chats and uploads. Never multiply an independent
// per-batch concurrency limit by the number of clients. Free memory is read per
// batch so a host that started under pressure recovers once memory is released.
export function parallel() {
  return (
    process.env.TAKECHECK_CONCURRENCY !== "1" && availableParallelism() >= 6 && freemem() >= 3 * 1024 ** 3
  );
}
export function batchWidth() {
  return parallel() ? 2 : 1;
}

export class Queue {
  private pending = new Set<() => void>();
  private available: number;
  private capacity: number;
  constructor(width: number) {
    if (!Number.isInteger(width) || width < 1) throw Error("Invalid concurrency");
    this.capacity = this.available = width;
  }
  // `available` always equals the capacity minus the slots in use, so a batch
  // that is already running can be narrowed or widened without leaking a slot.
  // Narrowing may leave `available` negative until the running tasks finish.
  resize(width: number) {
    if (!Number.isInteger(width) || width < 1) throw Error("Invalid concurrency");
    this.available += width - this.capacity;
    this.capacity = width;
    this.drain();
  }
  private drain() {
    while (this.available > 0 && this.pending.size) {
      const next = this.pending.values().next().value!;
      this.pending.delete(next);
      this.available--;
      next();
    }
  }
  private acquire(signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.available > 0) {
      this.available--;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const cancel = () => {
        this.pending.delete(start);
        reject(signal.reason);
      };
      const start = () => {
        signal.removeEventListener("abort", cancel);
        resolve();
      };
      this.pending.add(start);
      signal.addEventListener("abort", cancel, { once: true });
    });
  }
  async run<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    await this.acquire(signal);
    try {
      signal.throwIfAborted();
      return await task();
    } finally {
      this.available++;
      this.drain();
    }
  }
}
export const clipQueue = new Queue(batchWidth());
export const visionQueue = new Queue(1);

// Preserve input order. On first failure, abort siblings and wait for process
// cleanup before the caller can remove its temporary video or start a retry.
export async function together<T extends readonly unknown[]>(
  signal: AbortSignal,
  tasks: { [K in keyof T]: (s: AbortSignal) => Promise<T[K]> },
): Promise<T> {
  signal.throwIfAborted();
  if (!parallel()) {
    const results: unknown[] = [];
    for (const task of tasks) {
      signal.throwIfAborted();
      results.push(await task(signal));
    }
    return results as unknown as T;
  }
  const scope = new AbortController();
  const child = AbortSignal.any([signal, scope.signal]);
  const running = tasks.map(async (task) => {
    child.throwIfAborted();
    return task(child);
  });
  try {
    return (await Promise.all(running)) as unknown as T;
  } catch (error) {
    scope.abort(error);
    await Promise.allSettled(running);
    throw error;
  }
}
