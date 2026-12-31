import { execFileSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mapShot, readDrama, parseCaptions } from "../lib/drama.js";
import { generate, draft } from "../lib/retakes.js";
import { matchOCR, validateVisual } from "../lib/vision.js";
import { apply } from "../lib/index.js";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
const data = {
  plan: JSON.stringify({
    shots: [
      { id: "a", dialogue: ["单价9.9元"] },
      { id: "b", dialogue: ["请查收"] },
    ],
  }),
  timeline: JSON.stringify({
    duration: 7,
    segments: [
      { shot: "a", at: 0, frames: 48, sourceFrame: 24 },
      { shot: "a", at: 2, frames: 24, sourceFrame: 96 },
      { shot: "b", at: 5, frames: 48, sourceFrame: 12 },
    ],
  }),
  captions:
    "Dialogue: 1,0:00:03.00,0:00:05.00,title,,0,0,0,,第一集\nDialogue: 1,0:00:05.00,0:00:07.00,speech,,0,0,0,,{\\pos(12,22)}请\\N查收",
};
test("Short Drama · trimmed and repeated shots + title gap + ASS styles", () => {
  const d = readDrama(data, 7);
  assert.equal(d.script, "单价9.9元\n请查收");
  assert.deepEqual(d.captions, [{ start: 5, end: 7, text: "请查收" }]);
  assert.equal(mapShot({ start: 4 }, d), undefined);
  const item = { start: 2.25, end: 3, kind: "number", expected: "9.9元", source: "speech" };
  const cut = mapShot(item, d);
  assert.equal(item.shot, "a");
  assert.equal(item.sourceAt, 4.25);
  assert.match(draft(item, cut), /单价9.9元/);
  assert.throws(() => readDrama(data, 9), /时长/);
  assert.throws(
    () => readDrama({ ...data, timeline: data.timeline.replace('"shot":"b"', '"shot":"x"') }, 7),
    /镜头/,
  );
});
test("captions.ass follows its own Format row and reports what it skipped", () => {
  const notices = [];
  const rows = parseCaptions(
    [
      "[V4+ Styles]",
      // A styles Format row must not be mistaken for the events one.
      "Format: Name, Fontname, Fontsize, BorderStyle, Alignment",
      "Style: speech,Microsoft YaHei,42,1,2",
      "[Events]",
      // Column order differs from the ASS default, so indexes must come from here.
      "Format: Layer, Style, Start, End, Text",
      "Dialogue: 0,speech,0:00:01.0,0:00:03.50,你好,世界",
      "Dialogue: 0,echo,0:00:04.000,0:00:05.25,再见",
      "Dialogue: 0,title,0:00:06.00,0:00:07.00,第一集",
      "Dialogue: 0,speech,0:00:0X.00,0:00:09.00,时间有误",
      "Dialogue: 0,speech,0:00:08.00,0:00:08.00,零时长",
    ].join("\n"),
    notices,
  );
  // One and three fractional digits scale by digit count; a comma inside Text survives.
  assert.deepEqual(rows, [
    { text: "你好,世界", start: 1, end: 3.5 },
    { text: "再见", start: 4, end: 5.25 },
  ]);
  assert.equal(notices.length, 2);
  // A style the reader ignores would otherwise make an export look captionless.
  assert.match(notices[0], /title/);
  assert.match(notices[1], /2 行/);
  // The default column order still applies when no Format row is present.
  assert.deepEqual(parseCaptions("Dialogue: 1,0:00:01.00,0:00:02.00,speech,,0,0,0,,默认"), [
    { text: "默认", start: 1, end: 2 },
  ]);
  // readDrama carries the notices through to the reviewer.
  assert.match(readDrama(data, 7).notices[0], /title/);
});
test("OCR never interprets missing sample coverage as a spoken error", () => {
  const notices = [];
  assert.deepEqual(matchOCR([{ start: 1, end: 2, text: "好" }], "欢迎光临咖啡屋", [], notices), []);
  assert.ok(notices.length > 0);
  const issue = matchOCR([{ start: 2, end: 4, text: "只要99元" }], "只要9.9元", [], [])[0];
  assert.equal(issue.kind, "number");
  assert.equal(issue.source, "ocr");
  assert.equal(issue.start, 2);
  assert.throws(() => validateVisual({ referenceAt: 10 }, 10));
  assert.throws(() => validateVisual({ product: true, productRegion: [0.7, 0.4, 0.4, 0.5] }, 10));
});
test("AI sends bounded text to the selected model only on request and preserves the fallback", async () => {
  let requests = 0;
  const signal = AbortSignal.timeout(5000);
  const issues = [
    {
      kind: "number",
      expected: "9.9元",
      actual: "99元",
      start: 1,
      end: 3,
      shot: "shot1",
      source: "speech",
      file: "sensitive.mp4",
      vector: [12],
    },
  ];
  const writer = {
    target: () => ({ model: "mock", provider: "fixture" }),
    async *stream(body) {
      requests++;
      assert.match(JSON.stringify(body.messages), /9.9元/);
      assert.doesNotMatch(JSON.stringify(body), /sensitive|vector/);
      assert.equal(body.tools, undefined);
      yield { type: "reasoning-delta", text: "private" };
      yield { type: "text-delta", index: 1, text: "重拍" };
      yield { type: "block-end", index: 1, block: { type: "text", text: "重拍 shot1" } };
      yield { type: "finish", reason: "stop" };
    },
  };
  const local = await generate(issues, {}, writer, signal);
  assert.equal(requests, 0);
  assert.match(local.text, /9\.9元/);
  assert.equal((await generate(issues, { ai: true }, writer, signal)).text, "重拍 shot1");
  assert.equal(requests, 1);
  await assert.rejects(generate(issues, { ai: true }, undefined, signal), /模型/);
  await assert.rejects(generate(issues, { indices: [3] }, writer, signal), /序号/);
});
test("plan ID lookup is read-only and uses the calling agent", async () => {
  const tools = new Map();
  const calls = [];
  const api = {
    execute: async (args, exec) => {
      calls.push([args, exec.agent.id]);
      return JSON.stringify({
        episodes: [{ number: 3, video: join(process.cwd(), "examples", "final.mp4") }],
      });
    },
  };
  const ctx = {
    inject() {},
    fs: { lstat: async () => null },
    tools: {
      register: (t) => tools.set(t.name, t),
      get: (name, agent) => {
        assert.equal(name, "dramaStatus");
        assert.equal(agent.id, "a");
        return api;
      },
    },
  };
  apply(ctx);
  assert.equal(tools.size, 6);
  const planId = "l" + "5".repeat(24);
  const exec = { agent: { id: "a" }, signal: AbortSignal.timeout(1000) };
  await assert.rejects(tools.get("takecheckDrama").execute({ planId, episode: 2 }, exec), /final.mp4/);
  await assert.rejects(tools.get("takecheckDrama").execute({ planId, episode: 3 }, exec), /绝对路径/);
  assert.deepEqual(calls, [
    [{ planId }, "a"],
    [{ planId }, "a"],
  ]);
});
test("market entry and screenshots match plugin metadata", () => {
  const meta = JSON.parse(readFileSync("package.json"));
  const slug = "ldgopy__" + meta.name;
  const entry = parse(readFileSync("data/plugins/" + slug + ".yml", "utf8"));
  assert.equal(entry.name, slug.replace("__", "/"));
  assert.equal(entry.url, "https://github.com/" + entry.name);
  assert.equal(entry.category, "vision");
  assert.match(entry.description.en, /^[^\n]+\.$/);
  assert.match(entry.description.zh, /^[^\n]+。$/);
  const images = JSON.parse(readFileSync("screenshots.json"));
  assert.ok(images.length >= 1 && images.length <= 8);
  for (const file of images) {
    assert.match(file, /^docs\/[\w-]+\.png$/);
    assert.ok(existsSync(file));
  }
  assert.ok(existsSync("docs/icon-180.png"));
  for (const file of ["ort.node.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"])
    assert.ok(existsSync("lib/ort/" + file));
  assert.ok(existsSync(meta.dsh.bundle.patch));
  assert.ok(existsSync("README.en.md"));
  assert.ok(existsSync("README.md"));
});
test(
  "prebuilt package includes all runtime entry points without model or dev artifacts",
  { skip: !process.env.npm_execpath },
  () => {
    const [pkg] = JSON.parse(
      execFileSync(
        process.execPath,
        [process.env.npm_execpath, "pack", "--dry-run", "--ignore-scripts", "--json"],
        { encoding: "utf8", windowsHide: true },
      ),
    );
    const files = new Set(pkg.files.map((f) => f.path));
    for (const file of [
      "lib/index.js",
      "lib/inputs.js",
      "lib/ranking.js",
      "lib/scheduler.js",
      "lib/evidence-cache.js",
      "lib/speech-batch.js",
      "lib/vision-frame.js",
      "lib/vision-worker.js",
      "lib/vision-batch.js",
      "lib/ort/ort.node.min.mjs",
      "lib/ort/ort-wasm-simd-threaded.mjs",
      "lib/ort/ort-wasm-simd-threaded.wasm",
      "lib/ort/native/package.json",
      "lib/ort/native/dist/index.js",
      "lib/ort/native/bin/napi-v6/win32/x64/onnxruntime.dll",
      "lib/ort/native/bin/napi-v6/linux/x64/libonnxruntime.so.1",
      "lib/ort/native/bin/napi-v6/darwin/arm64/libonnxruntime.1.25.1.dylib",
      "ui/app.js",
      "ui/client.js",
      "ui/index.html",
      "locale/en.json",
      "locale/zh.json",
      "cordis.yml",
      "README.en.md",
      "third-party/onnxruntime/LICENSE",
    ])
      assert.ok(files.has(file), file);
    for (const arch of ["win32/x64", "linux/x64", "darwin/arm64"])
      assert.ok(files.has(`lib/ort/native/bin/napi-v6/${arch}/onnxruntime_binding.node`));
    for (const file of files)
      assert.doesNotMatch(file, /^\.tmp\/|^test\/|^src\/|\.onnx$|\.env$|ort\.wasm\.bundle|DirectML|cuda/i);
  },
);
