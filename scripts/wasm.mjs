// Ship only the prebuilt WASM backend. The full npm tree pulls in protobufjs'
// install script, which prevents activation under Harness Desktop's pnpm policy.
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const src = dirname(fileURLToPath(import.meta.resolve("onnxruntime-web/wasm")));
const root = dirname(import.meta.dirname),
  target = join(root, "lib", "ort");
const metadata = JSON.parse(readFileSync(join(src, "..", "package.json"), "utf8"));
if (metadata.version !== "1.25.1" || metadata.license !== "MIT")
  throw Error("Verify the WASM runtime and update third-party notices");
mkdirSync(target, { recursive: true });
for (const name of ["ort.wasm.bundle.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"])
  copyFileSync(join(src, name), join(target, name));
