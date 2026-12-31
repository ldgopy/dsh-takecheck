import { Queue } from "./scheduler.ts";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, statSync } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { join, isAbsolute } from "node:path";
import { pipeline } from "node:stream/promises";
import { Agent, get } from "node:https";
import { execFileSync } from "node:child_process";
import type { IncomingMessage } from "node:http";

// Only model requests use this agent. Never change networking for other Harness plugins.
// The Windows registry lookup blocks the host, so read it once per environment.
let proxyMemo: { key: string; value: string | undefined } | undefined;
function systemProxy() {
  const key = (process.env.HTTPS_PROXY || "") + "\u0000" + (process.env.https_proxy || "");
  if (proxyMemo?.key === key) return proxyMemo.value;
  let HTTPS_PROXY = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!HTTPS_PROXY && process.platform === "win32") {
    try {
      const read = (key: string) =>
        execFileSync(
          join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe"),
          ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings", "/v", key],
          { encoding: "utf8", timeout: 2500, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
        );
      if (/REG_DWORD\s+0x1\s*$/i.test(read("ProxyEnable"))) {
        const server = read("ProxyServer")
          .match(/REG_SZ\s+([^\r\n]+)/i)?.[1]
          .trim();
        if (server && /^[a-z0-9.-]+:\d+$/i.test(server)) HTTPS_PROXY = "http://" + server;
      }
    } catch {
      /* No static proxy configured. */
    }
  }
  proxyMemo = { key, value: HTTPS_PROXY };
  return HTTPS_PROXY;
}
function modelAgent() {
  return new Agent({
    proxyEnv: { HTTPS_PROXY: systemProxy(), NO_PROXY: process.env.NO_PROXY || process.env.no_proxy },
  });
}
async function request(
  url: URL,
  agent: Agent,
  signal: AbortSignal,
  remaining = 6,
  range?: string,
): Promise<IncomingMessage> {
  if (url.protocol !== "https:" || remaining === 0) throw Error("仅允许 HTTPS 模型下载，最多 5 次跳转");
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const r = get(
      url,
      { agent, signal, headers: { "User-Agent": "dsh-takecheck", ...(range ? { Range: range } : {}) } },
      resolve,
    );
    r.setTimeout(120000, () => r.destroy(Error("下载超时")));
    r.on("error", reject);
  });
  const code = response.statusCode ?? 0;
  if (code === 200 || code === 206) return response;
  response.destroy();
  if ([301, 302, 303, 307, 308].includes(code) && response.headers.location)
    return request(new URL(response.headers.location, url), agent, signal, remaining - 1, range);
  throw Error("下载失败 HTTP " + code);
}

export const home =
  process.env.TAKECHECK_HOME || join(process.env.DSH_HOME || join(homedir(), ".dsh"), "takecheck");
export const models = process.env.TAKECHECK_MODELS || join(home, "models");
if (!isAbsolute(home) || !isAbsolute(models))
  throw Error("TAKECHECK_HOME 和 TAKECHECK_MODELS 必须为绝对路径");
const base =
  "/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/resolve/355f4d4884d8afd08aef04b9007a8556d7b463b2/";
