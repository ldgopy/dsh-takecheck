import test from "node:test";
import assert from "node:assert/strict";
import { parseSrt, differences } from "../lib/dialogue.js";
import { events, pcmBytes } from "../lib/media.js";
import { compare, demo, best, inspect } from "../lib/review.js";
import { workbench, reportBytes } from "../lib/web.js";
import { serializeReport } from "../lib/index.js";
import { createServer } from "node:http";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";

const cue = (text, start = 1, end = 3) => ({ text, start, end });
const diff = (a, b, names) => differences(a, [cue(b)], "speech", names);
test("Chinese sums, discounts, years and punctuation align", () => {
  for (const [a, b] of [
    ["售价9.9元。", "售价九块九！"],
    ["保修2年", "保修两年"],
    ["只要99元", "只要九十九元"],
    ["１,２９９.５０元", "一千二百九十九点五元"],
    ["下午3点", "下午三点"],
    ["1998年", "一九九八年"],
  ])
    assert.deepEqual(diff(a, b), [], a);
  assert.equal(diff("只要9.9元", "只要九十九元")[0].actual, "九十九元");
  assert.deepEqual(diff("9.9 元", "九块九"), []);
  assert.deepEqual(diff("-2度", "负二度"), []);
  assert.equal(diff("负二度", "二度")[0].kind, "number");
  assert.equal(diff("买一送一", "买一送二")[0].kind, "number");
});
test("colloquial numerals keep their implied place value", () => {
  for (const [a, b] of [
    ["35000", "三万五"],
    ["1200", "一千二"],
    ["250", "2百5"],
    ["15000", "一万五"],
    ["125000", "十二万五"],
    ["110", "一百一"],
    ["12300", "1万2千3"],
    ["120000000", "一亿二"],
    ["35000", "三万五千"],
    ["30005", "三万零五"],
    ["1200", "一千二百"],
    ["53", "五十三"],
  ])
    assert.deepEqual(diff(a, b), [], a + " / " + b);
  assert.equal(diff("35000", "三万零五")[0].kind, "number");
});
test("high impact negatives, named entities and same-sound characters", () => {
  assert.equal(diff("不要加糖", "要加糖")[0].kind, "negative");
  assert.equal(diff("欢迎张伟", "欢迎张炜", ["张伟"])[0].kind, "keyword");
  assert.equal(diff("我姓李", "我姓里")[0].kind, "homophone");
  assert.equal(diff("现在立刻出发", "现在出发")[0].kind, "missing");
  assert.equal(diff("现在出发", "现在立即出发")[0].kind, "extra");
});
test("a block never hides a missing negation behind a number or a name", () => {
  const both = diff("只要9.9元不要加糖", "只要九十九元要加糖");
  assert.deepEqual(
    both.map((x) => x.kind),
    ["number", "negative"],
  );
  assert.equal(both[0].expected, "9.9元");
  assert.equal(both[1].expected, "不");
  assert.deepEqual(
    diff("9.9元不加糖", "九十九元加糖").map((x) => x.kind),
    ["number", "negative"],
  );
  const named = diff("张伟9.9元", "张炜九十九元", ["张伟"]);
  assert.ok(named.some((x) => x.kind === "keyword"));
  assert.ok(named.some((x) => x.kind === "number"));
  for (const ch of "莫甭毋弗否") assert.equal(diff("加糖", ch + "加糖")[0].kind, "negative");
});
test("subtitles tolerate BOM, line breaks and variable segmentation", () => {
  const srt =
    "\uFEFF1\r\n00:00:00,040 --> 00:00:02,260\r\n<i>欢迎</i>\r\n大家\r\n\r\n2\r\n00:00:03.100 --> 00:00:06.000\r\n来店里见";
  const cues = parseSrt(srt);
  assert.equal(cues[0].start, 0.04);
  assert.equal(cues[1].end, 6);
  assert.deepEqual(differences("欢迎大家，来店里见！", cues, "subtitles"), []);
  const [issue] = differences("欢迎大家，来店里看", cues, "subtitles");
  assert.equal(issue.start, 3.1);
  assert.equal(issue.end, 6);
  assert.equal(issue.source, "subtitles");
  // Exported subtitles drop the fraction, use single digits or four millisecond digits.
  assert.deepEqual(parseSrt("1\n0:0:1 --> 0:0:2\n你好"), [{ start: 1, end: 2, text: "你好" }]);
  assert.deepEqual(parseSrt("1\n00:00:01,1234 --> 00:00:02,5000\n你好"), [
    { start: 1.123, end: 2.5, text: "你好" },
  ]);
  for (const s of ["", "bogus", "00:00:02,000 --> 00:00:01,000\n反向"]) assert.throws(() => parseSrt(s));
});
test("one unusable cue is skipped and reported instead of failing the whole file", () => {
  const notices = [];
  const cues = parseSrt(
    [
      "1",
      "00:00:01,000 --> 00:00:02,000",
      "你好",
      "",
      "2",
      "00:00:05,000 --> 00:00:04,000",
      "反向",
      "",
      "3",
      "00:00:06,000 --> 00:00:07,000",
      "",
      "",
      "4",
      "00:00:99,000 --> 00:01:00,000",
      "分秒越界",
      "",
      "5",
      "00:00:08,000 --> 00:00:09,000",
      "再见",
    ].join("\n"),
    notices,
  );
  // The reversed, textless and out-of-range cues go; the usable ones survive.
  assert.deepEqual(
    cues.map((c) => c.text),
    ["你好", "再见"],
  );
  assert.equal(notices.length, 1);
  assert.match(notices[0], /3 段/);
  // A later cue may not start before an earlier one, so it is dropped too.
  const ordered = parseSrt("1\n00:00:05,000 --> 00:00:06,000\n晚\n\n2\n00:00:01,000 --> 00:00:02,000\n早");
  assert.deepEqual(
    ordered.map((c) => c.text),
    ["晚"],
  );
  // Nothing usable at all is still an error rather than an empty comparison.
  assert.throws(
    () => parseSrt("1\n00:00:05,000 --> 00:00:04,000\n反向\n\n2\n00:00:03,000 --> 00:00:02,000\n也反向"),
    /可用/,
  );
});
test("the PCM cap leaves headroom above the longest clip the probe accepts", () => {
  // 600 s of 16 kHz mono float32 is exactly 38,400,000 bytes. Decoder frame
  // padding adds samples, so a cap set to that figure rejects a legal input.
  assert.ok(pcmBytes > 600 * 16000 * 4, "pcm cap must exceed the 600 s payload");
});
test("a saved report never exceeds the cap the history routes enforce", () => {
  const take = (extra) => ({
    name: "take.mp4",
    duration: 8,
    checks: ["video"],
    issues: [],
    notices: [],
    vision: undefined,
    drama: undefined,
    transcript: undefined,
    subtitles: undefined,
    ...extra,
  });
  const report = (takes) => ({ version: "0.2.2", script: undefined, takes, preferred: null });
  const small = report([take({ notices: [] })]);
  // A report under the cap is written verbatim, notices and evidence intact.
  assert.equal(serializeReport(small), JSON.stringify(small));
  // Per-frame scores and per-cut dialogue are the re-derivable bulk.
  const bulky = take({
    vision: {
      scores: Array.from({ length: 200000 }, (_, i) => ({ at: i, person: 0.5, product: 0.5 })),
      notices: [],
    },
    drama: { cuts: [{ shot: "s1", start: 0, end: 1, sourceStart: 0, dialogue: ["台词".repeat(50000)] }] },
  });
  const written = serializeReport(report([bulky]));
  assert.ok(Buffer.byteLength(written) <= reportBytes, "trimmed report must fit the history cap");
  const parsed = JSON.parse(written);
  assert.equal(parsed.takes[0].vision.scores.length, 0);
  assert.equal(parsed.takes[0].drama.cuts[0].dialogue, undefined);
  assert.ok(parsed.takes[0].notices.some((n) => /省略/.test(n)), "trimming must be reported");
  // A report that cannot fit even after trimming fails loudly instead of being
  // saved and then silently unreachable from the history list.
  const huge = take({ issues: [{ retake: "补拍".repeat(4000000) }] });
  assert.throws(() => serializeReport(report([huge])), /字节/);
});
test("word offsets survive number normalization", () => {
  const result = differences("共9.9元", [{ ...cue("共九十九元"), times: [1, 1.3, 1.7, 1.9, 2] }], "speech");
  assert.equal(result[0].start, 1.3);
  assert.equal(result[0].end, 3);
  assert.throws(() => diff("a".repeat(4000), "a"), /3000/);
});
test("trailing freezes, silence and duplicate black intervals", () => {
  const list = events(
    "black_start:1 black_end:3 black_duration:2\nfreeze_start: 1\nfreeze_end: 3\nsilence_start: 4\nfreeze_start: 6",
    { duration: 8, audio: true },
  );
  assert.deepEqual(
    list.map((x) => [x.kind, x.end]),
    [
      ["black", 3],
      ["silence", 8],
      ["freeze", 8],
    ],
  );
  assert.equal(events("", { duration: 8, audio: false })[0].kind, "noAudio");
});
test("real clip pair, traceable evidence and no ranking for incomparable checks", async () => {
  const d = demo(),
    signal = AbortSignal.timeout(40000);
  const { takes, preferred } = await compare(d.clips, d.options, signal);
  assert.equal(preferred, 1);
  assert.deepEqual(
    takes[0].issues.map((x) => x.kind),
    ["number", "freeze", "silence", "black"],
  );
  assert.equal(takes[0].issues[0].source, "subtitles");
  assert.equal(takes[0].issues[3].start, 7.25);
  assert.deepEqual(
    takes[1].issues.map((x) => x.kind),
    ["silence"],
  );
  assert.equal(best([takes[1], takes[1]]), null);
  assert.equal(best([takes[0], { ...takes[1], checks: ["video"] }]), null);
  await assert.rejects(inspect({ file: d.clips[0].file }, d.options, signal), /SRT/);
  await assert.rejects(inspect(d.clips[0], d.options, AbortSignal.abort()), /abort/i);
});
test("authenticated-only route, range playback, bad uploads and cleanup", async () => {
  const { route, expose } = workbench();
  assert.equal(route.auth, "required");
  const server = createServer(route.handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/takecheck";
  const temp = () =>
    readdirSync(tmpdir())
      .filter((n) => n.startsWith("takecheck-"))
      .sort();
  try {
    assert.equal((await fetch(base + "/inspect", { method: "POST", body: "bad" })).status, 403);
    assert.equal((await fetch(base + "/video/x")).status, 404);
    assert.equal((await fetch(base + "/../package.json")).status, 404);
    const initial = temp();
    const response = await fetch(base + "/inspect", {
      method: "POST",
      headers: { "X-Takecheck": "1" },
      body: JSON.stringify({ name: "video.mp4", options: {} }) + "\ninvalid",
    });
    assert.equal(response.status, 400);
    assert.deepEqual(temp(), initial);
    const d = demo();
    const upload = async (file, srt) => {
      const header = JSON.stringify({ name: "same-name.mp4", options: d.options, srt });
      const res = await fetch(base + "/inspect", {
        method: "POST",
        headers: { "X-Takecheck": "1" },
        body: Buffer.concat([Buffer.from(header + "\n"), readFileSync(file)]),
      });
      assert.equal(res.status, 200);
      return res.json();
    };
    const [a, b] = d.clips;
    const original = await upload(a.file, a.srt);
    const corrected = await upload(a.file, b.srt);
    const replaced = await upload(b.file, b.srt);
    assert.notEqual(original.reviewId, corrected.reviewId);
    assert.equal(original.issues[0].kind, "number");
    assert.deepEqual(corrected.issues.map((i) => i.kind), ["freeze", "silence", "black"]);
    assert.deepEqual(replaced.issues.map((i) => i.kind), ["silence"]);
    assert.deepEqual(temp(), initial);
    expose({ takes: [{ name: "clip.mp4" }] }, d.clips);
    const latest = await (await fetch(base + "/latest")).json();
    const url = new URL(latest.takes[0].url, base);
    const range = await fetch(url, { headers: { range: "bytes=0-31" } });
    assert.equal(range.status, 206);
    assert.equal((await range.arrayBuffer()).byteLength, 32);
    assert.equal((await fetch(url, { headers: { range: "bytes=9999999-" } })).status, 416);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
