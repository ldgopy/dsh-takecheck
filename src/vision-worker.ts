import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { round, type Issue } from "./dialogue.ts";
import { ffmpeg, input, run } from "./media.ts";
import { singleFace, cosine, feature, image, closeModels, subtitles, type Frame } from "./vision-kernel.ts";
import type { VisionInput, Evidence } from "./vision.ts";

// One short-lived process owns the inference sessions and reference vectors.
// All paths have been checked before dispatch. Only scores, OCR lines and review findings leave the process.
const { file, info, opts }: VisionInput = JSON.parse(readFileSync(0, "utf8"));
const factor = Math.min(832 / Math.max(info.width, info.height), 1.6);
const dim = (v: number) => Math.max(64, Math.round((v * factor) / 32) * 32);
const width = dim(info.width),
  height = dim(info.height),
  bytes = width * height * 3;
const interval = Math.min(info.duration, Math.max(0.6, info.duration / 180));
const scale = "scale=" + width + ":" + height;
const raw = ["-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"];
const base = ["-nostdin", "-v", "error", "-threads", "2"];
async function* streamFrames() {
  const proc = spawn(
    ffmpeg,
    [
      ...base,
      ...input(file),
      "-an",
      "-vf",
      "fps=1/" + interval + ":round=up," + scale,
      "-frames:v",
      "180",
      ...raw,
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  proc.stderr.on("data", (s) => {
    log = (log + s).slice(-400);
  });
  const done = new Promise<string>((resolve) => {
    proc.once("error", (err) => resolve(err.message));
    proc.once("close", (code) => resolve(code === 0 ? "" : log || "视频抽帧异常"));
  });
  let pixels = Buffer.allocUnsafe(bytes),
    off = 0;
  try {
    for await (const chunk of proc.stdout) {
      let pos = 0;
      while (pos < chunk.length) {
        const n = Math.min(bytes - off, chunk.length - pos);
        chunk.copy(pixels, off, pos, pos + n);
        pos += n;
        off += n;
        if (off === bytes) {
          yield { pixels, width, height };
          off = 0;
          pixels = Buffer.allocUnsafe(bytes);
        }
      }
    }
    const error = await done;
    if (error || off) throw Error(error || "抽帧不完整");
  } finally {
    if (proc.exitCode === null) proc.kill();
  }
}
const counters = () => ({ eligible: 0, skipped: 0, compared: 0 });
const vision: Evidence = {
  samples: 0,
  interval: round(interval),
  ocr: [],
  notices: [],
  scores: [],
  person: opts.person ? counters() : undefined,
  product: opts.product ? counters() : undefined,
};
const issues: Issue[] = [];
const refs: Partial<Record<"person" | "product", Float32Array>> = {};
async function item(frame: Frame) {
  const [x, y, w, h] = opts.productRegion ?? [0.15, 0.15, 0.7, 0.7];
  const crop = {
    left: Math.floor(x * width),
    top: Math.floor(y * height),
    width: Math.floor(w * width),
    height: Math.floor(h * height),
  };
  const tile = image(frame).extract(crop);
  const thumb = await tile.clone().resize(16, 16).greyscale().raw().toBuffer();
  const avg = thumb.reduce((s, v) => s + v, 0) / thumb.length;
  if (thumb.reduce((s, v) => s + Math.abs(v - avg), 0) / thumb.length < 5) return;
  return feature(tile);
}
let faceAngle: string | undefined;
async function person(frame: Frame) {
  const face = await singleFace(frame, faceAngle);
  if (!face) return;
  faceAngle = face.angle;
  return face.vector;
}
// Do not lower the sampling rate. Reuse only byte-for-byte identical consecutive frames.
let previous:
  | {
      pixels: Buffer;
      person?: Float32Array;
      product?: Float32Array;
      lines?: Awaited<ReturnType<typeof subtitles>>;
    }
  | undefined;
async function analyze(frame: Frame, at: number, referenceOnly = false) {
  const repeat = previous?.pixels.equals(frame.pixels);
  const current: NonNullable<typeof previous> = repeat ? previous! : { pixels: frame.pixels };
  previous = current;
  const scores: Evidence["scores"][number] = { at };
  for (const kind of ["person", "product"] as const) {
    const counter = vision[kind];
    if (!counter) continue;
    if (!repeat) current[kind] = kind === "person" ? await person(frame) : await item(frame);
    const vector = current[kind];
    if (!vector) {
      if (referenceOnly)
        throw Error(
          kind === "person"
            ? "参考秒数处需要清晰的单人脸部，请调整参考时间"
            : "参考区域接近纯色，请重新选择商品画面",
        );
      counter.skipped++;
      continue;
    }
    if (!referenceOnly) counter.eligible++;
    const ref = refs[kind];
    if (!ref) {
      refs[kind] = vector;
      counter.referenceAt = at;
      continue;
    }
    if (Math.abs(at - counter.referenceAt!) < 0.05) continue;
    counter.compared++;
    scores[kind] = cosine(ref, vector);
  }
  if (referenceOnly) return;
  vision.scores.push(scores);
  if (!opts.ocr) return;
  const lines = (current.lines ??= await subtitles(frame, opts.ocrTop ?? 0.68));
  if (!lines.length) return;
  const text = lines.map((l) => l.text).join(" ");
  const confidence = Math.min(...lines.map((l) => l.confidence));
  const prev = vision.ocr.at(-1);
  const end = round(Math.min(info.duration, at + interval));
  if (prev && prev.text === text && at - prev.end < interval * 0.5) {
    prev.end = end;
    prev.confidence = Math.max(prev.confidence, confidence);
  } else vision.ocr.push({ text, confidence, start: at, end });
}
function flag(kind: "person" | "product", threshold: number) {
  const counter = vision[kind];
  if (!counter) return;
  if (counter.skipped)
    vision.notices.push(
      (kind === "person" ? "多人、角度不同或无清晰人脸" : "商品区域接近纯色") +
        "，跳过 " +
        counter.skipped +
        " 帧。",
    );
  if (!counter.compared) {
    vision.notices.push((kind === "person" ? "人物" : "商品") + "可比画面不足，请补充清晰镜头。");
    issues.push({ kind: "unreadable", priority: "review", source: kind, start: 0, end: info.duration });
    return;
  }
  let prior: Issue | undefined;
  for (const [idx, sample] of vision.scores.entries()) {
    const score = sample[kind];
    if (score == null || score >= threshold) {
      prior = undefined;
      continue;
    }
    // A single borderline result is often due to blur. Keep it in the evidence only.
    const nearby = [vision.scores[idx - 1], vision.scores[idx + 1]].some((s) => (s?.[kind] ?? 1) < threshold);
    if (!nearby && score > threshold - (kind === "person" ? 0.12 : 0.16)) continue;
    const end = round(Math.min(info.duration, sample.at + interval));
    if (prior && sample.at - prior.end < 0.05) {
      prior.end = end;
      prior.score = Math.min(prior.score!, score);
      continue;
    }
    prior = {
      source: kind,
      kind: kind === "person" ? "faceChange" : "productChange",
      start: sample.at,
      end,
      priority: "review",
      score,
      referenceAt: counter.referenceAt,
    };
    issues.push(prior);
  }
}
try {
  if (opts.referenceAt != null && (opts.person || opts.product)) {
    const { data } = await run(
      ffmpeg,
      [...base, "-ss", String(opts.referenceAt), ...input(file), "-vf", scale, "-frames:v", "1", ...raw],
      AbortSignal.timeout(30000),
      bytes,
    );
    if (data.length !== bytes) throw Error("未能读取参考帧");
    await analyze({ pixels: data, width, height }, opts.referenceAt, true);
  }
  for await (const frame of streamFrames()) {
    await analyze(frame, round(vision.samples++ * interval));
  }
  if (!vision.samples) throw Error("未提取到可用视频帧");
  if (opts.ocr && !vision.ocr.length) {
    vision.notices.push("下半画面未读到稳定字幕。请核实字幕位置、清晰度和显示时长。");
    issues.push({ kind: "unreadable", priority: "review", source: "ocr", start: 0, end: info.duration });
  }
  flag("person", 0.36);
  flag("product", 0.62);
  process.stdout.write(JSON.stringify({ vision, issues }));
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await closeModels();
}
