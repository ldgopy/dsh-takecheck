import { pinyin } from "pinyin-pro";

export type Segment = { start: number; end: number; text: string; times?: number[] };
export type Source = "speech" | "subtitles" | "video" | "audio" | "ocr" | "person" | "product";
export type Issue = {
  kind:
    | "number"
    | "negative"
    | "keyword"
    | "change"
    | "missing"
    | "extra"
    | "homophone"
    | "black"
    | "freeze"
    | "silence"
    | "noAudio"
    | "noSpeech"
    | "timing"
    | "faceChange"
    | "productChange"
    | "unreadable";
  score?: number;
  referenceAt?: number;
  shot?: string;
  sourceAt?: number;
  retake?: string;
  source: Source;
  start: number;
  end: number;
  expected?: string;
  actual?: string;
  context?: string;
  priority: "high" | "review";
};
export const round = (n: number) => Math.round(n * 1000) / 1000;

export function parseSrt(input: string): Segment[] {
  const lines = input
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n[ \t]*\n+/);
  const cues: Segment[] = [];
  function clock(value: string) {
    const [h, m, s] = value.replace(",", ".").split(":").map(Number);
    if (m >= 60 || s >= 60) throw Error("SRT 的分秒范围不正确");
    return round(h * 3600 + m * 60 + s);
  }
  for (const block of lines) {
    const rows = block.trim().split("\n");
    if (/^\d+$/.test(rows[0].trim())) rows.shift();
    const match = rows
      .shift()
      ?.trim()
      .match(/^(\d{1,3}:\d\d:\d\d[.,]\d{1,3})\s*-->\s*(\d{1,3}:\d\d:\d\d[.,]\d{1,3})(?:\s+.*)?$/);
    const text = rows
      .join(" ")
      .replace(/<\/?(?:i|u|b|font)(?: [^>]*)?>/gi, "")
      .trim();
    if (!match || !text) throw Error("SRT 第 " + (cues.length + 1) + " 段格式有误，请使用 UTF-8 字幕");
    const start = clock(match[1]),
      end = clock(match[2]);
    if (end <= start || start < (cues.at(-1)?.start ?? 0)) throw Error("SRT 时间顺序有误");
    cues.push({ start, end, text });
  }
  return cues;
}

const digits = "零一二三四五六七八九";
function numeral(raw: string) {
  const s = raw.replace(/[零〇一二两三四五六七八九]/g, (x) =>
    String(digits.indexOf(x === "两" ? "二" : x === "〇" ? "零" : x)),
  );
  if (!/[十百千万亿]/.test(s)) return s;
  let total = 0,
    group = 0,
    pending = "";
  for (const c of s) {
    if (/\d/.test(c)) {
      pending += c;
      continue;
    }
    const n = Number(pending || 0);
    const unit = ({ 十: 10, 百: 100, 千: 1000, 万: 10000, 亿: 100000000 } as Record<string, number>)[c];
    if (unit >= 10000) {
      total += (group + n || 1) * unit;
      group = 0;
    } else group += (pending ? n : 1) * unit;
    pending = "";
  }
  return String(total + group + Number(pending));
}

type Token = { raw: string; key: string; sound: string; number: boolean; start: number; end: number };
function tokenize(cues: Segment[], names: string[]) {
  const tokens: Token[] = [];
  const n = "[0-9零〇一二两三四五六七八九十百千万亿]+";
  const d = "[0-9零〇一二两三四五六七八九]";
  const number = new RegExp("^([负-]?)(" + n + ")(?:[.点](" + d + "+))?(?:[ \\t]*(元|块钱?|圆))?", "u");
  const sound = new Map<string, string>();
  for (const cue of cues) {
    const normalized = cue.text.normalize("NFKC").toLowerCase();
    // Removing a thousands separator must not shift every later word in the audio.
    const removed: number[] = [];
    const text = normalized.replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, (_, offset: number) => {
      removed.push(offset - removed.length);
      return "";
    });
    let skipped = 0;
    const times = normalized.length === cue.text.length ? cue.times : undefined;
    const at = (x: number) => {
      while (skipped < removed.length && removed[skipped] <= x) skipped++;
      return times?.[x + skipped] ?? (x === text.length ? cue.end : cue.start);
    };
    for (let i = 0; i < text.length; ) {
      const rest = text.slice(i);
      const name = names.find((s) => rest.startsWith(s));
      const match = !name && rest.match(number);
      let raw = name || String.fromCodePoint(text.codePointAt(i)!);
      let key = raw;
      if (match) {
        raw = match[0];
        let fraction = match[3] || "";
        if (!fraction && /[块元]/.test(match[4] ?? "")) {
          const tail = rest
            .slice(raw.length)
            .match(new RegExp("^(" + d + "{1,2})(?:毛|角)?(?![个天年月日件台折])"));
          if (tail) {
            raw += tail[0];
            fraction = tail[1];
          }
        }
        fraction = numeral(fraction).replace(/0+$/, "");
        key =
          "#" +
          (match[1] ? "-" : "") +
          numeral(match[2]) +
          (fraction ? "." + fraction : "") +
          (match[4] ? "元" : "");
      }
      const len = raw.length;
      if (/[\p{L}\p{N}%]/u.test(raw)) {
        if (!sound.has(key))
          sound.set(
            key,
            !match && !name && /^\p{Script=Han}$/u.test(raw) ? pinyin(raw, { toneType: "symbol" }) : key,
          );
        tokens.push({
          raw,
          key,
          number: !!match,
          sound: sound.get(key)!,
          start: at(i),
          end: times ? at(i + len) : cue.end,
        });
        if (tokens.length > 3000) throw Error("单条口播最多支持 3000 个有效字符，请分段核对");
      }
      i += len;
    }
  }
  return tokens;
}

