import { z } from "zod";
import { isAbsolute, join, basename, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { compare, demo, diagnostics, options, filePattern, type Clip } from "./review.ts";
import { ensureModels, home } from "./models.ts";
import { generate, requestSchema, type Writer } from "./retakes.ts";
import { modelGroups, visualOptions } from "./vision.ts";
import { workbench, type Route } from "./web.ts";

export const name = "takecheck";
export const inject = ["tools", "jobs", "fs"];

type Exec = { agent?: { id: string }; signal: AbortSignal; callId: string; rootCallId: string };
type Outcome = { status: "completed" | "failed" | "killed"; detail: string; result?: string };
type Context = {
  fs: { lstat(path: string): Promise<{ type: string } | null> };
  tools: {
    get(
      name: string,
      agent?: Exec["agent"],
    ): { execute: (args: unknown, exec: Exec) => Promise<string> } | undefined;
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
    setup: (
      scope: Context & {
        llm: { stream: Writer["stream"] };
        agentDefaultModel: { currentSelection: Writer["target"] };
        webServer: { register(route: Route): () => void };
      },
    ) => void,
  ): void;
  effect(fn: () => () => void): void;
};
const path = z.string().min(1).max(4096);
const review = options.extend({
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
const setup = z.strictObject({
  group: z.enum(["speech", "ocr", "person", "product", "vision", "all"]).default("speech"),
});
const dramaInput = z.strictObject({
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
  aiRetakes: z.boolean().optional(),
});
const actions = {
  takecheckStatus: z.strictObject({}),
  takecheckDemo: z.strictObject({}),
  takecheckSetup: setup,
  takecheckDrama: dramaInput,
  takecheckRetakes: requestSchema.extend({ take: z.int().min(1).max(12).default(1) }),
  takecheckReview: review,
};
const descriptions = {
  takecheckStatus: "检查审片师、FFmpeg 和各组语音与视觉模型的安装状态，不下载。",
  takecheckDemo: "用两条内置咖啡广告对照原稿检查 SRT 与画面、音轨。无需语音模型。打开审片师工作台复听。",
  takecheckSetup:
    "仅按用户要求下载并校验 CPU 模型。group 可选 speech（默认）、ocr、person、product、vision（三项视觉）、all。",
  takecheckDrama:
    "只读联动 dsh-short-drama，按 directory 或 planId + episode 导入成片、原稿、字幕和镜头时间线，定位到原镜头。不会调用视频生成或修改原片。aiRetakes 需用户明确同意调用默认语言模型。",
  takecheckRetakes:
    "从当前对话最近审片提取逐镜补拍提示词，take 为从 1 开始的版本号。ai=true 会调用 Harness 默认文本模型，仅在用户明确要求时开启，可能计费。不启用 AI 时返回本地草稿。",
  takecheckReview:
    "后台审片，核对本地视频、UTF-8 SRT 和中文口播。script 为纯台词，names 是重点人名或品牌。speech=true 识别原声，默认有稿无字幕且未开启 OCR 时启用。ocr 核对画面文字，person 比对单人脸部，product 比对商品区域。aiRetakes 仅在用户明确要求时调用默认模型。无稿可单查音画。字幕差异不能证明口误。等待任务结果，提示用户打开审片师复核。",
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
async function dramaBatch(ctx: Context, input: z.infer<typeof dramaInput>, exec: Exec) {
  const { directory, planId, episode, aiRetakes, ...opts } = input;
  let dir = directory;
  if (planId) {
    if (directory || !episode) throw Error("请用目录或计划号加集号导入");
    const status = ctx.tools.get("dramaStatus", exec.agent);
    if (!status) throw Error("未启用 dsh-short-drama。请直接指定已导出目录");
    const result = JSON.parse(await status.execute({ planId }, exec));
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
async function inputs(ctx: Context, input: z.infer<typeof review>) {
  const { files, directory, scriptFile, subtitles, autoSrt, aiRetakes, ...opts } = input;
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
  return { clips, options: options.parse({ ...opts, script }) };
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
      shotCount: t.drama?.cuts.length,
      visionNotes: t.vision?.notices,
      retakes: t.retakes,
      issues: t.issues.slice(0, 12).map((i, index) => ({ ...i, index: index + 1 })),
    })),
  });
}

export function apply(ctx: Context) {
  let model: Writer | undefined;
  ctx.inject(["agentDefaultModel", "llm"], (scope) =>
    scope.effect(() => {
      model = {
        target: () => scope.agentDefaultModel.currentSelection(),
        stream: (args) => scope.llm.stream(args),
      };
      return () => {
        model = undefined;
      };
    }),
  );
  const writer: Writer = {
    target: () => {
      try {
        return model?.target();
      } catch {
        return undefined;
      }
    },
    stream: (args) => model!.stream(args),
  };
  const recent = new Map<string, Awaited<ReturnType<typeof compare>>["takes"]>();
  function remember(id: string, takes: Awaited<ReturnType<typeof compare>>["takes"]) {
    recent.delete(id);
    recent.set(id, takes);
    if (recent.size > 12) recent.delete(recent.keys().next().value!);
  }
  const ui = workbench(writer);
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
          if (exec.agent) remember(exec.agent.id, report.takes);
          return summary(report);
        }
        if (!exec.agent) throw Error("需要从 Harness 对话启动");
        const owner = exec.agent.id;
        if (action === "takecheckRetakes") {
          const { take, ...opts } = actions.takecheckRetakes.parse(parsed);
          const latest = recent.get(owner)?.[take - 1];
          if (!latest) throw Error("先在本对话中审片，再指定有效的版本序号");
          return JSON.stringify(await generate(latest.issues, opts, writer, exec.signal));
        }
        const batch =
          action === "takecheckReview"
            ? await inputs(ctx, review.parse(parsed))
            : action === "takecheckDrama"
              ? await dramaBatch(ctx, dramaInput.parse(parsed), exec)
              : undefined;
        const group = action === "takecheckSetup" ? setup.parse(parsed).group : "speech";
        const label = batch ? "审片 · " + batch.clips.length + " 条视频" : "准备审片模型 · " + group;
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
                const targets =
                  group === "all"
                    ? modelGroups
                    : group === "vision"
                      ? modelGroups.filter((g) => g !== "speech")
                      : [group];
                for (const key of targets) await ensureModels(ctl.signal, true, progress, key);
                const status = await diagnostics(ctl.signal);
                if (targets.includes("speech") && !status.speechEngine)
                  throw Error("语音运行库缺失，请检查平台与 npm 可选依赖");
                return {
                  status: "completed",
                  detail: "本地模型已校验 · " + group,
                  result: JSON.stringify(status),
                };
              }
              const report = await compare(batch.clips, batch.options, ctl.signal, progress);
              if ("aiRetakes" in parsed && parsed.aiRetakes) {
                for (const take of report.takes)
                  if (take.issues.length) {
                    progress("生成补拍提示词");
                    try {
                      const { mode, text, model } = await generate(
                        take.issues,
                        { ai: true },
                        writer,
                        ctl.signal,
                      );
                      take.retakes = { mode, text, model };
                    } catch {
                      ctl.signal.throwIfAborted();
                      take.retakes = { mode: "local", text: "AI 生成失败，已保留逐条本地草稿。" };
                    }
                  }
              }
              ctl.signal.throwIfAborted();
              const dir = join(home, "reports");
              await mkdir(dir, { recursive: true });
              const file = join(dir, randomUUID() + ".json");
              await writeFile(file, JSON.stringify(report, null, 2), { flag: "wx", mode: 0o600 });
              ui.expose(report, batch.clips);
              remember(owner, report.takes);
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
