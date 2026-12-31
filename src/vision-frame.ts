import { availableParallelism, freemem } from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { parallel } from "./scheduler.ts";
import { backend, closeModels, feature, image, singleFace, subtitles, type Frame } from "./vision-kernel.ts";
import type { VisualOptions } from "./vision.ts";

async function item(frame: Frame, opts: VisualOptions) {
  const { width, height } = frame;
  const [x, y, w, h] = opts.productRegion ?? [0.15, 0.15, 0.7, 0.7];
  const tile = image(frame).extract({
    left: Math.floor(x * width),
    top: Math.floor(y * height),
    width: Math.floor(w * width),
    height: Math.floor(h * height),
  });
  const thumb = await tile.clone().resize(16, 16).greyscale().raw().toBuffer();
  const avg = thumb.reduce((s, v) => s + v, 0) / thumb.length;
  if (thumb.reduce((s, v) => s + Math.abs(v - avg), 0) / thumb.length < 5) return;
  return feature(tile);
}

type Request = { frame: Frame; angle?: string; reference?: boolean };
async function extract({ frame, angle, reference }: Request, opts: VisualOptions) {
  const face = opts.person ? await singleFace(frame, angle) : undefined;
  const product = opts.product ? await item(frame, opts) : undefined;
  const lines = opts.ocr && !reference ? await subtitles(frame, opts.ocrTop ?? 0.68) : [];
  return { face, product, lines };
}
export type Features = Awaited<ReturnType<typeof extract>>;

if (!isMainThread) {
  parentPort!.on("message", async (request: Request) => {
    if (backend !== workerData.backend) throw Error("视觉线程未能加载相同的推理引擎");
    parentPort!.postMessage(await extract(request, workerData.opts));
  });
}

// At most one outstanding frame per worker. Failures during startup and
// between requests must also be visible to the next caller.
function lane(opts: VisualOptions, threads: number) {
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { opts, threads, backend },
  });
  let failure: Error | undefined;
  let pending: PromiseWithResolvers<Features> | undefined;
  worker.on("message", (result: Features) => {
    pending!.resolve(result);
    pending = undefined;
  });
  worker.on("error", (err: Error) => {
    failure = err;
    pending?.reject(err);
  });
  worker.on("exit", () => {
    failure ??= Error("视觉线程意外退出");
    pending?.reject(failure);
  });
  return {
    async run(request: Request) {
      if (failure) throw failure;
      if (pending) throw Error("视觉线程忙");
      pending = Promise.withResolvers<Features>();
      worker.postMessage(request);
      return pending.promise;
    },
    close: () => worker.terminate(),
  };
}

export function framePool(opts: VisualOptions, samples: number) {
  // A second session pays off mainly on sustained inference. Keep a single
  // session for small inputs, constrained machines and low-memory mode.
  const cpus = availableParallelism();
  const concurrent = parallel() && samples >= 10 && cpus >= 10 && freemem() >= 5 * 1024 ** 3;
  const width = !concurrent ? 1 : backend === "native" && cpus >= 14 && opts.product ? 3 : 2;
  const threads = cpus >= 12 && width === 2 ? 3 : 2;
  const workers: ReturnType<typeof lane>[] = [];
  return {
    width,
    run(index: number, request: Request) {
      if (width === 1) return extract(request, opts);
      const worker = (workers[index % width] ??= lane(opts, threads));
      return worker.run(request);
    },
    async close() {
      await Promise.all(workers.map((worker) => worker.close()));
      await closeModels();
    },
  };
}
