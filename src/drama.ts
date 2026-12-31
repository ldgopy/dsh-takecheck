import { z } from "zod";
import { round, type Issue, type Segment } from "./dialogue.ts";

export const sidecars = z.strictObject({
  plan: z.string().max(300000),
  timeline: z.string().max(300000),
  captions: z.string().max(100000).optional(),
});
export type Sidecars = z.infer<typeof sidecars>;
const id = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/);
const planSchema = z.object({
  shots: z
    .array(z.object({ id, dialogue: z.array(z.string().max(600)).max(100).default([]) }))
    .min(1)
    .max(200),
});
const exportSchema = z.object({
  duration: z.number().positive().optional(),
  segments: z
    .array(
      z.object({
        shot: id,
        at: z.number().nonnegative(),
        frames: z.int().positive(),
        sourceFrame: z.int().nonnegative().default(0),
      }),
    )
    .min(1)
    .max(2000),
});
export type Cut = { shot: string; start: number; end: number; sourceStart: number; dialogue: string[] };
export type Drama = { cuts: Cut[]; script: string; captions: Segment[]; notices: string[] };
function assTime(value: string) {
  // ASS writes centiseconds, but exporters also emit one or three fractional
  // digits, so scale by the digit count instead of rejecting the whole line.
  const parts = value.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
  if (!parts || +parts[2] >= 60 || +parts[3] >= 60) return NaN;
  return round(+parts[1] * 3600 + +parts[2] * 60 + +parts[3] + +parts[4] / 10 ** parts[4].length);
}
export function parseCaptions(ass: string, notices: string[] = []): Segment[] {
  const rows: Segment[] = [];
  // Standard [Events] column order. A [V4+ Styles] Format line names none of
  // these four, so only an [Events] one is ever adopted.
  let at = { start: 1, end: 2, style: 3, text: 9 };
  let skipped = 0;
  const other = new Set<string>();
  for (const line of ass.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    if (key === "format") {
      const names = line
        .slice(colon + 1)
        .split(",")
        .map((s) => s.trim().toLowerCase());
      const start = names.indexOf("start"),
        end = names.indexOf("end"),
        style = names.indexOf("style"),
        text = names.indexOf("text");
      if (start >= 0 && end >= 0 && style >= 0 && text >= 0) at = { start, end, style, text };
      continue;
    }
    if (key !== "dialogue") continue;
    // Splitting after the colon keeps field indexes aligned with the Format names.
    const fields = line.slice(colon + 1).split(",");
    const style = fields[at.style]?.trim() ?? "";
    if (!/^(speech|echo)$/i.test(style)) {
      if (style) other.add(style);
      continue;
    }
    const text = fields
      .slice(at.text)
      .join(",")
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\[Nnh]/g, "")
      .trim();
    const start = assTime(fields[at.start] ?? ""),
      end = assTime(fields[at.end] ?? "");
    if (!text || !(end > start)) {
      skipped++;
      continue;
    }
    rows.push({ text, start, end });
  }
  // A style the reader does not treat as dialogue silently drops lines, so name
  // it: an export that labels speech differently would otherwise look captionless.
  // The list is capped because the style names come from the file, not from us.
  const names = [...other];
  if (names.length)
    notices.push(
      "captions.ass 中未按对白处理的样式：" +
        names.slice(0, 5).join("、") +
        (names.length > 5 ? " 等 " + names.length + " 种" : "") +
        "。",
    );
  if (skipped) notices.push("已跳过 " + skipped + " 行文本为空或时间有误的 captions.ass 对白。");
  return rows.sort((a, b) => a.start - b.start);
}
export function readDrama(raw: Sidecars, duration: number): Drama {
  const { plan, timeline, captions } = sidecars.parse(raw);
  // Whitelist only rendered timing and dialogue. Never resolve filenames embedded in JSON.
  const shots = planSchema.parse(JSON.parse(plan.replace(/^\uFEFF/, ""))).shots;
  const data = exportSchema.parse(JSON.parse(timeline.replace(/^\uFEFF/, "")));
  if (data.duration != null && Math.abs(duration - data.duration) > 0.18)
    throw Error("成片时长与 export.json 不匹配");
  const byId = new Map(shots.map((s) => [s.id, s]));
  if (byId.size !== shots.length) throw Error("plan.json 中有重复镜号");
  const cuts: Cut[] = [],
    script: string[] = [];
  let prev = "",
    total = 0;
  const lengths = new Map(shots.map((s) => [s.id, s.dialogue.join("\n").length]));
  for (const seg of data.segments) {
    const shot = byId.get(seg.shot);
    const end = round(seg.at + seg.frames / 24);
    if (!shot || end > duration + 0.15 || seg.at < (cuts.at(-1)?.end ?? 0) - 0.002)
      throw Error("成片与短剧镜头时间线不匹配 " + seg.shot);
    total += lengths.get(seg.shot)!;
    if (total > 300000) throw Error("剪辑中重复的镜头台词过多，请分段审片");
    if (prev !== seg.shot) script.push(...shot.dialogue);
    prev = seg.shot;
    cuts.push({
      shot: seg.shot,
      start: round(seg.at),
      end,
      sourceStart: round(seg.sourceFrame / 24),
      dialogue: shot.dialogue,
    });
  }
  const notices: string[] = [];
  const rows = parseCaptions(captions ?? "", notices);
  return { cuts, script: script.join("\n"), captions: rows, notices };
}
export function mapShot(issue: Issue, drama?: Drama) {
  const cut = drama?.cuts.find((s) => s.start <= issue.start && s.end > issue.start);
  if (cut) {
    issue.shot = cut.shot;
    issue.sourceAt = round(cut.sourceStart + issue.start - cut.start);
  }
  return cut;
}
