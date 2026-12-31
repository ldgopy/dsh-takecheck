// Regenerate the two original motion cards on Windows with Huihui and a Chromium browser.
import { chromium } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { ffmpeg } from "../lib/media.js";
import assert from "node:assert/strict";
// The clips are committed assets and the tests assert their exact timings, so
// overwriting them is opt-in.
if (process.env.TC_REGENERATE_SAMPLES !== "1")
  throw Error(
    "样片是已提交的基线素材，重生成会改变测试断言与文档数据。确认后请设 TC_REGENERATE_SAMPLES=1",
  );
const folder = mkdtempSync(join(tmpdir(), "tc-demo-"));
let browser;
try {
  const executablePath =
    process.env.CHROME ||
    [
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    ].find(existsSync);
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage();
  await page.setContent('<canvas width="960" height="540"></canvas>');
  for (const variant of ["a", "b"]) {
    const price = variant === "a" ? "九十九元" : "九块九";
    for (const [i, line] of ["今天这杯咖啡只要" + price + "。", "下午三点，来店里见。"].entries()) {
      const command =
        "$v=New-Object -ComObject SAPI.SpVoice; $v.Voice=($v.GetVoices() | Where-Object { $_.GetDescription().Contains('Huihui') } | Select-Object -First 1); $s=New-Object -ComObject SAPI.SpFileStream; $s.Open($env:TC_WAV,3,$false); $v.AudioOutputStream=$s; $v.Rate=0; $v.Speak($env:TC_WORDS); $s.Close()";
      execFileSync("powershell.exe", ["-NoProfile", "-Command", command], {
        windowsHide: true,
        env: { ...process.env, TC_WAV: join(folder, i + ".wav"), TC_WORDS: line },
      });
    }
    const proc = spawn(
      ffmpeg,
      [
        "-hide_banner",
        "-v",
        "error",
        "-y",
        "-f",
        "image2pipe",
        "-framerate",
        "24",
        "-i",
        "pipe:0",
        "-i",
        join(folder, "0.wav"),
        "-i",
        join(folder, "1.wav"),
        "-filter_complex",
        "[1:a]adelay=300:all=1[a];[2:a]adelay=4100:all=1[b];[a][b]amix=inputs=2:normalize=0,apad=whole_dur=8[voice]",
        "-map",
        "0:v:0",
        "-map",
        "[voice]",
        "-t",
        "8",
        "-c:v",
        "libx264",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        resolve("examples", "take-" + variant + ".mp4"),
      ],
      { windowsHide: true, stdio: ["pipe", "ignore", "inherit"] },
    );
    const closed = once(proc, "close");
    for (let frame = 0; frame < 192; frame++) {
      const img = await page.evaluate(
        ({ frame, variant }) => {
          const c = document.querySelector("canvas"),
            g = c.getContext("2d");
          const t = (variant === "a" && frame >= 104 && frame < 145 ? 104 : frame) / 24;
          function ellipse(x, y, w, h, fill) {
            g.fillStyle = fill;
            g.beginPath();
            g.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
            g.fill();
          }
          function rect(x, y, w, h, fill, r = 0) {
            g.fillStyle = fill;
            g.beginPath();
            g.roundRect(x, y, w, h, r);
            g.fill();
          }
          function label(text, x, y, font, fill) {
            g.font = font;
            g.fillStyle = fill;
            g.fillText(text, x, y);
          }
          const ink = "#382313",
            cream = "#fff8df",
            orange = "#e65926";
          rect(0, 0, 960, 540, "#ffdc9c");
          ellipse(700, 277, 285, 285, "#f9b455");
          const offset = t * 12;
          for (let x = -500; x < 1200; x += 60) {
            g.save();
            g.translate(x + offset, 396);
            g.transform(1, 0, -0.65, 1, 0, 0);
            rect(0, 0, 60, 144, "#f9eacd");
            for (let y = 0; y < 5; y++)
              if (((x + 500) / 60) % 2 === y % 2) rect(0, y * 32, 60, 32, "#df6738");
            g.restore();
          }
          rect(57, 50, 32, 32, ink, 16);
          ellipse(73, 66, 7 + Math.sin(t * 3), 8, "#ffdb92");
          label("BEAN   /   STUDIO", 101, 74, "bold 21px Arial", ink);
          label("午后，", 53, 186, "bold 78px Microsoft YaHei", ink);
          label("来杯咖啡", 53, 275, "bold 78px Microsoft YaHei", ink);
          rect(60, 309, 236, 53, ink, 28);
          label("今日特饮   ¥ 9.9", 84, 345, "bold 27px Microsoft YaHei", cream);
          ellipse(681, 424, 199, 32, "#a9471e");
          ellipse(678, 409, 203, 36, cream);
          ellipse(678, 408, 144, 21, "#e8b878");
          g.save();
          g.translate(655, 259 + Math.sin(t * 3) * 7);
          ellipse(138, 25, 74, 76, ink);
          ellipse(138, 25, 68, 70, cream);
          ellipse(138, 25, 39, 41, ink);
          ellipse(138, 25, 33, 35, "#f9b455");
          g.beginPath();
          g.moveTo(-145, -59);
          g.bezierCurveTo(-145, 204, 145, 204, 145, -59);
          g.fillStyle = cream;
          g.fill();
          g.lineWidth = 6;
          g.strokeStyle = ink;
          g.stroke();
          ellipse(0, -59, 148, 48, ink);
          ellipse(0, -59, 142, 42, "#edc38b");
          ellipse(0, -52, 126, 33, "#613018");
          ellipse(-24, -49, 73, 15, "#b66d35");
          ellipse(-16, -54, 62, 10, "#613018");
          for (const x of [-29, 29]) ellipse(x, 38, 7, 11, ink);
          g.beginPath();
          g.arc(0, 50, 15, 0, Math.PI);
          g.stroke();
          for (const x of [-55, 55]) ellipse(x, 55, 12, 7, orange);
          for (const x of [-52, 0, 52]) {
            const dx = Math.sin(t * 4 + x) * 18;
            g.beginPath();
            g.moveTo(x, -88);
            g.bezierCurveTo(x + dx * 2, -115, x - dx, -135, x + dx, -169);
            g.lineCap = "round";
            g.strokeStyle = cream;
            g.lineWidth = 10;
            g.stroke();
          }
          g.restore();
          rect(60, 501, 840, 5, "#fff3d9", 2);
          rect(60, 501, (840 * (t + 0.01)) / 8, 5, ink, 2);
          if (variant === "a" && frame >= 174) rect(0, 0, 960, 540, "black");
          return c.toDataURL().split(",")[1];
        },
        { frame, variant },
      );
      if (!proc.stdin.write(Buffer.from(img, "base64"))) await once(proc.stdin, "drain");
    }
    proc.stdin.end();
    assert.equal((await closed)[0], 0);
  }
} finally {
  await browser?.close();
  assert.equal(dirname(resolve(folder)), resolve(tmpdir()));
  assert.ok(folder.includes("tc-demo-"));
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}
