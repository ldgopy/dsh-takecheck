import assert from "node:assert/strict";
import { demo, compare } from "../lib/review.js";
const d = demo();
const report = await compare(
  d.clips.map(({ file }) => ({ file })),
  { ...d.options, speech: true },
  AbortSignal.timeout(120000),
);
const a = report.takes[0],
  b = report.takes[1];
const n = a.issues.find((x) => x.kind === "number");
assert.equal(n.source, "speech");
assert.equal(n.expected, "9.9元");
assert.match(n.actual, /九十九元|99元/);
assert.ok(n.start >= 2 && n.start < 2.8, JSON.stringify(n));
assert.equal(
  b.issues.some((x) => x.source === "speech"),
  false,
);
assert.equal(report.preferred, 1);
console.log("PASS SenseVoice · actual audio without SRT", n.start, n.expected, n.actual, "preferred", b.name);
