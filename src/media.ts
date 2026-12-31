import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { parallel } from "./scheduler.ts";
import type { Issue } from "./dialogue.ts";

// Shared by the media subprocesses without loading the Mandarin dictionary.
export const round = (n: number) => Math.round(n * 1000) / 1000;

function binary(name: "ffprobe" | "ffmpeg") {
  const custom = process.env["TAKECHECK_" + name.toUpperCase()];
  if (custom) return custom;
  try {
    const pkg = "@cherrystudio/ffmpeg-" + process.platform + "-" + process.arch;
    const base = dirname(createRequire(import.meta.url).resolve(pkg + "/package.json"));
    for (const dir of [base, join(base, "bin")]) {
      const file = join(dir, process.platform === "win32" ? name + ".exe" : name);
      if (existsSync(file)) return file;
    }
  } catch {
    /* system fallback */
  }
  return name;
}
export const ffmpeg = binary("ffmpeg"),
  ffprobe = binary("ffprobe");
export function run(
  exe: string,
  args: string[],
  signal: AbortSignal,
  limit = 1024 * 1024,
  timeout = 180000,
  stdin?: string,
) {
  signal.throwIfAborted();
  return new Promise<{ data: Buffer; log: string }>((resolve, reject) => {
    const proc = spawn(exe, args, {
      windowsHide: true,
      signal,
      timeout,
      killSignal: "SIGKILL",
      stdio: ["pipe", "pipe", "pipe"],
      env: process.versions.electron ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env,
    });
    proc.stdin.on("error", () => {});
    proc.stdin.end(stdin);
    const chunks: Buffer[] = [];
    let log = "",
      length = 0;
    proc.stdout.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > limit) proc.kill("SIGKILL");
      else chunks.push(chunk);
    });
    proc.stderr.setEncoding("utf8").on("data", (s) => {
      log = (log + s).slice(-512000);
    });
    let failure: Error | undefined;
    proc.once("error", (e) => {
      failure = e;
    });
    proc.once("close", (code) => {
      if (signal.aborted) return reject(signal.reason);
      if (failure) return reject(failure);
      if (length > limit) return reject(Error("解码输出超限，请裁短视频"));
      if (code !== 0)
        return reject(Error(log.trim().slice(-500) || "处理超时或进程退出，请检查视频及本机运行环境"));
      resolve({ data: Buffer.concat(chunks), log });
    });
  });
}

// The demuxer allowlist excludes manifests, playlists, pipes and remote sources.
export const input = (file: string) => [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,matroska,webm,avi,flv",
  "-i",
  file,
];
export async function probe(file: string, signal: AbortSignal) {
  const { data } = await run(
    ffprobe,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type,width,height,duration,codec_name:stream_side_data=rotation",
      "-of",
      "json",
      ...input(file),
    ],
    signal,
    256000,
    20000,
  );
  const info = JSON.parse(data.toString());
  const video = info.streams?.find((s: { codec_type: string }) => s.codec_type === "video");
  const audio = !!info.streams?.some((s: { codec_type: string }) => s.codec_type === "audio");
  const duration = Number(info.format?.duration ?? video?.duration);
  if (
    !video?.width ||
    !video.height ||
    !(duration > 0 && duration <= 600) ||
    video.width * video.height > 17000000
  )
    throw Error("请选择 10 分钟以内、分辨率不超过 1700 万像素的有效视频");
  // FFmpeg applies the display matrix before cropping and OCR.
  const portraitSwap = video.side_data_list?.some(
    (d: { rotation?: number }) => Math.abs(d.rotation ?? 0) % 180 === 90,
  );
  return {
    duration: round(duration),
    width: Number(portraitSwap ? video.height : video.width),
    height: Number(portraitSwap ? video.width : video.height),
    codec: String(video.codec_name),
    audio,
  };
}
export type MediaInfo = Awaited<ReturnType<typeof probe>>;
export function events(log: string, info: MediaInfo) {
  const list: Issue[] = [];
  function add(kind: "silence" | "freeze" | "black" | "noAudio", a: number, b: number) {
    const start = round(Math.max(0, a)),
      end = round(Math.min(info.duration, b));
    if (end <= start) return;
    list.push({
      kind,
      source: kind === "silence" || kind === "noAudio" ? "audio" : "video",
      start,
      end,
      priority: kind === "noAudio" ? "high" : "review",
    });
  }
  if (!info.audio) add("noAudio", 0, info.duration);
  for (const match of log.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g))
    add("black", +match[1], +match[2]);
  for (const kind of ["silence", "freeze"] as const) {
    let start: number | undefined;
    for (const m of log.matchAll(new RegExp(kind + "_(start|end):\\s*([\\d.]+)", "g"))) {
      if (m[1] === "start") start = +m[2];
      else if (start != null) {
        add(kind, start, +m[2]);
        start = undefined;
      }
    }
    if (start != null) add(kind, start, info.duration);
  }
  return list.filter(
    (i) =>
      i.kind !== "freeze" ||
      !list.some((b) => b.kind === "black" && i.start >= b.start - 0.15 && i.end <= b.end + 0.15),
  );
}

export async function scan(file: string, info: MediaInfo, signal: AbortSignal, withInference = false) {
  // When no models compete for CPU, give the decoder more cores. Bound
  // frame-thread memory on large videos and reserve room for a second clip.
  const pixels = info.width * info.height;
  const threads =
    parallel() && !withInference && pixels <= 4096 * 2160
      ? Math.min(pixels >= 1280 * 720 ? 6 : 4, Math.floor(availableParallelism() / 3))
      : 2;
  const { log } = await run(
    ffmpeg,
    [
      "-hide_banner",
      "-nostats",
      "-nostdin",
      "-xerror",
      "-threads",
      String(threads),
      "-filter_threads",
      "2",
      ...input(file),
      "-t",
      "601",
      "-map",
      "0:v:0",
      "-vf",
      "fps=12,scale=384:-2,blackdetect=d=0.35:pix_th=0.08:pic_th=0.98,freezedetect=n=-55dB:d=1.25",
      ...(info.audio ? ["-map", "0:a:0", "-af", "silencedetect=noise=-45dB:d=1.5"] : ["-an"]),
      "-f",
      "null",
      "-",
    ],
    signal,
  );
  return events(log, info);
}
// 600 s of 16 kHz mono float32 is exactly 38,400,000 bytes, so a cap set to that
// figure rejects the longest input the probe allows as soon as decoder frame
// padding adds a few samples. The headroom keeps the cap for real overruns.
export const pcmBytes = 40 * 1024 * 1024;
export const pcmTimeout = 300000;
export function pcm(file: string, signal: AbortSignal) {
  return run(
    ffmpeg,
    [
      "-v",
      "error",
      "-nostdin",
      ...input(file),
      "-t",
      "600",
      "-map",
      "0:a:0",
      "-vn",
      "-ar",
      "16000",
      "-ac",
      "1",
      "-f",
      "f32le",
      "pipe:1",
    ],
    signal,
    pcmBytes,
    pcmTimeout,
  );
}
