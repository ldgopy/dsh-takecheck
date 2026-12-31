import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
import { workbench } from "../lib/web.js";
const executablePath =
  process.env.CHROME ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find(existsSync);
let requests = 0;
const server = createServer(
  workbench({
    target: () => ({ provider: "fixture", model: "offline-test" }),
    async *stream(body) {
      requests++;
      assert.match(body.messages[0].content[0].text, /9\.9/);
      yield { type: "text-delta", text: "复听原声，保持价格 9.9 元。" };
      yield { type: "finish", reason: "stop" };
    },
  }).route.handler,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1430, height: 852 } });
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(-250));
  });
  page.setDefaultTimeout(20000);
  await page.goto("http://127.0.0.1:" + server.address().port + "/takecheck/");
  await page.waitForSelector(".diff");
  await page.waitForFunction(() => document.querySelector("#player").readyState >= 2);
  assert.equal(await page.locator(".take").count(), 2);
  assert.match(await page.locator(".diff").innerText(), /九十九元/);
  await page.locator("#seek").evaluate((el) => {
    el.value = "2.42";
    el.dispatchEvent(new Event("input"));
  });
  await page.waitForFunction(() => !document.querySelector("#player").seeking);
  if (process.env.CAPTURE) await page.screenshot({ path: "docs/workbench.png" });
  await page.locator("#issue0 .actions button").first().click();
  await page.waitForFunction(() => !document.querySelector("#player").paused);
  await page.locator(".marker[title^='画面']").click();
  assert.ok(Math.abs((await page.locator("#player").evaluate((v) => v.currentTime)) - 4.33) < 0.2);
  await page.locator("#issue1 .actions button").nth(1).click();
  await page.locator("[data-filter=confirmed]").click();
  assert.equal(await page.locator(".issue").count(), 1);
  await page.reload();
  await page.waitForSelector(".chosen");
  await page.locator("#export").click();
  for (const id of ["#notes", "#json"]) {
    const [download] = await Promise.all([page.waitForEvent("download"), page.click(id)]);
    const text = await readFile(await download.path(), "utf8");
    if (id === "#notes") {
      assert.match(text, /已确认/);
      await page.click("#export");
    } else assert.equal(JSON.parse(text).takes[0].issues[1].decision, "confirmed");
  }
  await page.locator(".take").last().click();
  assert.equal(await page.locator("#title").textContent(), "take-b.mp4");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.setViewportSize({ width: 1240, height: 820 });
  await page.click("#import");
  await page.setInputFiles(
    "#files",
    ["take-a.mp4", "take-b.mp4", "take-a.srt", "take-b.srt", "script.txt"].map((f) => resolve("examples", f)),
  );
  await page.waitForFunction(() => document.querySelector("#copy").value.length > 5);
  await page.click("#submit");
  try {
    await page.waitForSelector("#modal", { state: "hidden", timeout: 30000 });
  } catch (e) {
    throw Error((await page.innerText("#progress")) || String(e));
  }
  await page.waitForSelector(".diff");
  assert.match(await page.innerText("#badge"), /本地/);
  // Character-level diff, source filter, side-by-side compare and saved reports.
  assert.ok((await page.locator(".diff mark").count()) > 0);
  await page.click("[data-source=dialogue]");
  assert.equal(await page.locator(".issue").count(), 1);
  await page.click("[data-source=all]");
  await page.click("#compare");
  assert.equal(await page.locator("#player2").isVisible(), true);
  assert.match(await page.locator("#player2").getAttribute("src"), /^blob:/);
  await page.click("#compare");
  assert.equal(await page.locator("#player2").isVisible(), false);
  await page.click("#historyBtn");
  await page.waitForFunction(() => !document.getElementById("savedInfo").textContent.startsWith("读取"));
  await page.click("#exitSaved");
  await page.click("#prompts");
  assert.equal(requests, 0);
  assert.ok((await page.inputValue("#draft")).length > 0);
  await page.click("#generate");
  await page.waitForFunction(() => document.querySelector("#draft").value.includes("保持价格 9.9 元"));
  await page.click("#exitWriter");
  assert.equal(requests, 1);
  await page.click("#export");
  const [retakes] = await Promise.all([page.waitForEvent("download"), page.click("#notes")]);
  assert.match(await readFile(await retakes.path(), "utf8"), /保持价格 9\.9 元/);
  assert.deepEqual(failures, []);
  console.log(
    "PASS workbench · playback / seek / decisions / reload / Markdown + JSON / responsive layout / 2 imports / retakes with mock stream",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
