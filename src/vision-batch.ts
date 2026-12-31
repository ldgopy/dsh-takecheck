import { fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { Queue } from "./scheduler.ts";
import type { VisionInput } from "./vision.ts";

const worker = join(import.meta.dirname, "vision-worker.js");

function startWorker() {
  const child = fork(worker, [], {
    execArgv: [],
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: process.versions.electron ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env,
  });
  const failed = new AbortController();
  child.on("error", (err) => failed.abort(err));
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => {
      failed.abort(Error("视觉推理进程退出，请检查本机运行环境"));
      resolve();
    });
  });
  return { child, failed, closed };
}

// Loading SFace and DINOv2 costs more than sampling a short clip. Keep one
// isolated process and its worker threads for the whole batch, and drop both
// as soon as a clip fails so a broken session never serves the next one.
export class VisionBatch {
  private readonly queue = new Queue(1);
  private worker?: ReturnType<typeof startWorker>;

  run(data: VisionInput, signal: AbortSignal): Promise<string> {
    return this.queue.run(signal, async () => {
      const { child, failed } = (this.worker ??= startWorker());
      const timeout = AbortSignal.timeout(900000);
      const scope = AbortSignal.any([signal, failed.signal, timeout]);
      try {
        scope.throwIfAborted();
        child.send(data);
        const [reply] = await once(child, "message", { signal: scope });
        if (reply.error) throw Error(reply.error);
        return reply.json as string;
      } catch (error) {
        const reason = scope.aborted ? scope.reason : error;
        await this.close();
        throw reason;
      }
    });
  }

  async close() {
    const worker = this.worker;
    if (!worker) return;
    this.worker = undefined;
    worker.child.kill("SIGKILL");
    await worker.closed;
  }
}
