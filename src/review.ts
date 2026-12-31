import { best } from "./ranking.ts";
export { best, priority } from "./ranking.ts";
import { batchWidth, clipQueue, together } from "./scheduler.ts";
import { EvidenceCache, fileKey } from "./evidence-cache.ts";
import { speech, SpeechBatch } from "./speech-batch.ts";
import { readFileSync } from "node:fs";
import { join, basename, extname } from "node:path";
import { visualOptions, visualReview, resources, matchOCR, validateVisual } from "./vision.ts";
import { readDrama, mapShot, type Sidecars } from "./drama.ts";
import { draft } from "./retakes.ts";
import { z } from "zod";
import { differences, parseSrt, type Segment } from "./dialogue.ts";
import { probe, run, scan, ffmpeg, ffprobe } from "./media.ts";
import { ensureModels, modelBytes } from "./models.ts";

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
  const [video, probe, native, groups] = await Promise.all([
    available(ffmpeg, ["-version"]),
    available(ffprobe, ["-version"]),
    available(process.execPath, [speech, "--check"]),
    resources(signal),
  ]);
  return {
    version,
    mediaReady: video && probe,
    speechEngine: native,
    modelsPresent: groups.speech.present,
    groups,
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
type ReviewContext = { cache?: EvidenceCache; batch?: SpeechBatch; uploadHash?: string };
export function inspect(clip: Clip, opts: Options, signal: AbortSignal, ctx: ReviewContext = {}) {
  return clipQueue.run(signal, () => inspectClip(clip, opts, signal, ctx));
}

async function transcribe(file: string, signal: AbortSignal, batch?: SpeechBatch, cached?: Segment[]) {
  // A recheck must not rehash a 227 MiB model when the transcript is cached.
  if (cached) return cached;
  await ensureModels(signal);
  if (batch) return batch.run(file, signal);
  const { data } = await run(process.execPath, [speech, file], signal, 2000000, 600000);
  return JSON.parse(data.toString()) as Segment[];
}

async function inspectClip(clip: Clip, opts: Options, signal: AbortSignal, ctx: ReviewContext) {
  const { file, srt } = clip;
  if (!filePattern.test(file)) throw Error("不支持的视频扩展名 " + extname(file));
  const key = ctx.cache && (ctx.uploadHash ? "upload:" + ctx.uploadHash : await fileKey(file));
  const cached = key ? ctx.cache?.get(key) : undefined;
  const info = cached?.info ?? (await probe(file, signal));
  const drama = clip.drama ? readDrama(clip.drama, info.duration) : undefined;
  const script = opts.script?.trim() || drama?.script;
  // Subtitle and caption readers skip unusable cues rather than failing, so the
  // skipped count has to reach the reviewer or the gaps look like real findings.
  const notices = [...(drama?.notices ?? [])];
  const subs = srt !== undefined ? parseSrt(srt, notices) : drama?.captions.length ? drama.captions : undefined;
  // A drama export without captions.ass still carries its lines in plan.json, so
  // it follows the same default as any other script and never skips the dialogue.
  const listen = opts.speech ?? (!!script && !subs && !opts.ocr);
  if (script && !listen && !subs && !opts.ocr)
    throw Error("核对原稿需要同名 SRT、本地语音识别或 OCR");
  validateVisual(opts, info.duration);
  const visualEnabled = opts.person || opts.product || opts.ocr;
  const [issues, transcript, visual] = await together(signal, [
    async (s) => cached?.issues ?? scan(file, info, s, !!visualEnabled || (listen && info.audio)),
    async (s) =>
      listen && info.audio
        ? transcribe(file, s, info.duration <= 30 ? ctx.batch : undefined, cached?.transcript)
        : undefined,
    async (s) => (visualEnabled ? visualReview(file, info, opts, s, cached?.visual) : undefined),
  ] as const);
  if (key && ctx.cache) {
    if (!ctx.uploadHash && key !== (await fileKey(file))) throw Error("审片期间原文件已改变，请重新审片");
    signal.throwIfAborted();
    ctx.cache.put(key, {
      info,
      issues,
      transcript: transcript ?? cached?.transcript,
      visual: visual ?? cached?.visual,
    });
  }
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
    notices,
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
  cache?: EvidenceCache,
) {
  if (!clips.length || clips.length > 12) throw Error("每批 1–12 条视频");
  clipQueue.resize(batchWidth());
  let completed = 0;
  progress("审片 0/" + clips.length);
  const batch = clips.length > 1 ? new SpeechBatch() : undefined;
  try {
    const takes = await together(
      signal,
      clips.map((clip) => async (s: AbortSignal) => {
        const take = await inspect(clip, opts, s, { cache, batch });
        s.throwIfAborted();
        progress("审片 " + ++completed + "/" + clips.length + " · " + basename(clip.file));
        return take;
      }),
    );
    return { version, script: opts.script || takes[0]?.drama?.script, takes, preferred: best(takes) };
  } finally {
    await batch?.close();
  }
}
