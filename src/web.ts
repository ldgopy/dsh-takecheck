import { createReadStream, createWriteStream, readFileSync, statSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pipeline } from "node:stream/promises";
import { batchWidth, clipQueue } from "./scheduler.ts";
import { createHash, randomUUID } from "node:crypto";
import { EvidenceCache } from "./evidence-cache.ts";
import { SpeechBatch } from "./speech-batch.ts";
import { generate, requestSchema, type Writer } from "./retakes.ts";
import type { Issue } from "./dialogue.ts";
import { sidecars } from "./drama.ts";
import { home } from "./models.ts";
import { z } from "zod";
import { compare, demo, diagnostics, inspect, options, filePattern, type Clip } from "./review.ts";

type Report = Awaited<ReturnType<typeof compare>>;
export type Route = {
  kind: "prefix";
  path: string;
  auth: "required";
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
};
const upload = z.strictObject({
  name: z.string().max(255).regex(filePattern),
  srt: z.string().max(100000).optional(),
  options,
  drama: sidecars.optional(),
});
const maxBytes = 512 * 1024 * 1024;
// Saved reports are named by randomUUID, so a strict pattern replaces path checks.
export const reportName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;
// The writer enforces this same cap, so anything on disk stays listable and
// downloadable. Raising it here alone would only move the silent failure.
export const reportBytes = 8 * 1024 * 1024;
type Summary = { name: string; duration: number; issues: number };
// A report holds the full script and transcript, so the history list reads the
// small summary written beside it. Reports saved before summaries existed fall
// back to parsing the report itself.
async function summarize(file: string): Promise<Summary[] | undefined> {
  return readFile(file + ".meta", "utf8")
    .then((raw) => JSON.parse(raw).takes)
    .then((takes) => (Array.isArray(takes) ? (takes as Summary[]) : undefined))
    .catch(() => undefined);
}
async function savedReports() {
  const dir = join(home, "reports");
  const names = (await readdir(dir).catch(() => [])).filter((n) => reportName.test(n));
  const rows = await Promise.all(
    names.map(async (name) => {
      const file = join(dir, name);
      const info = await stat(file).catch(() => undefined);
      if (!info?.isFile() || info.size > reportBytes) return undefined;
      try {
        const takes =
          (await summarize(file)) ??
          ((JSON.parse(await readFile(file, "utf8")).takes ?? []) as {
            name: string;
            duration: number;
            issues?: unknown[];
          }[]).map((t) => ({ name: t.name, duration: t.duration, issues: t.issues?.length ?? 0 }));
        return { name, at: info.mtimeMs, takes };
      } catch {
        return undefined;
      }
    }),
  );
  return rows.filter((r) => r).sort((a, b) => b!.at - a!.at).slice(0, 20);
}
const mime: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".flv": "video/x-flv",
};
const prefix = "/takecheck";
const assets = new Map(
  [
    ["/takecheck/", "index.html"],
    ["/takecheck/app.js", "app.js"],
    ["/takecheck/style.css", "style.css"],
    ["/takecheck/ranking.js", "ranking.js"],
  ].map(
    ([url, asset]) =>
      [
        url,
        {
          content: readFileSync(
            asset === "ranking.js"
              ? join(import.meta.dirname, asset)
              : join(import.meta.dirname, "..", "ui", asset),
          ),
          type: asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" : "text/html",
        },
      ] as const,
  ),
);
function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(value));
}
async function receive(
  req: IncomingMessage,
  signal: AbortSignal,
  cache: EvidenceCache | undefined,
  batch: SpeechBatch,
) {
  // Chunked uploads carry no length. The streaming limits below still bound the
  // header and the stored file, so a declared size is only an early rejection.
  const bytes = Number(req.headers["content-length"]);
  if (bytes > maxBytes + 2500000) throw Error("单个文件上限为 512 MiB");
  const iterator = req.iterator({ destroyOnReturn: false });
  const chunks: Buffer[] = [];
  let length = 0;
  while (true) {
    const chunk = await iterator.next();
    if (chunk.done) throw Error("缺少文件");
    const part: Buffer = chunk.value;
    const split = part.indexOf(10);
    const head = split < 0 ? part : part.subarray(0, split);
    length += head.length;
    if (length > 2500000) throw Error("原稿或字幕过长");
    chunks.push(head);
    if (split < 0) continue;
    const parsed = upload.parse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, length))),
    );
    chunks.length = 0;
    const first = part.subarray(split + 1);
    const root = resolve(tmpdir()),
      dir = await mkdtemp(join(root, "takecheck-"));
    const file = join(dir, "video" + extname(parsed.name).toLowerCase());
    try {
      const hash = cache && createHash("sha256");
      async function* stream() {
        let size = 0;
        for (let part = first; ; ) {
          size += part.length;
          if (size > maxBytes) throw Error("文件过大");
          hash?.update(part);
          yield part;
          const next = await iterator.next();
          if (next.done) break;
          part = next.value;
        }
      }
      await pipeline(stream(), createWriteStream(file, { flags: "wx" }), { signal });
      return await inspect(
        { file, srt: parsed.srt, label: parsed.name, drama: parsed.drama },
        parsed.options,
        signal,
        { cache, batch, uploadHash: hash?.digest("hex") },
      );
    } finally {
      if (dirname(dir) === root && dir.startsWith(join(root, "takecheck-")))
        await rm(dir, { recursive: true, force: true, maxRetries: 10 });
    }
  }
}
async function streamVideo(req: IncomingMessage, res: ServerResponse, file: string, size: number) {
  const range = req.headers.range;
  const match = range?.match(/^bytes=(\d+)-(\d*)$/);
  const start = Number(match?.[1] ?? 0),
    end = Math.min(size - 1, Number(match?.[2] || size - 1));
  if ((range && !match) || start > end || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
    res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
    return;
  }
  res.writeHead(range ? 206 : 200, {
    "Accept-Ranges": "bytes",
    "Content-Type": mime[extname(file).toLowerCase()] || "application/octet-stream",
    "Content-Length": end - start + 1,
    ...(range ? { "Content-Range": "bytes " + start + "-" + end + "/" + size } : {}),
  });
  if (req.method === "HEAD") res.end();
  else await pipeline(createReadStream(file, { start, end }), res);
}

