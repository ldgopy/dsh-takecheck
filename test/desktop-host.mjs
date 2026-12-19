// Exercise the shipping Electron runtime, ASAR package manager and agent tool registry.
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, realpathSync, writeFileSync, copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
const [, , phase, root] = process.argv;
assert(process.versions.electron && process.cwd() === root && process.env.DSH_HOME === join(root, "Harness"));
const resources = join(dirname(process.execPath), "resources");
const runtime = join(resources, "runtime");
const require = createRequire(join(resources, "app.asar", "dsh", "package.json"));
const installAnchor = require.resolve("@deepseek-ai/dsh/package.json");
const { initProfile, loadLayeredEnv, loadProfileDirectory } = require("@deepseek-ai/dsh-app-boot");
const { PROFILE_TEMPLATES } = require("@deepseek-ai/dsh-official-bundles");
const { runProfile } = require("@deepseek-ai/dsh/profile-boot");
const dir = join(process.env.DSH_HOME, "profiles", "desktop");
const plugin = dirname(import.meta.dirname),
  manifest = JSON.parse(readFileSync(join(plugin, "package.json")));
process.env.DSH_PRIMARY_RUNTIME = join(runtime, "primary-runtime");
process.env.DSH_CLIENT_VERSION = require(installAnchor).version;
mkdirSync(dir, { recursive: true });
initProfile(dir, [...PROFILE_TEMPLATES.web.bundles, "@deepseek-ai/dsh-desktop-host"]);
if (phase === "install")
  writeFileSync(
    join(dir, "pnpm-workspace.yaml"),
    "packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n",
  );
const checkAI =
  process.env.TC_TEST_LLM && phase === "restart" ? await (await import("./llm.mjs")).fixture(dir) : undefined;
