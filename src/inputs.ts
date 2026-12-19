import { z } from "zod";
import { isAbsolute, join, basename, dirname } from "node:path";
import { lstat, readFile, readdir } from "node:fs/promises";
import type { Context, Exec } from "./host.ts";
import { options, filePattern, type Clip } from "./review.ts";
import { visualOptions } from "./vision.ts";

const path = z.string().min(1).max(4096);
export const review = options.extend({
  aiRetakes: z
    .boolean()
    .optional()
    .describe(
      "用户明确同意后才开启。将每条视频的前 12 条文字疑点交给 Harness 默认模型生成补拍词，按版本调用，可能计费",
    ),
  files: z.array(path).max(12).optional().describe("本机绝对视频路径，最多 12 条，与 directory 二选一"),
  directory: path.optional().describe("只扫描该本机目录的第一层视频"),
  subtitles: z
    .array(path)
    .max(12)
    .optional()
    .describe("按视频顺序传入 UTF-8 SRT 绝对路径。可用 autoSrt 查同名文件"),
  autoSrt: z.boolean().optional(),
  scriptFile: path.optional().describe("UTF-8 .txt 原稿路径，与 script 二选一"),
});
export const dramaInput = z.strictObject({
  ...visualOptions,
  directory: path
    .optional()
    .describe("包含 final.mp4、plan.json、export.json 和可选 captions.ass 的短剧导出目录"),
  planId: z
    .string()
    .regex(/^[lc][a-f0-9]{24}$/)
    .optional()
    .describe("也可通过已启用的短剧插件按计划号导入，必须同时给出集号 episode"),
  episode: z.int().min(1).max(9999).optional(),
  speech: z.boolean().optional(),
  aiRetakes: review.shape.aiRetakes,
});

async function check(ctx: Context, file: string, type: "file" | "directory") {
  if (
    !isAbsolute(file) ||
    file.startsWith("\\\\") ||
    file.startsWith("//") ||
    file.includes("\0") ||
    (await ctx.fs.lstat(file))?.type !== type
  )
    throw Error("需要 Harness 可读取的本机绝对路径 " + file);
  const info = await lstat(file);
  if (type === "directory" ? !info.isDirectory() : !info.isFile()) throw Error("不支持快捷方式或符号链接");
  return info;
}
export async function dramaBatch(ctx: Context, input: z.infer<typeof dramaInput>, exec: Exec) {
  const { directory, planId, episode, aiRetakes, ...opts } = input;
  let dir = directory;
  if (planId) {
    if (directory || !episode) throw Error("请用目录或计划号加集号导入");
    const status = ctx.tools.get("dramaStatus", exec.agent);
    if (!status) throw Error("未启用 dsh-short-drama。请直接指定已导出目录");
    const result = JSON.parse(await status.execute({ planId }, exec));
    exec.signal.throwIfAborted();
    const item = result.episodes?.find((v: { number: number }) => v.number === episode);
    if (!item?.video || basename(item.video) !== "final.mp4") throw Error("这一集尚无 final.mp4");
    dir = dirname(item.video);
  } else if (episode || !dir) throw Error("请提供短剧成片目录或计划号加集号");
  await check(ctx, dir, "directory");
  const video = join(dir, "final.mp4");
  await check(ctx, video, "file");
  async function read(name: string, limit: number) {
    const file = join(dir!, name);
    if ((await check(ctx, file, "file")).size > limit) throw Error(name + " 过大");
    return readFile(file, "utf8");
  }
  const files = await readdir(dir);
  const drama = {
    plan: await read("plan.json", 300000),
    timeline: await read("export.json", 300000),
    captions: files.includes("captions.ass") ? await read("captions.ass", 100000) : undefined,
  };
  const clips: Clip[] = [{ file: video, drama }];
  return { clips, options: options.parse(opts) };
}
export async function inputs(ctx: Context, input: z.infer<typeof review>) {
  const { files, directory, scriptFile, subtitles, autoSrt, aiRetakes, ...opts } = input;
  if (!!files === !!directory || (scriptFile && input.script !== undefined) || (subtitles && autoSrt))
    throw Error("请检查重复或缺失的输入参数");
  const list =
    files ??
    (await (async () => {
      await check(ctx, directory!, "directory");
      return (await readdir(directory!, { withFileTypes: true }))
        .filter((e) => e.isFile() && filePattern.test(e.name))
        .map((e) => join(directory!, e.name))
        .sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
    })());
  if (!list.length || list.length > 12 || (subtitles && subtitles.length !== list.length))
    throw Error("每批 1–12 条视频，指定字幕时数量须一致");
  async function text(file: string, ext: string) {
    if (!file.toLowerCase().endsWith(ext) || (await check(ctx, file, "file")).size > 100000)
      throw Error("请选择不超过 100 KB 的 " + ext + " 文件");
    return new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file));
  }
  const clips: Clip[] = [];
  for (const [i, file] of list.entries()) {
    if (!filePattern.test(file)) throw Error("不支持的视频文件类型");
    await check(ctx, file, "file");
    const srt = subtitles?.[i] ?? (autoSrt ? file.replace(filePattern, ".srt") : undefined);
    clips.push({ file, srt: srt ? await text(srt, ".srt") : undefined });
  }
  const script = scriptFile ? await text(scriptFile, ".txt") : input.script;
  return { clips, options: options.parse({ ...opts, script }) };
}