export function workbench(writer?: Writer) {
  const cache = process.env.TAKECHECK_CACHE === "0" ? undefined : new EvidenceCache();
  const batch = new SpeechBatch();
  const issued = new Map<string, Issue[]>();
  function publish<T extends { issues: Issue[] }>(take: T) {
    const reviewId = randomUUID();
    issued.set(reviewId, take.issues);
    if (issued.size > 48) issued.delete(issued.keys().next().value!);
    return { ...take, reviewId };
  }
  // Playback is restricted to the last explicitly reviewed batch in this host session.
  const videos = new Map<string, { file: string; size: number; mtimeMs: number; ino: number }>();
  let latest: unknown,
    demoReport: { takes: { reviewId: string }[] } | undefined,
    busy = false;
  let uploads = 0;
  function expose(report: Report, clips: Clip[], sample = false) {
    if (!sample) for (const key of videos.keys()) if (!key.startsWith("demo-")) videos.delete(key);
    const takes = report.takes.map((take, i) => {
      const id = sample ? "demo-" + i : randomUUID();
      const file = clips[i].file,
        { size, mtimeMs, ino } = statSync(file);
      videos.set(id, { file, size, mtimeMs, ino });
      return { ...publish(take), url: prefix + "/video/" + id };
    });
    const data = { ...report, takes };
    if (sample) demoReport = data;
    else latest = data;
    return data;
  }
  const route: Route = {
    kind: "prefix",
    path: prefix,
    auth: "required",
    async handler(req, res) {
      const path = req.url?.split("?")[0];
      const ctl = new AbortController();
      res.once("close", () => {
        if (!res.writableEnded) ctl.abort();
      });
      const signal = ctl.signal;
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; object-src 'none'",
      );
      try {
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none")
          return send(res, 403, { error: "仅限同源请求" });
        if (req.method === "GET" || req.method === "HEAD") {
          const asset = assets.get(path || "");
          if (asset) {
            res.writeHead(200, { "Content-Type": asset.type + "; charset=utf-8" }).end(asset.content);
            return;
          }
          if (path === prefix + "/latest") return send(res, 200, latest ?? null);
          if (path === prefix + "/reports") return send(res, 200, await savedReports());
          if (path?.startsWith(prefix + "/reports/")) {
            const name = path.slice((prefix + "/reports/").length);
            const file = join(home, "reports", name);
            const info = reportName.test(name) ? await stat(file).catch(() => undefined) : undefined;
            if (!info?.isFile() || info.size > reportBytes) return send(res, 404, { error: "未找到报告" });
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": info.size });
            return void (await pipeline(createReadStream(file), res));
          }
          if (path === prefix + "/model") return send(res, 200, { model: writer?.target()?.model });
          if (path === prefix + "/status")
            return send(res, 200, {
              ...(await diagnostics(signal)),
              batchWidth: batchWidth(),
              model: writer?.target()?.model,
            });
          const ref =
            path?.startsWith(prefix + "/video/") && videos.get(path.slice((prefix + "/video/").length));
          if (ref) {
            const current = await stat(ref.file);
            if (current.size !== ref.size || current.mtimeMs !== ref.mtimeMs || current.ino !== ref.ino)
              return send(res, 409, { error: "原文件已改变，请重新审片" });
            return await streamVideo(req, res, ref.file, ref.size);
          }
        }
        if (
          req.method === "POST" &&
          (path === prefix + "/demo" || path === prefix + "/inspect" || path === prefix + "/retakes")
        ) {
          if (req.headers["x-takecheck"] !== "1") return send(res, 403, { error: "缺少审片请求标识" });
          if (path === prefix + "/inspect") {
            const width = batchWidth();
            clipQueue.resize(width);
            if (uploads >= width) return send(res, 409, { error: "工作台的审片队列已满，请稍后重试" });
            uploads++;
            try {
              return send(res, 200, publish(await receive(req, signal, cache, batch)));
            } finally {
              if (--uploads === 0) await batch.close();
            }
          }
          if (busy) return send(res, 409, { error: "工作台正在检查其他素材，请稍后重试" });
          busy = true;
          try {
            if (path === prefix + "/retakes") {
              let raw = "";
              for await (const part of req) {
                raw += part;
                if (raw.length > 4096) throw Error("请求过长");
              }
              const { reviewId, ...args } = requestSchema
                .extend({ reviewId: z.uuid() })
                .parse(JSON.parse(raw));
              const issues = issued.get(reviewId);
              if (!issues) throw Error("审片已过期，请重新导入");
              return send(res, 200, await generate(issues, args, writer, signal));
            }
            if (!demoReport || !demoReport.takes.every((t) => issued.has(t.reviewId))) {
              const d = demo();
              expose(await compare(d.clips, d.options, signal), d.clips, true);
            }
            return send(res, 200, demoReport);
          } finally {
            busy = false;
          }
        }
        send(res, 404, { error: "未找到报告或视频" });
      } catch (err) {
        if (res.headersSent || signal.aborted) {
          res.destroy();
          return;
        }
        send(res, 400, { error: err instanceof Error ? err.message.slice(-480) : "视频检查失败" });
      }
    },
  };
  return { route, expose };
}
