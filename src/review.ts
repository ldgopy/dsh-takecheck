import { readFileSync } from "node:fs";
import { join, basename, extname } from "node:path";
import { z } from "zod";
import { differences, parseSrt, type Issue, type Segment } from "./dialogue.ts";
import { probe, run, scan, ffmpeg, ffprobe } from "./media.ts";
import { ensureModels, present, modelBytes } from "./models.ts";

const speech = join(import.meta.dirname, "speech.js");
export const example = join(import.meta.dirname, "..", "examples");
export const version = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"))
  .version as string;
export const filePattern = /\.(mp4|m4v|mov|webm|mkv|avi|flv)$/i;
export const options = z.strictObject({
  script: z.string().trim().max(12000).optional(),
  names: z.array(z.string().trim().min(1).max(32)).max(32).optional(),
  speech: z.boolean().optional(),
});
export type Options = z.infer<typeof options>;
export type Clip = { file: string; srt?: string; label?: string };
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
  return { version, mediaReady: video && probe, speechEngine: native, modelsPresent: present(), modelBytes };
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
export async function inspect(clip: Clip, opts: Options, signal: AbortSignal) {
  const { file, srt } = clip,
    script = opts.script?.trim();
  if (!filePattern.test(file)) throw Error("不支持的视频扩展名 " + extname(file));
  const subs = srt !== undefined ? parseSrt(srt) : undefined;
  const listen = opts.speech ?? (!!script && !subs);
  if (script && !listen && !subs) throw Error("核对原稿需要同名 SRT 或本地语音识别");
  const info = await probe(file, signal);
  const issues: Issue[] = await scan(file, info, signal);
  const checks = ["video", "audio"];
  if (subs) {
    if (subs.at(-1)!.end > info.duration + 0.25)
      issues.push({
        kind: "timing",
        source: "subtitles",
        start: Math.min(subs.at(-1)!.start, info.duration),
        end: info.duration,
        priority: "review",
      });
    if (script) {
      checks.push("subtitles");
      issues.push(...differences(script, subs, "subtitles", opts.names));
    }
  }
  let transcript: Segment[] | undefined;
  if (listen && info.audio) {
    await ensureModels(signal);
    const { data } = await run(process.execPath, [speech, file], signal, 2000000, 600000);
    transcript = JSON.parse(data.toString()) as Segment[];
    checks.push("speech");
    if (!transcript.length)
      issues.push({ kind: "noSpeech", source: "speech", start: 0, end: info.duration, priority: "high" });
    else if (script) issues.push(...differences(script, transcript, "speech", opts.names));
    else if (subs)
      issues.push(...differences(subs.map((c) => c.text).join(""), transcript, "speech", opts.names));
  }
  for (const i of issues) {
    i.start = Math.min(i.start, info.duration);
    i.end = Math.max(i.start, Math.min(i.end, info.duration));
  }
  issues.sort((a, b) => a.start - b.start);
  return {
    name: clip.label || basename(file),
    ...info,
    checks,
    issues,
    transcript: transcript?.map(({ start, end, text }) => ({ start, end, text })),
    subtitles: subs,
  };
}
export type Take = Awaited<ReturnType<typeof inspect>>;
export function priority(take: Take) {
  return take.issues.reduce((n, i) => n + (i.priority === "high" ? 10 : 1), 0);
}
export function best(takes: Take[]) {
  if (takes.length < 2 || takes.some((t) => t.checks.join() !== takes[0].checks.join())) return null;
  const sorted = takes.map((t, i) => ({ score: priority(t), i })).sort((a, b) => a.score - b.score);
  return sorted[0].score === sorted[1].score ? null : sorted[0].i;
}
export async function compare(
  clips: Clip[],
  opts: Options,
  signal: AbortSignal,
  progress = (s: string) => {},
) {
  const takes: Take[] = [];
  for (const [i, clip] of clips.entries()) {
    progress("审片 " + (i + 1) + "/" + clips.length + " · " + basename(clip.file));
    takes.push(await inspect(clip, opts, signal));
  }
  return { version, script: opts.script, takes, preferred: best(takes) };
}