const profile = loadProfileDirectory("dsh", dir, installAnchor);
const { ctx, shutdown } = await runProfile({
  environment: loadLayeredEnv("dsh"),
  profile: "desktop",
  resolvedProfile: { profile, installAnchor },
  patchFiles: [],
  args: ["--no-open", "--host", "127.0.0.1", "--port", "0"],
  packageManager: {
    command: process.execPath,
    args: [
      "--expose-internals",
      join(process.env.DSH_PRIMARY_RUNTIME, "dependencies", "pnpm", "bin", "pnpm.mjs"),
    ],
    env: {
      ELECTRON_RUN_AS_NODE: "1",
      DSH_DESKTOP_NODE_EXECUTABLE: process.execPath,
      PATH: join(runtime, "bin") + delimiter + process.env.PATH,
    },
  },
});
async function verify() {
  if (phase === "install") {
    assert.equal(ctx.tools.get("takecheckReview"), undefined);
    const r = await ctx.pluginManager.installBundle(process.env.TC_TEST_PKG, { enabled: true });
    assert.equal(
      r.application,
      "applied",
      JSON.stringify(r.error) + " " + r.packageResult?.output?.slice(-1600),
    );
  }
  if (phase === "install" && process.env.TC_SHORT_DRAMA) {
    const r = await ctx.pluginManager.installBundle("dsh-short-drama@0.4.0", { enabled: true });
    assert.equal(r.application, "applied", JSON.stringify(r.error) + r.packageResult?.output?.slice(-500));
  }
  const installed = join(dir, "node_modules", manifest.name);
  assert.notEqual(realpathSync(installed), realpathSync(plugin));
  assert.equal(JSON.parse(readFileSync(join(installed, "package.json"))).version, manifest.version);
  const bundle = (await ctx.pluginManager.listBundles()).find((b) => b.name === manifest.name);
  assert(
    bundle?.installed && bundle.enabled && !bundle.error && bundle.rows.some((row) => row.entryId),
    JSON.stringify(bundle),
  );
  assert.equal(bundle.meta?.title.zh, "AI 审片师");
  assert.equal(bundle.meta?.title.en, "TakeCheck");
  process.env.PATH = process.platform === "win32" ? join(process.env.SystemRoot, "System32") : root;
  const { id: agentPreset } = await ctx.agentPresets.resolve();
  const { agent } = await ctx.agents.create({
    sessionId: "test-" + phase,
    meta: { cwd: root, agentPreset },
    agentOptions: { provider: "offline-test", model: "offline-test" },
    setup: async (scope) => {
      await ctx.agentPresets.mount(scope, agentPreset);
    },
  });
  const names = ctx.tools.getAll(agent).map((t) => t.name);
  for (const name of [
    "takecheckReview",
    "takecheckDemo",
    "takecheckStatus",
    "takecheckSetup",
    "takecheckDrama",
    "takecheckRetakes",
  ])
    assert(names.includes(name), name);
  const exec = { agent, signal: AbortSignal.timeout(180000), callId: "test-call", rootCallId: "test-root" };
  const call = async (name, args) => JSON.parse(await ctx.tools.get(name, agent).execute(args, exec));
  const state = await call("takecheckStatus", {});
  assert(state.mediaReady && state.speechEngine && state.workbench, JSON.stringify(state));
  assert.equal(state.modelsPresent, !!process.env.TAKECHECK_MODELS);
  if (state.modelsPresent) {
    const setup = await call("takecheckSetup", {});
    const result = await ctx.jobs.wait(setup.jobId, 60000, agent.id);
    assert.equal(result.status, "completed", result.detail);
  }
  if (phase === "restart" && process.env.TC_SHORT_DRAMA) {
    assert.ok(names.includes("dramaStatus"));
    const { seed } = await import("./short-drama.mjs");
    const planId = seed(root, installed);
    const request = await call("takecheckDrama", { planId, episode: 1 });
    const outcome = await ctx.jobs.wait(request.jobId, 60000, agent.id);
    assert.equal(outcome.status, "completed", outcome.detail);
    const report = JSON.parse(ctx.jobs.read(request.jobId, agent.id).result);
    assert.equal(report.takes[0].shotCount, 2);
    assert.ok(report.takes[0].issues.some((i) => i.shot === "shot2"));
    console.log("PASS dsh-short-drama 0.4.0 · dramaStatus / planId / episode / two shots");
  }
  if (phase === "restart" && process.env.EPISODE && state.groups.ocr.present) {
    const vision = await call("takecheckSetup", { group: "vision" });
    assert.equal((await ctx.jobs.wait(vision.jobId, 60000, agent.id)).status, "completed");
    const j = await call("takecheckDrama", {
      directory: process.env.EPISODE,
      person: true,
      ocr: true,
      product: true,
      speech: true,
    });
    const job = await ctx.jobs.wait(j.jobId, 150000, agent.id);
    assert.equal(job.status, "completed", job.detail);
    const result = JSON.parse(ctx.jobs.read(j.jobId, agent.id).result);
    const {
      takes: [take],
    } = JSON.parse(readFileSync(result.report));
    assert.ok(
      take.drama.cuts.length >= 2 && take.vision.person.compared > 0 && take.vision.product.compared > 0,
    );
    assert.ok(take.vision.ocr.length && take.issues.every((x) => x.retake));
    assert.ok(take.issues.every((i) => i.source !== "ocr" || i.shot));
    console.log(
      "PASS drama ·",
      take.drama.cuts.length,
      "cuts",
      take.vision.ocr.length,
      "OCR cues",
      take.vision.person.compared,
      "face comparisons",
      take.vision.product.compared,
      "product comparisons",
    );
  }
  const demo = await call("takecheckDemo", {});
  assert.equal(demo.preferred, "take-b.mp4");
  const local = await call("takecheckRetakes", { indices: [1] });
  assert.match(local.text, /9\.9/);
  assert.equal(demo.takes[0].issues[0].kind, "number");
  if (checkAI) await checkAI(ctx, call);
  const res = await fetch("http://127.0.0.1:" + ctx.webServer.port + "/takecheck/latest");
  assert([401, 403, 503].includes(res.status), "Expected protected route " + res.status);
  const clips = join(root, "台词 样片");
  mkdirSync(clips, { recursive: true });
  for (const file of ["take-a.mp4", "take-b.mp4", "take-a.srt", "take-b.srt", "script.txt"])
    copyFileSync(join(installed, "examples", file), join(clips, file));
  const job = await call("takecheckReview", {
    directory: clips,
    scriptFile: join(clips, "script.txt"),
    autoSrt: !state.modelsPresent,
    speech: state.modelsPresent,
    ocr: !!state.groups.ocr.present,
    aiRetakes: !!checkAI,
  });
  const outcome = await ctx.jobs.wait(job.jobId, 150000, agent.id);
  assert.equal(outcome.status, "completed", outcome.detail);
  const reviewed = JSON.parse(ctx.jobs.read(job.jobId, agent.id).result);
  const report = JSON.parse(readFileSync(reviewed.report));
  assert.equal(report.preferred, 1);
  if (checkAI) {
    assert.ok(report.takes.every((t) => t.retakes?.mode === "ai" && t.retakes.text.includes("复核镜头")));
    console.log("PASS batch · automatic retake prompts from the local fixture");
  }
  if (state.groups.ocr.present)
    assert.ok(report.takes.every((t) => t.vision?.samples > 0 && t.checks.includes("ocr")));
  if (phase === "restart" && process.env.CHROME) {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
    try {
      const base = "http://127.0.0.1:" + ctx.webServer.port;
      const entries = [];
      ctx.emit("webserver/entry-url", base, entries);
      assert.ok(entries[0]?.url);
      const page = await browser.newPage({ viewport: { width: 1540, height: 960 } });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message.split("http")[0].slice(0, 120)));
      await page.goto(entries[0].url, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {
        throw Error("Test profile page unavailable");
      });
      await page.waitForTimeout(3500);
      const proceed = page.getByRole("button", { name: /^(继续|Continue)$/ }).first();
      if (await proceed.isVisible()) await proceed.click();
      await page.waitForTimeout(1200);
      if (await page.getByText("开始使用", { exact: true }).count()) await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      const open = page.getByRole("button", { name: "打开 AI 审片师" }).first();
      if (!(await open.isVisible())) {
        const more = page.getByText(/^(更多|More)$/).first();
        if (await more.isVisible()) await more.click({ timeout: 2500 }).catch(() => {});
        await page.waitForTimeout(500);
      }
      if (!(await open.count())) {
        if (process.env.TC_DEBUG_UI) await page.screenshot({ path: join(plugin, ".tmp", "host.png") });
        const found = ctx.clientModules.graph().entries.some((e) => e.id === "dsh-takecheck");
        const total = await page.locator("dialog[aria-label='AI 审片师']").count();
        const sync = await page.locator("[data-client-sync-failure]").allTextContents();
        throw Error(
          "No TakeCheck action · graph=" +
            found +
            " · overlays=" +
            total +
            " · " +
            JSON.stringify(sync).slice(0, 200) +
            JSON.stringify(errors.slice(0, 6)),
        );
      }
      await open.click({ timeout: 6000 });
      const frame = page.frameLocator('iframe[title="TakeCheck"]');
      await frame.locator(".diff").waitFor({ timeout: 18000 });
      assert.match(await frame.locator(".diff").first().innerText(), /九十九元/);
      await frame.locator("#issue0 .actions button").first().click();
      await page.waitForTimeout(600);
      assert.ok(await frame.locator("#player").evaluate((v) => !v.paused && v.readyState >= 2));
      if (process.env.TC_DEBUG_UI) await page.screenshot({ path: join(plugin, ".tmp", "host.png") });
      await frame.locator("#close").click();
      // The iframe requests dismissal via postMessage. Wait for the host's next event turn.
      await page
        .locator("dialog[open] iframe[title=TakeCheck]")
        .waitFor({ state: "detached", timeout: 5000 });
      assert.equal(await page.locator("dialog[aria-label='AI 审片师']").isVisible(), false);
      console.log("PASS logged-in workbench · plugin action / real report / playback");
    } finally {
      await browser.close();
    }
  }
  assert.equal(
    report.takes[0].issues.find((x) => x.kind === "number").source,
    state.modelsPresent ? "speech" : "subtitles",
  );
  console.log(
    "PASS",
    phase,
    "Desktop",
    process.env.DSH_CLIENT_VERSION,
    manifest.name,
    manifest.version,
    "6 tools",
    state.modelsPresent ? "ASR" : "SRT",
    "2 takes",
  );
}
try {
  await verify();
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await shutdown.shutdown(process.exitCode || 0);
  process.exit();
}