export function differences(
  script: string,
  cues: Segment[],
  source: "speech" | "subtitles" | "ocr",
  names: string[] = [],
): Issue[] {
  const keys = names
    .map((s) => s.trim().normalize("NFKC").toLowerCase())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const a = tokenize([{ start: 0, end: 0, text: script }], keys),
    b = tokenize(cues, keys);
  if (!a.length) throw Error("原稿没有有效的台词");
  if (a.length === b.length && a.every((t, i) => t.key === b[i].key)) return [];
  // Global alignment across cues. Retain directions, but only two rows of edit costs.
  const width = b.length + 1,
    path = new Uint8Array((a.length + 1) * width);
  let prev = Uint16Array.from({ length: width }, (_, j) => j * 2),
    curr = new Uint16Array(width);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i * 2;
    for (let j = 1; j <= b.length; j++) {
      const x = a[i - 1],
        y = b[j - 1];
      const diag = prev[j - 1] + (x.key === y.key ? 0 : x.sound === y.sound ? 1 : 2);
      const skip = prev[j] + 2,
        add = curr[j - 1] + 2;
      const best = Math.min(diag, skip, add);
      curr[j] = best;
      path[i * width + j] = best === diag ? 0 : best === skip ? 1 : 2;
    }
    [curr, prev] = [prev, curr];
  }
  const edits: { i: number; j: number; takeA: boolean; takeB: boolean }[] = [];
  for (let i = a.length, j = b.length; i || j; ) {
    const op = !i ? 2 : !j ? 1 : path[i * width + j];
    if (op !== 2) i--;
    if (op !== 1) j--;
    edits.push({ i, j, takeA: op !== 2, takeB: op !== 1 });
  }
  const issues: Issue[] = [];
  let first = -1,
    anchor = 0,
    expected: Token[] = [],
    actual: Token[] = [];
  function flush() {
    if (first < 0) return;
    const left = expected.map((t) => t.raw).join(""),
      right = actual.map((t) => t.raw).join("");
    const hasNumber = [...expected, ...actual].some((t) => t.number);
    const negative = /[不没无非勿未别禁]/.test(left + right);
    const named = [...expected, ...actual].some((t) => keys.includes(t.raw));
    const homophone =
      expected.length === actual.length && expected.every((x, i) => x.sound === actual[i].sound);
    const start = actual[0]?.start ?? b[anchor]?.start ?? b.at(-1)?.end ?? 0;
    const end = Math.max(start, actual.at(-1)?.end ?? start);
    issues.push({
      source,
      start: round(start),
      end: round(end),
      expected: left,
      actual: right,
      context: a
        .slice(Math.max(0, first - 7), first + expected.length + 7)
        .map((t) => t.raw)
        .join(""),
      priority: hasNumber || negative || named ? "high" : "review",
      kind: hasNumber
        ? "number"
        : negative
          ? "negative"
          : named
            ? "keyword"
            : !left
              ? "extra"
              : !right
                ? "missing"
                : homophone
                  ? "homophone"
                  : "change",
    });
    first = -1;
    expected = [];
    actual = [];
  }
  for (const { i, j, takeA, takeB } of edits.reverse()) {
    if (takeA && takeB && a[i].key === b[j].key) {
      flush();
      continue;
    }
    if (first < 0) {
      first = i;
      anchor = j;
    }
    if (takeA) expected.push(a[i]);
    if (takeB) actual.push(b[j]);
  }
  flush();
  return issues;
}
