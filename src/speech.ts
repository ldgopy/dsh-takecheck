// Keep native libraries out of the Harness process. Only this subprocess loads Sherpa.
import { availableParallelism } from "node:os";
import { createRequire } from "node:module";
import { join } from "node:path";
import { models } from "./models.ts";
import { pcm } from "./media.ts";
import { round, type Segment } from "./dialogue.ts";

const { OfflineRecognizer, Vad } = createRequire(import.meta.url)("sherpa-onnx-node");
if (process.argv[2] === "--check") {
  if (!OfflineRecognizer || !Vad) throw Error("Sherpa unavailable");
  process.stdout.write("ready");
} else {
  const sampleRate = 16000;
  const rec = new OfflineRecognizer({
    featConfig: { sampleRate, featureDim: 80 },
    modelConfig: {
      senseVoice: { model: join(models, "senseVoice.onnx"), language: "zh", useInverseTextNormalization: 0 },
      tokens: join(models, "tokens.txt"),
      numThreads: Math.min(3, availableParallelism()),
      provider: "cpu",
    },
  });
  const vad = new Vad(
    {
      sampleRate,
      numThreads: 1,
      provider: "cpu",
      sileroVad: {
        model: join(models, "voiceDetect.onnx"),
        threshold: 0.42,
        minSpeechDuration: 0.16,
        minSilenceDuration: 0.24,
        windowSize: 512,
        maxSpeechDuration: 15,
      },
    },
    60,
  );
  const { data } = await pcm(process.argv[2], AbortSignal.timeout(120000));
  const samples = new Float32Array(data.buffer, data.byteOffset, data.length / 4),
    result: Segment[] = [];
  for (let i = 0; i < samples.length; i += 512) {
    vad.acceptWaveform(samples.subarray(i, i + 512));
    if (i + 512 >= samples.length) vad.flush();
    while (!vad.isEmpty()) {
      const voice = vad.front(false),
        a = Math.max(0, voice.start - 960),
        b = Math.min(samples.length, voice.start + voice.samples.length + 960);
      vad.pop();
      const stream = rec.createStream();
      stream.acceptWaveform({ sampleRate, samples: samples.subarray(a, b) });
      const decoded = await rec.decodeAsync(stream);
      const text = decoded.text.replace(/<\|.*?\|>/g, "").trim();
      if (!text) continue;
      const chars: string[] = [],
        times: number[] = [];
      decoded.tokens.forEach((token: string, j: number) => {
        if (token.startsWith("<|")) return;
        for (const ch of token.replace(/▁/g, "").split("")) {
          chars.push(ch);
          times.push(round(a / sampleRate + decoded.timestamps[j]));
        }
      });
      const aligned =
        chars.join("") === text &&
        times.every(
          (v, i) =>
            Number.isFinite(v) && v >= a / sampleRate && v <= b / sampleRate && (!i || v >= times[i - 1]),
        );
      result.push({
        start: round(a / sampleRate),
        end: round(b / sampleRate),
        text,
        times: aligned ? times : undefined,
      });
    }
  }
  process.stdout.write(JSON.stringify(result));
}
