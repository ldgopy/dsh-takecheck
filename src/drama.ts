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
export type Drama = { cuts: Cut[]; script: string; captions: Segment[] };
function assTime(value: string) {
  const parts = value.trim().match(/^(\d+):([0-5]\d):([0-5]\d)\.(\d{2})$/);
  if (!parts) throw Error("captions.ass 对白时间格式有误");
  return round(+parts[1] * 3600 + +parts[2] * 60 + +parts[3] + +parts[4] / 100);
}
export function parseCaptions(ass: string): Segment[] {
  const rows: Segment[] = [];
  for (const line of ass.split(/\r?\n/)) {
    if (!line.startsWith("Dialogue:")) continue;
    const fields = line.split(",");
    if (!/^(speech|echo)$/i.test(fields[3]?.trim())) continue;
    const text = fields
      .slice(9)
      .join(",")
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\[Nnh]/g, "")
      .trim();
    const start = assTime(fields[1]),
      end = assTime(fields[2]);
    if (text && end > start) rows.push({ text, start, end });
  }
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
  return { cuts, script: script.join("\n"), captions: parseCaptions(captions ?? "") };
}
export function mapShot(issue: Issue, drama?: Drama) {
  const cut = drama?.cuts.find((s) => s.start <= issue.start && s.end > issue.start);
  if (cut) {
    issue.shot = cut.shot;
    issue.sourceAt = round(cut.sourceStart + issue.start - cut.start);
  }
  return cut;
}
