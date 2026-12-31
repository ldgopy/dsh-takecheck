import { stat } from "node:fs/promises";
import type { Issue, Segment } from "./dialogue.ts";
import type { MediaInfo } from "./media.ts";
import type { Evidence } from "./vision.ts";

// Never cache the caller's script, subtitles, shot mapping, retakes, or
// decisions. Rebuild those from raw evidence for every review.
export type RawEvidence = {
  info: MediaInfo;
  issues: Issue[];
  transcript?: Segment[];
  visual?: { key: string; issues: Issue[]; vision: Evidence };
};

export async function fileKey(file: string) {
  const s = await stat(file, { bigint: true });
  if (!s.isFile()) throw Error("请选择本机视频文件");
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs, file].join(":");
}

// One cache per plugin instance. Expire even if the user stops reviewing.
export class EvidenceCache {
  private readonly entries = new Map<string, { data: RawEvidence; timer: NodeJS.Timeout }>();

  get(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    // Refresh recency so a clip the user keeps rechecking outlives stale entries.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return structuredClone(entry.data);
  }

  private remove(key: string) {
    clearTimeout(this.entries.get(key)?.timer);
    this.entries.delete(key);
  }

  put(key: string, data: RawEvidence) {
    this.remove(key);
    if (this.entries.size >= 12) this.remove(this.entries.keys().next().value!);
    const timer = setTimeout(() => this.remove(key), 5 * 60 * 1000).unref();
    this.entries.set(key, { data: structuredClone(data), timer });
  }
}
