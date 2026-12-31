import assert from "node:assert/strict";
import test from "node:test";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { differences } from "../lib/dialogue.js";
import { EvidenceCache, fileKey } from "../lib/evidence-cache.js";
import { demo, inspect } from "../lib/review.js";
import { SpeechBatch } from "../lib/speech-batch.js";

test("narrow and expanded alignment preserve repeated-word ties and word times", () => {
  const compare = (script, text) =>
    differences(script, [{ text, start: 0, end: text.length, times: [...text].map((_, i) => i) }], "speech");
  // The old dense traceback consumes matching tokens from the right.
  assert.equal(compare("ha".repeat(60), "ha".repeat(61))[0].start, 0);
  const common = Array.from({ length: 500 }, (_, i) => String.fromCodePoint(0xac00 + i)).join("");
  for (const shift of [8, 9, 32, 33, 150]) {
    const left = "a".repeat(shift),
      right = "c".repeat(shift);
    assert.deepEqual(
      compare(left + common, common + right).map(({ kind, start, end }) => [kind, start, end]),
      [
        ["missing", 0, 0],
        ["extra", 500, 500 + shift],
      ],
    );
  }
  const text = "里".repeat(3000);
  const [issue] = compare(text, text.slice(0, 1499) + "李" + text.slice(1500));
  assert.equal(issue.kind, "homophone");
  assert.equal(issue.start, 1499);
  assert.equal(issue.end, 1500);
  assert.equal(compare("只有原稿", "")[0].kind, "missing");
});

test("evidence cache is bounded, evicts the least recently used and hides mutable evidence", () => {
  const cache = new EvidenceCache();
  for (let i = 0; i < 12; i++) cache.put(String(i), { issues: [{ start: i }] });
  const data = cache.get("0");
  data.issues[0].start = -1;
  assert.equal(cache.get("0").issues[0].start, 0);
  // Reading "0" again must keep it alive past the next insertion.
  cache.put("12", data);
  data.issues.length = 0;
  assert.equal(cache.get("1"), undefined);
  assert.equal(cache.get("12").issues.length, 1);
  assert.equal(cache.get("0").issues[0].start, 0);
});

test("rechecking a file reapplies script and subtitle changes and invalidates replaced media", async () => {
  const { clips, options } = demo();
  const cache = new EvidenceCache();
  const dir = await mkdtemp(join(tmpdir(), "tc-recheck-"));
  const file = join(dir, "video.mp4");
  const signal = AbortSignal.timeout(30000);
  const check = (srt, opts = options) => inspect({ file, srt }, opts, signal, { cache });
  try {
    await copyFile(clips[0].file, file);
    const first = await check(clips[0].srt);
    assert.equal(first.issues[0].kind, "number");
    first.issues.length = 0;
    const key = await fileKey(file);
    assert.ok(cache.get(key).issues.every((i) => !i.retake && i.source !== "subtitles"));
    const corrected = await check(clips[1].srt);
    assert.deepEqual(
      corrected.issues.map((i) => i.kind),
      ["freeze", "silence", "black"],
    );
    const newScript = { script: options.script.replace("9.9", "99") };
    assert.deepEqual((await check(clips[0].srt, newScript)).issues, corrected.issues);
    await copyFile(clips[1].file, file);
    assert.notEqual(await fileKey(file), key);
    assert.deepEqual(
      (await check(clips[1].srt)).issues.map((i) => i.kind),
      ["silence"],
    );
    await writeFile(file, "broken");
    await assert.rejects(check(clips[1].srt));
    await assert.rejects(inspect(clips[0], options, AbortSignal.abort(), { cache }), /abort/i);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 8 });
  }
});

test("cancelling a speech worker also releases a cancelled waiter", async () => {
  const batch = new SpeechBatch();
  const ctl = new AbortController();
  const run = () => batch.run(demo().clips[0].file, ctl.signal);
  try {
    const first = run(),
      second = run();
    await Promise.resolve();
    ctl.abort(Error("cancel batch"));
    await Promise.all([assert.rejects(first, /cancel batch/), assert.rejects(second, /cancel batch/)]);
  } finally {
    await batch.close();
  }
});
