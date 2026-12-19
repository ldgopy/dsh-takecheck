import { z } from "zod";
import { isAbsolute, join, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { compare, demo, diagnostics, options, filePattern, type Clip } from "./review.ts";
import { ensureModels, home } from "./models.ts";
import { workbench, type Route } from "./web.ts";

export const name = "takecheck";
export const inject = ["tools", "jobs", "fs"];

type Exec = { agent?: { id: string }; signal: AbortSignal; callId: string; rootCallId: string };
type Outcome = { status: "completed" | "failed" | "killed"; detail: string; result?: string };
type Context = {
  fs: { lstat(path: string): Promise<{ type: string } | null> };
  tools: {
    register(tool: {
      name: string;
      description: string;
      parameters: object;
      output: object;
      execute(args: unknown, exec: Exec): Promise<string>;
    }): void;
  };
  jobs: {
    start(job: {
      kind: string;
      label: string;
      owner: string;
      toolCall: { callId: string; rootCallId: string };
      run(handle: { updateProgress(s: string): void }): { cancel(): void; done: Promise<Outcome> };
    }): string;
  };
  inject(
    keys: string[],
    setup: (scope: Context & { webServer: { register(route: Route): () => void } }) => void,
  ): void;
  effect(fn: () => () => void): void;
};
const path = z.string().min(1).max(4096);
const review = options.extend({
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
const actions = {
  takecheckStatus: z.strictObject({}),
  takecheckDemo: z.strictObject({}),
  takecheckSetup: z.strictObject({}),
  takecheckReview: review,
};
const descriptions = {
  takecheckStatus: "检查审片师、FFmpeg 和本地中文语音模型的安装状态，不下载。",
  takecheckDemo: "用两条内置咖啡广告对照原稿检查 SRT 与画面、音轨。无需语音模型。打开审片师工作台复听。",
  takecheckSetup: "仅在用户明确要求后下载校验本地语音模型（约 227 MiB），无需密钥。字幕及画面检查无需下载。",
  takecheckReview:
    "后台审片，核对本地视频、UTF-8 SRT 和中文口播。script 为纯台词，names 是重点人名或品牌。speech=true 识别原声，默认有稿无字幕时启用。无稿可单查音画。字幕差异不能证明口误。等待任务结果，提示用户打开审片师复核。",
};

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
async function inputs(ctx: Context, input: z.infer<typeof review>) {
  const { files, directory, scriptFile, subtitles, autoSrt, names, speech } = input;
  if (!!files === !!directory || (scriptFile && input.script) || (subtitles && autoSrt))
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
    await check(ctx, file, "file");
    const srt = subtitles?.[i] ?? (autoSrt ? file.replace(filePattern, ".srt") : undefined);
    clips.push({ file, srt: srt ? await text(srt, ".srt") : undefined });
  }
  const script = scriptFile ? await text(scriptFile, ".txt") : input.script;
  return { clips, options: options.parse({ script, names, speech }) };
}
function summary(report: Awaited<ReturnType<typeof compare>>, file?: string) {
  return JSON.stringify({
    ...report,
    script: undefined,
    report: file,
    preferred: report.preferred === null ? null : report.takes[report.preferred].name,
    note: "仅按同类检查中的疑点权重排序。字幕与语音分开，需人工复核。打开 AI 审片师查看。",
    takes: report.takes.map((t) => ({
      name: t.name,
      duration: t.duration,
      checks: t.checks,
      total: t.issues.length,
      issues: [...t.issues]
        .sort((a, b) => Number(b.priority === "high") - Number(a.priority === "high"))
        .slice(0, 12),
    })),
  });
}

export function apply(ctx: Context) {
  const ui = workbench();
  let connected = false;
  ctx.inject(["webServer"], (scope) =>
    scope.effect(() => {
      const remove = scope.webServer.register(ui.route);
      connected = true;
      return () => {
        connected = false;
        remove();
      };
    }),
  );
  for (const action of Object.keys(actions) as (keyof typeof actions)[]) {
    const parameters = z.toJSONSchema(actions[action], {
      target: "draft-7",
      io: "input",
      override({ jsonSchema }) {
        for (const key of ["minLength", "maxLength", "minItems", "maxItems", "pattern"])
          delete jsonSchema[key];
      },
    });
    delete parameters.$schema;
    ctx.tools.register({
      name: action,
      description: descriptions[action],
      parameters: structuredClone(parameters),
      output: { schema: { type: "string" }, render: (_: unknown, text: string) => [{ type: "text", text }] },
      async execute(args, exec) {
        exec.signal.throwIfAborted();
        const parsed = actions[action].parse(args);
        if (action === "takecheckStatus")
          return JSON.stringify({ ...(await diagnostics(exec.signal)), workbench: connected });
        if (action === "takecheckDemo") {
          const d = demo(),
            report = await compare(d.clips, d.options, exec.signal);
          ui.expose(report, d.clips, true);
          return summary(report);
        }
        if (!exec.agent) throw Error("需要从 Harness 对话启动");
        const batch = action === "takecheckReview" ? await inputs(ctx, parsed) : undefined;
        const label = batch ? "审片 · " + batch.clips.length + " 条视频" : "准备审片语音模型";
        exec.signal.throwIfAborted();
        const jobId = ctx.jobs.start({
          kind: "takecheck",
          label,
          owner: exec.agent.id,
          toolCall: { callId: exec.callId, rootCallId: exec.rootCallId },
          run(handle) {
            const ctl = new AbortController();
            const progress = (s: string) => handle.updateProgress(s);
            async function task(): Promise<Outcome> {
              if (!batch) {
                await ensureModels(ctl.signal, true, progress);
                const status = await diagnostics(ctl.signal);
                if (!status.speechEngine) throw Error("语音运行库缺失，请检查平台与 npm 可选依赖");
                return { status: "completed", detail: "本地语音模型已校验", result: JSON.stringify(status) };
              }
              const report = await compare(batch.clips, batch.options, ctl.signal, progress);
              ctl.signal.throwIfAborted();
              const dir = join(home, "reports");
              await mkdir(dir, { recursive: true });
              const file = join(dir, randomUUID() + ".json");
              await writeFile(file, JSON.stringify(report, null, 2), { flag: "wx", mode: 0o600 });
              ui.expose(report, batch.clips);
              return {
                status: "completed",
                detail: "请在 AI 审片师中打开最近审片 · " + basename(file),
                result: summary(report, file),
              };
            }
            return {
              cancel: () => ctl.abort(),
              done: task().catch(
                (err): Outcome => ({
                  status: ctl.signal.aborted ? "killed" : "failed",
                  detail: String(err).slice(-800),
                }),
              ),
            };
          },
        });
        return JSON.stringify({ jobId, state: "background", label });
      },
    });
  }
}
