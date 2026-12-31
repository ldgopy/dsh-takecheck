import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { once } from "node:events";
import { Queue, parallel, together } from "../lib/scheduler.js";
import { demo, compare, inspect } from "../lib/review.js";
import { run } from "../lib/media.js";
import { generate } from "../lib/retakes.js";
import { differences } from "../lib/dialogue.js";
import { readDrama } from "../lib/drama.js";

test("a cancelled waiter never runs and cannot leak a slot", async () => {
  const pool = new Queue(1),
    cancelled = new AbortController(),
    signal = AbortSignal.timeout(5000);
  const gate = Promise.withResolvers();
  const log = [];
  const first = pool.run(signal, async () => {
    log.push(1);
    await gate.promise;
    throw Error("first failed");
  });
  const second = pool.run(cancelled.signal, async () => log.push(2));
  const third = pool.run(signal, async () => log.push(3));
  cancelled.abort();
  await assert.rejects(second, /abort/i);
  gate.resolve();
  await assert.rejects(first, /first failed/);
  await third;
  assert.deepEqual(log, [1, 3]);
  assert.equal(await pool.run(signal, async () => true), true);
});
test("resizing a queue changes admission without leaking a slot", async () => {
  const pool = new Queue(2),
    signal = AbortSignal.timeout(5000);
  const peakAt = async (width) => {
    let active = 0,
      peak = 0;
    pool.resize(width);
    await Promise.all(
      [1, 2, 3, 4].map(() =>
        pool.run(signal, async () => {
          peak = Math.max(peak, ++active);
          await wait(5);
          active--;
        }),
      ),
    );
    return peak;
  };
  assert.equal(await peakAt(1), 1);
  assert.equal(await peakAt(2), 2);
  assert.equal(await pool.run(signal, async () => true), true);
});
test(
  "parallel errors abort siblings and await their cleanup before returning",
  { skip: !parallel() },
  async () => {
    let cleaned = false;
    const signal = AbortSignal.timeout(3000);
    await assert.rejects(
      together(signal, [
        async (child) => {
          await once(child, "abort");
          await wait(15);
          cleaned = true;
        },
        async () => {
          throw Error("original error");
        },
      ]),
      /original error/,
    );
    assert.ok(cleaned);
    assert.ok(!signal.aborted);
  },
);
test("results stay ordered across completion and queue boundaries", async () => {
  const signal = AbortSignal.timeout(10000);
  const out = await together(signal, [
    async () => {
      await wait(15);
      return "a";
    },
    async () => "b",
  ]);
  assert.deepEqual(out, ["a", "b"]);
  const d = demo(),
    jobs = [d.clips[1], d.clips[0], d.clips[1]];
  const progress = [];
  const r = await compare(jobs, d.options, signal, (v) => progress.push(v));
  assert.deepEqual(
    r.takes.map((t) => t.name),
    ["take-b.mp4", "take-a.mp4", "take-b.mp4"],
  );
  assert.equal(r.preferred, null);
  assert.match(progress.at(-1), /3\/3/);
  await assert.rejects(compare([], d.options, signal), /1–12/);
});
test("aborting a running child rejects with the original reason", async () => {
  const ctl = new AbortController();
  const pending = run(process.execPath, ["-e", "setTimeout(()=>{},30000)"], ctl.signal);
  const timer = setTimeout(() => ctl.abort(Error("cancel this review")), 120);
  try {
    await assert.rejects(pending, /cancel this review/);
  } finally {
    clearTimeout(timer);
  }
});
test("subtitle overrun on an earlier overlapping cue is detected", async () => {
  const clip = {
    ...demo().clips[0],
    srt: "1\n00:00:01,000 --> 00:00:09,000\nhello\n\n2\n00:00:02,000 --> 00:00:03,000\nworld",
  };
  const take = await inspect(clip, {}, AbortSignal.timeout(10000));
  assert.equal(take.issues.find((i) => i.kind === "timing").start, 1);
});
test("audio word offsets survive thousands separators and long identical transcripts", () => {
  const text = "1,234,567元到站";
  const [issue] = differences(
    "1234567元到店",
    [{ text, start: 0, end: 15, times: Array.from(text, (_, i) => i) }],
    "speech",
  );
  assert.equal(issue.start, text.indexOf("站"));
  const long = "我爱你".repeat(1000);
  assert.deepEqual(differences(long, [{ text: long, start: 0, end: 8 }], "subtitles"), []);
});
test("interrupted text streams cannot silently replace a local draft", async () => {
  const writer = {
    target: () => ({ provider: "test", model: "mock" }),
    async *stream() {
      yield { type: "text-delta", text: "partial" };
    },
  };
  const issue = { kind: "freeze", source: "video", start: 0, end: 1 };
  await assert.rejects(generate([issue], { ai: true }, writer, AbortSignal.timeout(1000)), /完整/);
  await assert.rejects(generate([issue], { ai: true }, writer, AbortSignal.abort()), /abort/i);
});
test("bound expanded dialogue in a repeated short drama cut", () => {
  const plan = JSON.stringify({ shots: [{ id: "scene", dialogue: Array(60).fill("x".repeat(500)) }] });
  const timeline = JSON.stringify({
    segments: Array.from({ length: 11 }, (_, i) => ({ shot: "scene", frames: 24, at: i })),
  });
  assert.throws(() => readDrama({ plan, timeline }, 11), /重复/);
});
