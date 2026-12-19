import { fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { Queue } from "./scheduler.ts";
import type { Segment } from "./dialogue.ts";

export const speech = join(import.meta.dirname, "speech.js");

function startWorker() {
  const child = fork(speech, [], {
    execArgv: [],
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: process.versions.electron ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env,
  });
  const failed = new AbortController();
  child.on("error", (err) => failed.abort(err));
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => {
      failed.abort(Error("语音识别进程退出，请检查本机运行环境"));
      resolve();
    });
  });
  return { child, failed, closed };
}

// Short takes spend more time loading SenseVoice than decoding. Share one
// isolated recognizer for the batch, without retaining it between batches.
export class SpeechBatch {
  private readonly queue = new Queue(1);
  private worker?: ReturnType<typeof startWorker>;

  run(file: string, signal: AbortSignal): Promise<Segment[]> {
    return this.queue.run(signal, async () => {
      const { child, failed } = (this.worker ??= startWorker());
      const timeout = AbortSignal.timeout(600000);
      const scope = AbortSignal.any([signal, failed.signal, timeout]);
      try {
        scope.throwIfAborted();
        child.send(file);
        const [reply] = await once(child, "message", { signal: scope });
        if (reply.error) throw Error(reply.error);
        return JSON.parse(reply.json);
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
