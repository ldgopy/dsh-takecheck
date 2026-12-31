// Adapted from ldgopy/dsh-short-drama (Apache-2.0) for sampled frames.
import { createRequire } from "node:module";
import { workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { parallel } from "./scheduler.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import sharp, { type Sharp } from "sharp";
import { models as modelDir } from "./models.ts";
import type { InferenceSession as Session } from "onnxruntime-common";

function nativeRuntime() {
  if (process.env.TAKECHECK_VISION_BACKEND === "wasm") return;
  try {
    return createRequire(import.meta.url)("./ort/native/dist/index.js") as typeof import("onnxruntime-node");
  } catch {
    // The CPU binding can be unavailable on older hosts and other architectures.
    return;
  }
}
const native = nativeRuntime();
export const backend = native ? "native" : "wasm";
const threads = workerData?.threads ?? (parallel() ? Math.min(4, Math.floor(availableParallelism() / 2)) : 1);
const runtime: typeof import("onnxruntime-common") =
  native ?? (await import(new URL("./ort/ort.node.min.mjs", import.meta.url).href));
if (!native) {
  runtime.env.wasm.numThreads = threads;
  runtime.env.wasm.proxy = false;
}
const { InferenceSession, Tensor } = runtime;
const sessions = new Map<string, Promise<Session>>();
function visionModel(name: string) {
  let s = sessions.get(name);
  if (!s) {
    const path = join(modelDir, name + ".onnx");
    // Every session owns a thread pool. Idle models must not spin while
    // another model or a different frame is running.
    s = native
      ? InferenceSession.create(path, {
          executionProviders: ["cpu"],
          intraOpNumThreads: threads,
          interOpNumThreads: 1,
          extra: { session: { "intra_op.allow_spinning": "0" } },
          logSeverityLevel: 3,
        })
      : InferenceSession.create(readFileSync(path), { executionProviders: ["wasm"], logSeverityLevel: 3 });
    sessions.set(name, s);
  }
  return s;
}
export async function closeModels() {
  await Promise.allSettled([...sessions.values()].map(async (s) => (await s).release()));
  sessions.clear();
}
const dictionaries = new Map<string, string[]>();
const mean = [0.485, 0.456, 0.406];
const scale = [0.229, 0.224, 0.225];
const normalized = mean.map((m, c) => Float32Array.from({ length: 256 }, (_, v) => (v / 255 - m) / scale[c]));
const readValues = Float32Array.from({ length: 256 }, (_, v) => v / 127.5 - 1);
export type Frame = { pixels: Buffer; width: number; height: number };
export function image(frame: Frame) {
  return sharp(frame.pixels, { raw: { width: frame.width, height: frame.height, channels: 3 } });
}
async function resize(
  src: Sharp,
  width: number,
  height: number,
  fit: "fill" | "contain" = "fill",
): Promise<Frame> {
  const pixels = await src
    .resize(width, height, { fit })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer();
  return { pixels, width, height };
}
async function infer(name: string, { pixels, width, height }: Frame) {
  const model = await visionModel(name);
  const n = width * height;
  const tensor = new Float32Array(n * 3);
  const bgr = name === "faceDetect" || name.startsWith("tiny");
  for (let c = 0; c < 3; c++) {
    const offset = bgr ? 2 - c : c;
    const values = name.startsWith("face") ? undefined : name.endsWith("Read") ? readValues : normalized[c];
    for (let i = 0; i < n; i++) {
      const value = pixels[3 * i + offset];
      tensor[c * n + i] = values ? values[value] : value;
    }
  }
  const output = await model.run({
    [model.inputNames[0]]: new Tensor("float32", tensor, [1, 3, height, width]),
  });
  return { first: output[model.outputNames[0]], vector: (key: string) => output[key].data as Float32Array };
}
export function cosine(a: Float32Array, b: Float32Array) {
  let aa = 0,
    ab = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    aa += a[i] * a[i];
    ab += a[i] * b[i];
    bb += b[i] * b[i];
  }
  return +(ab / Math.sqrt(aa * bb || 1)).toFixed(3);
}
const canonical = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];
// 以五个关键点求从 112 像素标准脸到源图的相似变换。
function align(frame: Frame, points: number[][]) {
  const center = (xy: number[][], axis: number) => xy.reduce((sum, p) => sum + p[axis], 0) / xy.length;
  const cx = center(canonical, 0),
    cy = center(canonical, 1),
    mx = center(points, 0),
    my = center(points, 1);
  let dot = 0,
    cross = 0,
    norm = 0;
  for (let i = 0; i < 5; i++) {
    const x = canonical[i][0] - cx,
      y = canonical[i][1] - cy;
    dot += x * (points[i][0] - mx) + y * (points[i][1] - my);
    cross += x * (points[i][1] - my) - y * (points[i][0] - mx);
    norm += x * x + y * y;
  }
  const pixels = Buffer.alloc(112 * 112 * 3);
  for (let y = 0; y < 112; y++)
    for (let x = 0; x < 112; x++) {
      const u = Math.round(mx + (dot * (x - cx) - cross * (y - cy)) / norm);
      const v = Math.round(my + (cross * (x - cx) + dot * (y - cy)) / norm);
      if (u < 0 || u >= frame.width || v < 0 || v >= frame.height) continue;
      const pos = (v * frame.width + u) * 3;
      for (let c = 0; c < 3; c++) pixels[(y * 112 + x) * 3 + c] = frame.pixels[pos + c];
    }
  return { pixels, width: 112, height: 112 };
}
export async function singleFace(frame: Frame, referenceAngle?: string) {
  const small = await resize(image(frame), 640, 640, "contain");
  const { vector } = await infer("faceDetect", small);
  const ratio = Math.max(frame.width, frame.height) / 640;
  const candidates: { score: number; points: number[][] }[] = [];
  for (const stride of [8, 16, 32]) {
    const cls = vector("cls_" + stride),
      obj = vector("obj_" + stride),
      kps = vector("kps_" + stride);
    const side = 640 / stride;
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(cls[i] * obj[i]);
      if (score < 0.65) continue;
      const points = Array.from({ length: 5 }, (_, j) => [
        (((i % side) + kps[i * 10 + j * 2]) * stride - 320) * ratio + frame.width / 2,
        ((Math.floor(i / side) + kps[i * 10 + j * 2 + 1]) * stride - 320) * ratio + frame.height / 2,
      ]);
      candidates.push({ score, points });
    }
  }
  let selected: { x: number; y: number; points: number[][] } | undefined;
  for (const { points } of candidates.sort((a, b) => b.score - a.score)) {
    const [x, y] = points[2];
    if (Math.hypot(points[0][0] - points[1][0], points[0][1] - points[1][1]) < 13) continue;
    if (selected) {
      if (Math.hypot(selected.x - x, selected.y - y) < 20 * ratio) continue;
      return; // Multiple faces never produce a reference or a comparison.
    }
    selected = { x, y, points };
  }
  if (!selected) return;
  const { x, y, points } = selected;
  const dx = points[1][0] - points[0][0],
    dy = points[1][1] - points[0][1];
  if (Math.hypot(dx, dy) < 18) return;
  const yaw = ((x - points[0][0]) * dx + (y - points[0][1]) * dy) / (dx * dx + dy * dy) - 0.5;
  const angle = yaw < -0.18 ? "left" : yaw > 0.18 ? "right" : "front";
  if (referenceAngle && angle !== referenceAngle) return;
  const embedding = (await infer("faceMatch", align(frame, points))).first.data as Float32Array;
  return { angle, vector: embedding };
}
export async function feature(input: Sharp) {
  const { first } = await infer("dinoSmall", await resize(input, 224, 224));
  const output = first.data as Float32Array;
  // DINOv2 的首个 token 是整图特征，后面为局部块。
  return output.slice(0, first.dims[2]);
}
async function readLine(crop: Sharp, w: number, h: number, variant: string) {
  const width = Math.max(8, Math.min(960, Math.round((w * 48) / h)));
  const frame = await resize(crop, width, 48);
  const name = variant + "Read";
  const { first } = await infer(name, frame);
  const [, steps, size] = first.dims;
  if (!dictionaries.has(name)) {
    const spec = parse(readFileSync(join(modelDir, name + ".yml"), "utf8"));
    const table = ["", ...spec.PostProcess.character_dict, " "];
    if (table.length !== size) throw Error("OCR 字典与模型不匹配 " + name);
    dictionaries.set(name, table);
  }
  const chars = dictionaries.get(name)!;
  const values = first.data as Float32Array;
  let prev = 0,
    total = 0,
    text = "";
  for (let t = 0; t < steps; t++) {
    const base = t * size;
    let idx = 0;
    for (let i = 1; i < size; i++) if (values[base + i] > values[base + idx]) idx = i;
    if (idx && idx !== prev) {
      text += chars[idx] ?? "�";
      total += values[base + idx];
    }
    prev = idx;
  }
  return { text: text.trim(), confidence: +(total / (text.length || 1)).toFixed(2) };
}
export async function subtitles(frame: Frame, minTop = 0.5) {
  const variant = "tiny";
  const { width, height } = frame;
  const top = Math.floor(height / 64) * 32;
  const area = { pixels: frame.pixels.subarray(top * width * 3), width, height: height - top };
  const mask = (await infer(variant + "Detect", area)).first.data as Float32Array;
  // 按水平行提取下半画面的字幕。
  const rows: { x: number; y: number; right: number; bottom: number }[] = [];
  for (let y = 0; y < area.height; y++) {
    let left = width,
      right = 0,
      count = 0;
    for (let x = 0; x < width; x++)
      if (mask[y * width + x] > 0.32) {
        left = Math.min(left, x);
        right = x;
        count++;
      }
    if (count < 6) continue;
    const last = rows.at(-1);
    if (!last || y - last.bottom > 3) rows.push({ x: left, y, right, bottom: y });
    else {
      last.x = Math.min(last.x, left);
      last.right = Math.max(last.right, right);
      last.bottom = y;
    }
  }
  const result = [];
  for (const row of rows) {
    const h = row.bottom - row.y + 1;
    if (h < 5 || h > 80 || row.right - row.x < 24) continue;
    const margin = Math.ceil(h * 0.6);
    const left = Math.max(0, row.x - margin),
      y = Math.max(0, row.y - margin);
    if ((top + y) / height < minTop) continue;
    const w = Math.min(width, row.right + margin) - left;
    const center = (left + w / 2) / width;
    if (center <= 0.18 || center >= 0.82) continue;
    const size = Math.min(area.height, row.bottom + margin) - y;
    const line = await readLine(
      image(area).extract({ left, top: y, width: w, height: size }),
      w,
      size,
      variant,
    );
    if (line.text.length < 2 || line.confidence < 0.68) continue;
    result.push({ ...line, topRatio: (top + y) / height, center });
  }
  return result;
}
