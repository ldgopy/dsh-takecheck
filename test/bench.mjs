import { compare, demo } from "../lib/review.js";
import { differences } from "../lib/dialogue.js";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
const { clips, options } = demo();
const audio = clips.map(({ file }) => ({ file }));
const listen = { script: options.script, speech: true };
const work = {
  srt: [clips, options],
  speech: [audio, listen],
  speech6: [[...audio, ...audio, ...audio], listen],
};
if (process.env.EPISODE || process.env.VIDEO) {
  const dir = process.env.EPISODE;
  const read = (name) => readFileSync(join(dir, name), "utf8");
  const episode = process.env.VIDEO
    ? [{ file: process.env.VIDEO }]
    : [
        {
          file: join(dir, "final.mp4"),
          drama: {
            plan: read("plan.json"),
            timeline: read("export.json"),
            captions: read("captions.ass"),
          },
        },
      ];
  for (const key of ["ocr", "person", "product"]) work[key] = [episode, { [key]: true }];
  work.full = [episode, { person: true, product: true, speech: true, ocr: true }];
}
console.log(process.version, process.platform, availableParallelism(), "logical CPUs");
const args = process.argv.slice(2);
const rounds = Number(process.env.ROUNDS || 1);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 100)
  throw Error("ROUNDS must be between 1 and 100");
for (const key of args.length ? args : Object.keys(work)) {
  const workload = work[key === "recheck" ? "full" : key];
  if (!workload && key !== "text") throw Error("Unknown benchmark or missing EPISODE/VIDEO: " + key);
  const [batch, opts] = workload ?? [];
  const signal = AbortSignal.timeout(900000);
  const script = "今天这杯咖啡只要特价".repeat(300);
  const cues = [{ text: script.slice(0, 1500) + "昨" + script.slice(1501), start: 0, end: 60 }];
  let cache;
  if (key === "recheck") {
    const { EvidenceCache } = await import("../lib/evidence-cache.js");
    cache = new EvidenceCache();
    await compare(batch, opts, signal, undefined, cache);
  }
  const times = [];
  let last;
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    const report =
      key === "text"
        ? { takes: [{ issues: differences(script, cues, "subtitles") }] }
        : await compare(batch, opts, AbortSignal.timeout(900000), undefined, cache);
    const ms = +(performance.now() - start).toFixed(2);
    times.push(ms);
    const evidence = report.takes.map(({ issues, transcript, vision, checks }) => ({
      issues,
      transcript,
      vision: vision && { ...vision, backend: undefined },
      checks,
    }));
    const digest = createHash("sha256").update(JSON.stringify(evidence)).digest("hex").slice(0, 12);
    // Separate decisions and timestamps from backend-dependent similarity scores.
    const findings = evidence.map(({ issues, transcript, vision, checks }) => ({
      issues: issues.map(({ score, ...issue }) => issue),
      transcript,
      checks,
      ocr: vision?.ocr,
      frames: vision?.samples,
    }));
    const decisions = createHash("sha256").update(JSON.stringify(findings)).digest("hex").slice(0, 12);
    if (last && last !== digest) throw Error("Results changed between runs");
    last = digest;
    console.log(
      key,
      ms,
      "ms",
      digest,
      "findings",
      decisions,
      report.takes.map((t) => t.issues.length),
      "issues",
      report.takes[0].vision?.samples ?? 0,
      "frames",
      report.takes[0].vision?.backend ?? "",
    );
  }
  times.sort((a, b) => a - b);
  const mid = Math.floor(rounds / 2);
  if (rounds > 1)
    console.log(key, "median", rounds % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2, "ms");
}
