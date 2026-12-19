import { compare, demo } from "../lib/review.js";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
const { clips, options } = demo();
const work = {
  srt: [clips, options],
  speech: [clips.map(({ file }) => ({ file })), { script: options.script, speech: true }],
};
if (process.env.EPISODE) {
  const dir = process.env.EPISODE;
  const read = (name) => readFileSync(join(dir, name), "utf8");
  const episode = [
    {
      file: join(dir, "final.mp4"),
      drama: { plan: read("plan.json"), timeline: read("export.json"), captions: read("captions.ass") },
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
  if (!work[key]) throw Error("Unknown benchmark or missing EPISODE: " + key);
  const [batch, opts] = work[key];
  const times = [];
  let last;
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    const report = await compare(batch, opts, AbortSignal.timeout(900000));
    const ms = Math.round(performance.now() - start);
    times.push(ms);
    const evidence = report.takes.map(({ issues, transcript, vision, checks }) => ({
      issues,
      transcript,
      vision,
      checks,
    }));
    const digest = createHash("sha256").update(JSON.stringify(evidence)).digest("hex").slice(0, 12);
    if (last && last !== digest) throw Error("Results changed between runs");
    last = digest;
    console.log(
      key,
      ms,
      "ms",
      digest,
      report.takes.map((t) => t.issues.length),
      "issues",
      report.takes[0].vision?.samples ?? 0,
      "frames",
    );
  }
  times.sort((a, b) => a - b);
  const mid = Math.floor(rounds / 2);
  if (rounds > 1)
    console.log(key, "median", rounds % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2, "ms");
}
