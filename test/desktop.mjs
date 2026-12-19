import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import assert from "node:assert/strict";
const exe = process.env.DSH_DESKTOP_EXE || process.argv.slice(2).find((a) => !a.startsWith("--"));
assert(exe && existsSync(exe), "Pass the installed Desktop executable");
const temp = resolve(tmpdir()),
  root = mkdtempSync(join(temp, "takecheck 安装-"));
try {
  const { name, version } = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"));
  const pkg = process.argv.includes("--release")
    ? "https://github.com/ldgopy/dsh-takecheck/releases/download/v" +
      version +
      "/" +
      name +
      "-" +
      version +
      ".tgz"
    : process.argv.includes("--published")
      ? "dsh-takecheck@latest"
      : join(
          root,
          JSON.parse(
            execFileSync(
              process.execPath,
              [process.env.npm_execpath, "pack", "--ignore-scripts", "--json", "--pack-destination", root],
              { encoding: "utf8", windowsHide: true },
            ),
          )[0].filename,
        );
  const env = {
    ...process.env,
    TC_TEST_PKG: pkg,
    DSH_HOME: join(root, "Harness"),
    DRAMA_HOME: join(root, "Short Drama"),
    TAKECHECK_HOME: join(root, "审片 数据"),
    ELECTRON_RUN_AS_NODE: "1",
    DSH_TELEMETRY_DISABLED: "1",
  };
  delete env.TAKECHECK_FFMPEG;
  delete env.TAKECHECK_FFPROBE;
  for (const phase of ["install", "restart"]) {
    if (phase === "install") delete env.TAKECHECK_MODELS;
    else if (process.env.TAKECHECK_MODELS) env.TAKECHECK_MODELS = resolve(process.env.TAKECHECK_MODELS);
    const { stdout } = await promisify(execFile)(
      resolve(exe),
      ["--expose-internals", join(import.meta.dirname, "desktop-host.mjs"), phase, root],
      { env, cwd: root, timeout: 420000, windowsHide: true, maxBuffer: 4000000 },
    ).catch((e) => {
      throw Error(e.stderr?.slice(-2000) || "Desktop host failed " + e.code);
    });
    const pass = stdout.split(/\r?\n/).find((l) => l.startsWith("PASS " + phase));
    assert(pass, "Desktop smoke test did not finish");
    for (const line of stdout.split(/\r?\n/).filter((l) => l.startsWith("PASS "))) console.log(line);
  }
} finally {
  assert.equal(dirname(resolve(root)), temp);
  assert.ok(basename(root).startsWith("takecheck 安装-"));
  rmSync(root, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 });
}
