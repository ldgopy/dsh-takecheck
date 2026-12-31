import { z } from "zod";
import { differences, type Issue, type Segment } from "./dialogue.ts";
import { ensureModels, groups, modelsReady, type Group } from "./models.ts";
import type { MediaInfo } from "./media.ts";
import { visionQueue } from "./scheduler.ts";
import type { RawEvidence } from "./evidence-cache.ts";
import { VisionBatch } from "./vision-batch.ts";

export const visualOptions = {
  ocr: z.boolean().optional().describe("识别画面下半部的内嵌字幕"),
  ocrTop: z
    .number()
    .min(0.5)
    .max(0.9)
    .optional()
    .describe("字幕上边界占画面高度的比例，默认 0.68，可调整到 0.50–0.90"),
  person: z.boolean().optional().describe("检查同一主角的单人镜头，跳过多人及不清晰的脸"),
  product: z.boolean().optional().describe("比对同一商品的固定展示区域"),
  referenceAt: z
    .number()
    .min(0)
    .max(600)
    .optional()
    .describe("人物和商品在片内的参考秒数，需清晰单人画面或商品特写"),
  productRegion: z
    .array(z.number().min(0).max(1))
    .length(4)
    .optional()
    .describe("商品区域 [左,上,宽,高]，均为画面比例，默认中央 70%"),
};
export const visualSchema = z.strictObject(visualOptions);
export type VisualOptions = z.infer<typeof visualSchema>;
export type Reading = Segment & { confidence: number };
export type Evidence = {
  backend: "native" | "wasm";
  samples: number;
  interval: number;
  ocr: Reading[];
  person?: { referenceAt?: number; eligible: number; skipped: number; compared: number };
  product?: { referenceAt?: number; eligible: number; skipped: number; compared: number };
  scores: { at: number; person?: number; product?: number }[];
  notices: string[];
};
export type VisionInput = { file: string; info: MediaInfo; opts: VisualOptions };
export const modelGroups = Object.keys(groups) as Group[];

// One inference process per plugin instance, released after five idle minutes
// so a recheck reuses the loaded sessions without pinning them for the session.
let batch: VisionBatch | undefined;
let idle: NodeJS.Timeout | undefined;
function acquire() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    const stale = batch;
    batch = undefined;
    void stale?.close();
  }, 5 * 60 * 1000).unref();
  return (batch ??= new VisionBatch());
}
export async function resources(signal: AbortSignal) {
  const ready = await Promise.all(modelGroups.map((group) => modelsReady(group, signal)));
  return Object.fromEntries(
    modelGroups.map((group, i) => [
      group,
      { present: ready[i], bytes: groups[group].reduce((s, x) => s + x[1], 0) },
    ]),
  );
}
export function validateVisual(opts: VisualOptions, duration: number) {
  if (opts.referenceAt != null && opts.referenceAt >= duration) throw Error("参考帧时间必须小于视频时长");
  if (opts.productRegion) {
    const [x, y, w, h] = opts.productRegion;
    if (!opts.product || w < 0.05 || h < 0.05 || x + w > 1.00001 || y + h > 1.00001)
      throw Error("商品区域必须在画面内，宽高至少为 5%");
  }
}
export function matchOCR(cues: Reading[], reference: string, names: string[] | undefined, notices: string[]) {
  if (!cues.length || !reference.trim()) return [];
  const count = (s: string) => (s.match(/[\p{N}\p{L}]/gu) ?? []).length;
  const total = count(reference);
  if (total === 0) return [];
  const seen = count(cues.map((c) => c.text).join(""));
  // A short line loses a larger share to one missed sample, so scale the floor.
  const floor = total < 12 ? total * 0.25 : total * 0.45;
  if (seen < floor || seen > total * 2.2 || seen > 3000 || total > 3000) {
    notices.push("识别到的文字与参照文本覆盖差异较大，保留 OCR 记录，请直接核对画面。");
    return [];
  }
  const errors = differences(reference, cues, "ocr", names);
  // Sampling can miss a short subtitle. Never present a gap in OCR as missing speech.
  if (errors.some((e) => !e.actual)) notices.push("未读到的文字可能在抽帧间隔内，不能据此认定漏读。");
  return errors.filter((e) => !!e.actual);
}

export async function visualReview(
  file: string,
  info: MediaInfo,
  raw: VisualOptions,
  signal: AbortSignal,
  cached?: RawEvidence["visual"],
) {
  const opts = visualSchema.parse({
    ocr: raw.ocr,
    ocrTop: raw.ocrTop,
    person: raw.person,
    product: raw.product,
    referenceAt: raw.referenceAt,
    productRegion: raw.productRegion,
  });
  validateVisual(opts, info.duration);
  const key = JSON.stringify([opts, process.env.TAKECHECK_VISION_BACKEND]);
  // A recheck must not rehash the models when the cached evidence already fits.
  if (cached?.key === key) return cached;
  for (const group of ["person", "product", "ocr"] as const)
    if (opts[group]) await ensureModels(signal, false, undefined, group);
  const data: VisionInput = { file, info, opts };
  const result = await visionQueue.run(signal, () => acquire().run(data, signal));
  const { vision, issues } = JSON.parse(result) as { vision: Evidence; issues: Issue[] };
  return { key, vision, issues };
}
