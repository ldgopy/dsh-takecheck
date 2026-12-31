import type { Issue } from "./dialogue.ts";
import { z } from "zod";
import { inputs, dramaBatch, review, dramaInput } from "./inputs.ts";
import type { Context, Outcome } from "./host.ts";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { compare, demo, diagnostics } from "./review.ts";
import { ensureModels, home } from "./models.ts";
import { generate, requestSchema, type Writer } from "./retakes.ts";
import { modelGroups } from "./vision.ts";
import { workbench, reportName, reportBytes } from "./web.ts";
import { EvidenceCache } from "./evidence-cache.ts";

export const name = "takecheck";
export const inject = ["tools", "jobs", "fs"];

const setup = z.strictObject({
  group: z.enum(["speech", "ocr", "person", "product", "vision", "all"]).default("speech"),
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
    "只读联动 dsh-short-drama，按 directory 或 planId + episode 导入成片、原稿、字幕和镜头时间线，定位到原镜头。有台词但无字幕且未开启 OCR 时默认识别原声。不会调用视频生成或修改原片。aiRetakes 需用户明确同意调用默认语言模型。",
  takecheckRetakes:
    "从当前对话最近审片提取逐镜补拍提示词，take 为从 1 开始的版本号。ai=true 会调用 Harness 默认文本模型，仅在用户明确要求时开启，可能计费。不启用 AI 时返回本地草稿。",
  takecheckReview:
    "后台审片，核对本地视频、UTF-8 SRT 和中文口播。script 为纯台词，names 是重点人名或品牌。speech=true 识别原声，默认有稿无字幕且未开启 OCR 时启用。ocr 核对画面文字，person 比对单人脸部，product 比对商品区域。aiRetakes 仅在用户明确要求时调用默认模型。无稿可单查音画。字幕差异不能证明口误。等待任务结果，提示用户打开审片师复核。",
};

// Reports hold scripts and transcripts, so keep only the newest ones.
async function pruneReports(dir: string, keep = 40) {
  const names = (await readdir(dir).catch(() => [])).filter((n) => reportName.test(n));
  if (names.length <= keep) return;
  const aged = await Promise.all(
    names.map(async (name) => ({ name, at: await stat(join(dir, name)).then((s) => s.mtimeMs, () => -1) })),
  );
  aged.sort((a, b) => b.at - a.at);
  await Promise.all(
    aged.slice(keep).map((f) =>
      Promise.all([rm(join(dir, f.name), { force: true }), rm(join(dir, f.name + ".meta"), { force: true })]),
    ),
  );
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
      notes: t.notices,
      visionNotes: t.vision?.notices,
      retakes: t.retakes,
      issues: t.issues.slice(0, 12).map((i, index) => ({ ...i, index: index + 1 })),
    })),
  });
}

// The history routes refuse any file above reportBytes, so a report that would
// exceed it has to be trimmed before it is written rather than saved and then
// silently unreachable. Per-frame scores and per-cut dialogue are re-derivable
// from the media and plan.json, and the workbench reads neither, so they go
// first. The in-memory report the workbench receives keeps every field.
export function serializeReport(report: Awaited<ReturnType<typeof compare>>) {
  const full = JSON.stringify(report);
  if (Buffer.byteLength(full) <= reportBytes) return full;
  const note = "报告超过 " + reportBytes + " 字节，已省略逐帧相似度和各镜头台词副本。";
  const trimmed = JSON.stringify({
    ...report,
    takes: report.takes.map((t) => ({
      ...t,
      notices: [...t.notices, note],
      vision: t.vision && { ...t.vision, scores: [] },
      drama: t.drama && { ...t.drama, cuts: t.drama.cuts.map(({ dialogue, ...cut }) => cut) },
    })),
  });
  if (Buffer.byteLength(trimmed) > reportBytes)
    throw Error("报告超过 " + reportBytes + " 字节，请减少单批视频数量后重新审片");
  return trimmed;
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
    stream: (args) => {
      if (!model) throw Error("默认文本模型已断开");
      return model.stream(args);
    },
  };
  const recent = new Map<string, Issue[][]>();
  function remember(id: string, takes: Awaited<ReturnType<typeof compare>>["takes"]) {
    recent.delete(id);
    recent.set(
      id,
      takes.map((t) => t.issues),
    );
    if (recent.size > 12) recent.delete(recent.keys().next().value!);
  }
  const ui = workbench(writer);
  const cache = process.env.TAKECHECK_CACHE === "0" ? undefined : new EvidenceCache();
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
          return JSON.stringify(await generate(latest, opts, writer, exec.signal));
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
              const report = await compare(batch.clips, batch.options, ctl.signal, progress, cache);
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
              await writeFile(file, serializeReport(report), { flag: "wx", mode: 0o600 });
              // The history list reads this instead of parsing every report. Losing
              // it only costs a slower listing, so it must never fail the review.
              await writeFile(
                file + ".meta",
                JSON.stringify({
                  takes: report.takes.map((t) => ({ name: t.name, duration: t.duration, issues: t.issues.length })),
                }),
                { flag: "wx", mode: 0o600 },
              ).catch(() => {});
              await pruneReports(dir);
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
              done: task().catch((err): Outcome => {
                const detail = String(err).slice(-800);
                // The host keeps no other record of a failed job, so leave one line on stderr.
                console.error("[takecheck] " + label + " · " + detail);
                return { status: ctl.signal.aborted ? "killed" : "failed", detail };
              }),
            };
          },
        });
        return JSON.stringify({ jobId, state: "background", label });
      },
    });
  }
}
