import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { compare } from "../lib/review.js";
import { ffmpeg } from "../lib/media.js";
import { ensureModels } from "../lib/models.js";
import { EvidenceCache } from "../lib/evidence-cache.js";
import sharp from "sharp";

const signal = AbortSignal.timeout(240000);
for (const g of ["ocr", "person", "product"]) await ensureModels(signal, false, undefined, g);
const tmp = resolve(tmpdir()),
  dir = mkdtempSync(join(tmp, "takecheck-vision-"));
try {
  const card = Buffer.from(
    '<svg width="960" height="540" xmlns="http://www.w3.org/2000/svg"><rect width="960" height="540" fill="#153c3c"/><rect width="310" height="300" x="325" y="72" rx="10" fill="#9ada9b"/><rect width="310" height="56" x="325" y="72" fill="#386940"/><path fill="#fefdef" d="M480 280Q370 260 392 174Q500 200 480 280M480 280Q595 260 568 174Q457 200 480 280"/><text font-family="Arial" font-weight="bold" font-size="38" x="434" y="330" fill="#18372f">TEA</text></svg>',
  );
  await sharp(card).png().toFile(join(dir, "box.png"));
  writeFileSync(
    join(dir, "sub.ass"),
    "[Script Info]\nScriptType: v4.00+\nPlayResX: 960\nPlayResY: 540\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: speech,Microsoft YaHei,42,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3,0,2,20,20,35,1\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:03.80,speech,,0,0,0,,今天这杯咖啡只要九十九元\nDialogue: 0,0:00:04.10,0:00:07.10,speech,,0,0,0,,下午三点来店里见\n",
  );
  const file = join(dir, "final.mp4");
  execFileSync(
    ffmpeg,
    [
      "-v",
      "error",
      "-i",
      resolve("examples/take-a.mp4"),
      "-loop",
      "1",
      "-i",
      "box.png",
      "-filter_complex",
      "[0:v][1:v]overlay=enable='between(t,4,6.99)':shortest=1,ass=sub.ass[v]",
      "-map",
      "[v]",
      "-map",
      "0:a",
      "-t",
      "8",
      "-pix_fmt",
      "yuv420p",
      "-c:v",
      "libx264",
      "-c:a",
      "copy",
      file,
    ],
    { cwd: dir, windowsHide: true },
  );
  const drama = {
    plan: JSON.stringify({
      shots: [
        { id: "shot1", dialogue: ["今天这杯咖啡只要9.9元"] },
        { id: "shot2", dialogue: ["下午三点来店里见"] },
      ],
    }),
    timeline: JSON.stringify({
      duration: 8,
      segments: [
        { shot: "shot1", at: 0, frames: 96, sourceFrame: 12 },
        { shot: "shot2", at: 4, frames: 96, sourceFrame: 3 },
      ],
    }),
  };
  const cache = new EvidenceCache();
  const opts = { person: true, product: true, ocr: true };
  const review = (opts) => compare([{ file, drama }], opts, signal, undefined, cache);
  const result = await review(opts);
  const t = result.takes[0];
  console.log(
    "OCR",
    t.vision.ocr,
    "checks",
    t.issues.map((i) => [i.kind, i.source, i.start, i.score]),
  );
  assert.equal(t.vision.person.eligible, 0);
  assert.equal(t.vision.person.compared, 0);
  assert.ok(t.issues.some((i) => i.kind === "unreadable" && i.source === "person"));
  assert.equal(t.issues.filter((i) => i.source === "ocr").length, 1);
  assert.ok(t.issues.some((i) => i.kind === "number" && i.source === "ocr" && i.shot === "shot1"));
  assert.ok(t.issues.some((i) => i.kind === "productChange" && i.shot === "shot2"));
  assert.ok(!JSON.stringify(t).includes("vector"));
  if (process.env.TAKECHECK_VISION_BACKEND === "wasm") assert.equal(t.vision.backend, "wasm");
  assert.deepEqual(await review(opts), result);
  const corrected = await review({ ...opts, script: "今天这杯咖啡只要99元。下午三点来店里见" });
  assert.ok(!corrected.takes[0].issues.some((i) => i.source === "ocr"));
  const moved = await review({ ...opts, ocrTop: 0.9 });
  assert.notDeepEqual(moved.takes[0].vision.ocr, t.vision.ocr);
  await assert.rejects(review({ ...opts, referenceAt: 1 }), /单人/);
  assert.deepEqual(await review({ ...opts, ocrTop: 0.9 }), moved);
  if (process.env.TC_VISION_UI) {
    const { chromium } = await import("playwright-core");
    const { workbench } = await import("../lib/web.js");
    const { createServer } = await import("node:http");
    const { once } = await import("node:events");
    const ui = workbench();
    ui.expose(result, [{ file }]);
    const server = createServer(ui.route.handler);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1470, height: 930 } });
      await page.goto("http://127.0.0.1:" + server.address().port + "/takecheck/");
      await page.waitForSelector(".ref");
      await page.waitForSelector("#signals details button");
      await page.locator(".ref").first().click();
      await page.waitForFunction(() => !document.querySelector("video#player").seeking);
      await page.locator("#seek").evaluate((el) => {
        el.value = 2.45;
        el.dispatchEvent(new Event("input"));
      });
      await page.waitForFunction(() => !document.querySelector("#player").seeking);
      await page.evaluate(() => (document.getElementById("issues").scrollTop = 0));
      if (process.env.CAPTURE) await page.screenshot({ path: "docs/vision.png" });
      for (const [index, issue] of t.issues.entries())
        if (["ocr", "product"].includes(issue.source))
          await page
            .locator("#issue" + index + " .actions button")
            .nth(1)
            .click();
      await page.click("#prompts");
      await page.waitForFunction(() => !document.getElementById("privacy").textContent.startsWith("检查"));
      assert.match(await page.inputValue("#draft"), /shot2/);
      if (process.env.CAPTURE) await page.screenshot({ path: "docs/retakes.png" });
      await page.click("#exitWriter");
      await page.click("#import");
      for (const k of ["ocr", "person", "product"]) {
        await page.locator("#" + k).check();
      }
      for (const [name, text] of [
        ["plan.json", drama.plan],
        ["export.json", drama.timeline],
      ])
        writeFileSync(join(dir, name), text);
      await page.setInputFiles("#files", [file, join(dir, "export.json"), join(dir, "plan.json")]);
      await page.click("#submit");
      await page.waitForSelector("#modal", { state: "hidden", timeout: 80000 });
      assert.match(await page.innerText("#signals"), /短剧镜头/);
    } finally {
      await browser.close();
      server.closeAllConnections();
      server.close();
    }
  }
  console.log("PASS local OCR + product change + unknown face + drama shot references");
} finally {
  assert.equal(dirname(dir), tmp);
  assert.ok(dir.startsWith(join(tmp, "takecheck-vision-")));
  rmSync(dir, { recursive: true, force: true, maxRetries: 8 });
}
