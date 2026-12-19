import { best } from "./ranking.ts";
export { best, priority } from "./ranking.ts";
import { clipQueue, together, visionQueue } from "./scheduler.ts";
import { readFileSync } from "node:fs";
import { join, basename, extname } from "node:path";
import { visualOptions, visualReview, resources, matchOCR, validateVisual } from "./vision.ts";
import { readDrama, mapShot, type Sidecars } from "./drama.ts";
import { draft } from "./retakes.ts";
import { z } from "zod";
import { differences, parseSrt, type Segment } from "./dialogue.ts";
import { probe, run, scan, ffmpeg, ffprobe } from "./media.ts";
import { ensureModels, present, modelBytes } from "./models.ts";

const speech = join(import.meta.dirname, "speech.js");
export const example = join(import.meta.dirname, "..", "examples");
export const version = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"))
  .version as string;
export const filePattern = /\.(mp4|m4v|mov|webm|mkv|avi|flv)$/i;
export const options = z.strictObject({
  ...visualOptions,
  script: z.string().trim().max(12000).optional(),
  names: z.array(z.string().trim().min(1).max(32)).max(32).optional(),
  speech: z.boolean().optional(),
});
export type Options = z.infer<typeof options>;
export type Clip = { file: string; srt?: string; label?: string; drama?: Sidecars };
export async function diagnostics(signal: AbortSignal) {
  async function available(exe: string, args: string[]) {
    try {
      await run(exe, args, signal, 512000, 15000);
      return true;
    } catch {
      signal.throwIfAborted();
      return false;
    }
  }
  const [video, probe, native] = await Promise.all([
    available(ffmpeg, ["-version"]),
    available(ffprobe, ["-version"]),
    available(process.execPath, [speech, "--check"]),
  ]);
  return {
    version,
    mediaReady: video && probe,
    speechEngine: native,
    modelsPresent: present(),
    groups: resources(),
    modelBytes,
  };
}
export function demo() {
  const text = (name: string) => readFileSync(join(example, name), "utf8").trim();
  return {
    options: { script: text("script.txt"), speech: false },
    clips: ["take-a", "take-b"].map((name) => ({
      file: join(example, name + ".mp4"),
      srt: text(name + ".srt"),
    })),
  };
}
export function inspect(clip: Clip, opts: Options, signal: AbortSignal) {
  return clipQueue.run(signal, () => inspectClip(clip, opts, signal));
}

async function transcribe(file: string, signal: AbortSignal) {
  await ensureModels(signal);
  const { data } = await run(process.execPath, [speech, file], signal, 2000000, 600000);
  return JSON.parse(data.toString()) as Segment[];
}

async function inspectClip(clip: Clip, opts: Options, signal: AbortSignal) {
  const { file, srt } = clip;
  if (!filePattern.test(file)) throw Error("不支持的视频扩展名 " + extname(file));
  const info = await probe(file, signal);
  const drama = clip.drama ? readDrama(clip.drama, info.duration) : undefined;
  const script = opts.script?.trim() || drama?.script;
  const subs = srt !== undefined ? parseSrt(srt) : drama?.captions.length ? drama.captions : undefined;
  const listen = opts.speech ?? (!!script && !subs && !opts.ocr && !drama);
  if (script && !listen && !subs && !opts.ocr && !drama)
    throw Error("核对原稿需要同名 SRT、本地语音识别或 OCR");
  validateVisual(opts, info.duration);
  const visualEnabled = opts.person || opts.product || opts.ocr;
  const [issues, transcript, visual] = await together(signal, [
    (s) => scan(file, info, s),
    async (s) => (listen && info.audio ? transcribe(file, s) : undefined),
    async (s) => (visualEnabled ? visionQueue.run(s, () => visualReview(file, info, opts, s)) : undefined),
  ] as const);
  const checks = ["video", "audio"];
  if (subs) {
    const overrun = subs.find((c) => c.end > info.duration + 0.25);
    if (overrun)
      issues.push({
        kind: "timing",
        source: "subtitles",
        start: Math.min(overrun.start, info.duration),
        end: info.duration,
        priority: "review",
      });
    if (script) {
      checks.push("subtitles");
      issues.push(...differences(script, subs, "subtitles", opts.names));
    }
  }
  if (transcript) {
    checks.push("speech");
    if (!transcript.length)
      issues.push({ kind: "noSpeech", source: "speech", start: 0, end: info.duration, priority: "high" });
    else if (script) issues.push(...differences(script, transcript, "speech", opts.names));
    else if (subs)
      issues.push(...differences(subs.map((c) => c.text).join(""), transcript, "speech", opts.names));
  }
  if (drama) {
    // A static episode card between two clips is an intentional pause.
    for (let k = issues.length - 1; k >= 0; k--) {
      const i = issues[k];
      if (
        ["freeze", "black", "silence"].includes(i.kind) &&
        !drama.cuts.some((c) => Math.min(c.end, i.end) - Math.max(c.start, i.start) > 0.14)
      )
        issues.splice(k, 1);
    }
  }
  const vision = visual?.vision;
  if (visual && vision) {
    issues.push(...visual.issues);
    for (const key of ["ocr", "person", "product"] as const) if (opts[key]) checks.push(key);
    if (drama) {
      const n = vision.ocr.length;
      vision.ocr = vision.ocr.filter((r) =>
        drama.cuts.some((c) => r.start >= c.start - 0.04 && r.start < c.end),
      );
      if (n !== vision.ocr.length) vision.notices.push("已略过片头或非镜头区间的文字。");
    }
    if (opts.ocr)
      issues.push(
        ...matchOCR(
          vision.ocr,
          script || subs?.map((c) => c.text).join("") || transcript?.map((c) => c.text).join("") || "",
          opts.names,
          vision.notices,
        ),
      );
  }
  for (const i of issues) {
    i.start = Math.min(i.start, info.duration);
    i.end = Math.max(i.start, Math.min(i.end, info.duration));
    const shot = mapShot(i, drama);
    i.retake = draft(i, shot);
  }
  issues.sort((a, b) => a.start - b.start);
  return {
    name: clip.label || basename(file),
    ...info,
    checks,
    issues,
    vision,
    drama,
    retakes: undefined as { mode: string; text: string; model?: string } | undefined,
    transcript: transcript?.map(({ start, end, text }) => ({ start, end, text })),
    subtitles: subs,
  };
}
export type Take = Awaited<ReturnType<typeof inspect>>;
export async function compare(
  clips: Clip[],
  opts: Options,
  signal: AbortSignal,
  progress: (s: string) => void = () => {},
) {
  if (!clips.length || clips.length > 12) throw Error("每批 1–12 条视频");
  let completed = 0;
  progress("审片 0/" + clips.length);
  const takes = await together(
    signal,
    clips.map((clip) => async (s: AbortSignal) => {
      const take = await inspect(clip, opts, s);
      s.throwIfAborted();
      progress("审片 " + ++completed + "/" + clips.length + " · " + basename(clip.file));
      return take;
    }),
  );
  return { version, script: opts.script || takes[0]?.drama?.script, takes, preferred: best(takes) };
}