const items = [
  [
    "senseVoice.onnx",
    237115547,
    "12ca1a2ae7ecf3e0019ef2822307ee0b5cadc9196569e379b4c4026f8205276d",
    "https://huggingface.co" + base + "model.int8.onnx",
  ],
  [
    "tokens.txt",
    315894,
    "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc",
    "https://huggingface.co" + base + "tokens.txt",
  ],
  [
    "voiceDetect.onnx",
    643854,
    "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx",
  ],
] as const;
export const groups = {
  speech: items,
  ocr: [
    [
      "tinyDetect.onnx",
      1780590,
      "193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8",
      "https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx/resolve/2ba1506c0380b8f0b03dd142459aac66d4421f6c/inference.onnx",
    ],
    [
      "tinyRead.onnx",
      4462639,
      "9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6",
      "https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx/resolve/2612ab37152ae0a677521bae4e1e3d4fb4cf7c30/inference.onnx",
    ],
    [
      "tinyRead.yml",
      55571,
      "66170210bad538e83fff3c4a3867e547d6bf20b50d64b20347c4b913f3034ea1",
      "https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx/resolve/2612ab37152ae0a677521bae4e1e3d4fb4cf7c30/inference.yml",
    ],
  ],
  person: [
    [
      "faceDetect.onnx",
      232589,
      "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
      "https://huggingface.co/opencv/face_detection_yunet/resolve/3cc26e7f1014a5ee5d74a42acee58bafc9d0a310/face_detection_yunet_2023mar.onnx",
    ],
    [
      "faceMatch.onnx",
      38696353,
      "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79",
      "https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx",
    ],
  ],
  product: [
    [
      "dinoSmall.onnx",
      24446700,
      "c179f8f7f592449c4c1bca4cd124a7538021428c5ffb89afde9503935b197efb",
      "https://huggingface.co/onnx-community/dinov2-small/resolve/8b1f705a3a7f6f062f6bdd21986c1583d3ef105d/onnx/model_quantized.onnx",
    ],
  ],
} as const;
export type Group = keyof typeof groups;
export const modelBytes = items.reduce((n, x) => n + x[1], 0);
// Status must not claim a model is usable when only its size matches. The
// digest is cached per file stamp, so repeat calls stay cheap.
export async function modelsReady(group: Group, signal: AbortSignal) {
  for (const [file, size, sha] of groups[group])
    if (!(await valid(join(models, file), size, sha, signal))) return false;
  return true;
}
const verified = new Map<string, string>();
async function valid(file: string, size: number, sha: string, signal: AbortSignal) {
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size !== size) return false;
  const stamp = [sha, stat.dev, stat.ino, stat.mtimeMs, stat.ctimeMs].join("-");
  if (verified.get(file) === stamp) return true;
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file, { signal, highWaterMark: 512 * 1024 })) h.update(chunk);
  if (h.digest("hex") !== sha) return false;
  if (!file.endsWith(".part")) verified.set(file, stamp);
  return true;
}
// Same-group callers share the verified file cache and never race a download.
const locks = new Map<Group, Queue>();
export function ensureModels(
  signal: AbortSignal,
  download = false,
  progress: (s: string) => void = () => {},
  group: Group = "speech",
) {
  let lock = locks.get(group);
  if (!lock) {
    lock = new Queue(1);
    locks.set(group, lock);
  }
  return lock.run(signal, () => prepare(signal, download, progress, group));
}
async function prepare(
  signal: AbortSignal,
  download: boolean,
  progress: (s: string) => void,
  group: Group,
) {
  for (const [name, size, sha, url] of groups[group]) {
    signal.throwIfAborted();
    const dest = join(models, name);
    if (await valid(dest, size, sha, signal)) continue;
    if (!download) throw Error("请先调用 takecheckSetup 安装并校验 " + group + " 模型");
    // Move a file that fails verification aside so the next attempt can fetch a
    // clean copy without the user having to touch the model directory.
    if (statSync(dest, { throwIfNoEntry: false })) await rename(dest, dest + ".corrupt").catch(() => {});
    await mkdir(models, { recursive: true });
    // A stable partial name lets an interrupted transfer resume instead of
    // restarting a 227 MiB download.
    const temp = join(models, name + ".part");
    const agent = modelAgent();
    progress("下载并校验 " + name);
    try {
      const target = process.env.TAKECHECK_MODEL_BASE
        ? new URL(name, process.env.TAKECHECK_MODEL_BASE.replace(/\/?$/, "/"))
        : new URL(url);
      if (target.protocol !== "https:") throw Error("模型下载地址必须使用 HTTPS");
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(900000)]);
      const have = statSync(temp, { throwIfNoEntry: false })?.size ?? 0;
      if (!(have === size && (await valid(temp, size, sha, signal)))) {
        // A complete but unverifiable partial restarts from zero on the next try.
        let offset = have < size ? have : 0;
        let response = await request(target, agent, timeout, 6, offset ? "bytes=" + offset + "-" : undefined);
        if (offset && response.statusCode !== 206) {
          response.destroy();
          offset = 0;
          response = await request(target, agent, timeout);
        }
        let received = offset;
        await pipeline(
          response,
          async function* (chunks) {
            for await (const chunk of chunks) {
              received += chunk.length;
              if (received > size) throw Error("模型大小异常");
              yield chunk;
            }
          },
          createWriteStream(temp, { flags: offset ? "a" : "w" }),
          { signal: timeout },
        );
      }
      if (!(await valid(temp, size, sha, signal))) throw Error(name + " 下载内容校验失败");
      signal.throwIfAborted();
      await rename(temp, dest);
    } catch (err) {
      signal.throwIfAborted();
      throw Error(
        name + " 下载失败，可重试或配置 HTTPS_PROXY / TAKECHECK_MODEL_BASE。" + (err as Error).message,
      );
    } finally {
      agent.destroy();
    }
  }
}
