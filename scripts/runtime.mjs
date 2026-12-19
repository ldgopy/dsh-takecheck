// Ship the prebuilt CPU and WASM files directly. Desktop blocks dependency
// install scripts, including the optional CUDA downloader in onnxruntime-node.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const src = dirname(fileURLToPath(import.meta.resolve("onnxruntime-web/wasm")));
const root = dirname(import.meta.dirname),
  target = join(root, "lib", "ort");
const metadata = JSON.parse(readFileSync(join(src, "..", "package.json"), "utf8"));
const common = JSON.parse(readFileSync(join(root, "package.json"))).dependencies["onnxruntime-common"];
if (metadata.version !== "1.25.1" || metadata.version !== common || metadata.license !== "MIT")
  throw Error("Verify the WASM runtime and update third-party notices");
mkdirSync(target, { recursive: true });
for (const name of ["ort.node.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"])
  copyFileSync(join(src, name), join(target, name));

const native = dirname(fileURLToPath(import.meta.resolve("onnxruntime-node/package.json")));
const { name, version, license } = JSON.parse(readFileSync(join(native, "package.json")));
if (version !== common || license !== "MIT") throw Error("Verify the native runtime and notices");
function copy(file) {
  const dest = join(target, "native", file);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(join(native, file), dest);
}
for (const mod of ["backend", "binding", "index", "version"]) copy("dist/" + mod + ".js");
for (const [platform, library] of Object.entries({
  "darwin/arm64": "libonnxruntime.1.25.1.dylib",
  "linux/x64": "libonnxruntime.so.1",
  "win32/x64": "onnxruntime.dll",
})) {
  const dir = "bin/napi-v6/" + platform + "/";
  copy(dir + "onnxruntime_binding.node");
  copy(dir + library);
}
writeFileSync(
  join(target, "native", "package.json"),
  JSON.stringify({ name, version, license, type: "commonjs", main: "dist/index.js" }) + "\n",
);
