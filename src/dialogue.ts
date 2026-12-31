import { pinyin } from "pinyin-pro";
import { round } from "./media.ts";
export { round };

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

// A cue that carries no timing, no text or a reversed range is a defect in that
// cue, not in the file. Skipping it and reporting the count keeps the rest of
// the subtitle usable instead of failing a whole export over one stray block.
export function parseSrt(input: string, notices: string[] = []): Segment[] {
  const lines = input
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n[ \t]*\n+/);
  const cues: Segment[] = [];
  let skipped = 0;
  function clock(value: string) {
    const [h, m, s] = value.replace(",", ".").split(":").map(Number);
    if (m >= 60 || s >= 60) return NaN;
    return round(h * 3600 + m * 60 + s);
  }
  // Exported subtitles drop the fraction, use single-digit fields or carry four
  // millisecond digits, so accept all three instead of rejecting the whole file.
  const stamp = "\\d{1,3}:\\d{1,2}:\\d{1,2}(?:[.,]\\d{1,4})?";
  const timing = new RegExp("^(" + stamp + ")\\s*-->\\s*(" + stamp + ")(?:\\s+.*)?$");
  for (const block of lines) {
    const rows = block.trim().split("\n");
    if (/^\d+$/.test(rows[0].trim())) rows.shift();
    const match = rows.shift()?.trim().match(timing);
    const text = rows
      .join(" ")
      .replace(/<\/?(?:i|u|b|font)(?: [^>]*)?>/gi, "")
      .trim();
    const start = match ? clock(match[1]) : NaN,
      end = match ? clock(match[2]) : NaN;
    // NaN covers a missing timing line and an out-of-range clock alike.
    if (!text || !(end > start) || start < (cues.at(-1)?.start ?? 0)) {
      skipped++;
      continue;
    }
    cues.push({ start, end, text });
  }
  if (!cues.length) throw Error("SRT 没有可用的字幕段，请使用 UTF-8 字幕");
  if (skipped) notices.push("已跳过 " + skipped + " 段缺少时间码、文本为空或时间有误的字幕。");
  return cues;
}

const digits = "零一二三四五六七八九";
// Every character that reverses or cancels the sentence when it appears or goes missing.
const negation = /[不没无非勿未别禁莫甭毋弗否]/;
function numeral(raw: string) {
  const s = raw.replace(/[零〇一二两三四五六七八九]/g, (x) =>
    String(digits.indexOf(x === "两" ? "二" : x === "〇" ? "零" : x)),
  );
  if (!/[十百千万亿]/.test(s)) return s;
  let total = 0,
    group = 0,
    pending = "",
    place = 0;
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
    place = Math.log10(unit);
    pending = "";
  }
  // 「三万五」「一千二」「2百5」省略了末位单位，按位权补齐。带「零」的
  // 写法（三万零五）仍按字面相加，避免把 30005 读成 30500。
  const tail =
    pending && !pending.startsWith("0") && place > pending.length
      ? Number(pending) * 10 ** (place - pending.length)
      : Number(pending || 0);
  return String(total + group + tail);
}

type Token = { raw: string; key: string; sound: string; number: boolean; start: number; end: number };
function tokenize(cues: Segment[], names: string[], sound: Map<string, string>) {
  const tokens: Token[] = [];
  const n = "[0-9零〇一二两三四五六七八九十百千万亿]+";
  const d = "[0-9零〇一二两三四五六七八九]";
  const number = new RegExp("^([负-]?)(" + n + ")(?:[.点](" + d + "+))?(?:[ \\t]*(元|块钱?|圆))?", "u");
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

// An alignment that strays k columns beyond the two endpoint diagonals
// needs at least k extra insertions AND k extra deletions (4k in cost).
// Expand until even a tie outside the band is impossible. This preserves
// the dense algorithm's tie-breaking, including repeated words and cue times.
function align(a: Token[], b: Token[]) {
  const n = a.length,
    m = b.length;
  const delta = n - m;
  const prev = new Uint16Array(m + 2),
    curr = new Uint16Array(m + 2);
  for (let slack = 8; ; slack *= 4) {
    const left = Math.max(delta, 0) + slack,
      right = Math.max(-delta, 0) + slack;
    const stride = Math.min(m + 1, left + right + 1);
    const path = new Uint8Array((n + 1) * stride);
    let above = prev,
      row = curr;
    for (let j = 0; j <= Math.min(m, right); j++) above[j] = j * 2;
    const unreachable = 30000;
    for (let i = 1; i <= n; i++) {
      const low = Math.max(0, i - left),
        high = Math.min(m, i + right);
      const offset = i * stride - low,
        x = a[i - 1];
      if (!low) row[0] = i * 2;
      else row[low - 1] = unreachable;
      if (i + right <= m) above[high] = unreachable;
      for (let j = Math.max(1, low); j <= high; j++) {
        const y = b[j - 1];
        // Pairing a number with a non-number is meaningless and hides a missing
        // negation next to a wrong price, so it must lose every tie.
        const diag =
          above[j - 1] +
          (x.key === y.key ? 0 : x.sound === y.sound ? 1 : 2) +
          (x.number === y.number ? 0 : 1);
        const skip = above[j] + 2,
          add = row[j - 1] + 2;
        const best = Math.min(diag, skip, add);
        row[j] = best;
        path[offset + j] = best === diag ? 0 : best === skip ? 1 : 2;
      }
      [above, row] = [row, above];
    }
    if (above[m] < 2 * Math.abs(delta) + 4 * (slack + 1))
      return (i: number, j: number) => path[i * stride + j - Math.max(0, i - left)];
  }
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
  const sound = new Map<string, string>();
  const a = tokenize([{ start: 0, end: 0, text: script }], keys, sound),
    b = tokenize(cues, keys, sound);
  if (!a.length) throw Error("原稿没有有效的台词");
  if (a.length === b.length && a.every((t, i) => t.key === b[i].key)) return [];
  const direction = align(a, b);
  const edits: { i: number; j: number; takeA: boolean; takeB: boolean }[] = [];
  for (let i = a.length, j = b.length; i || j; ) {
    const op = !i ? 2 : !j ? 1 : direction(i, j);
    if (op !== 2) i--;
    if (op !== 1) j--;
    edits.push({ i, j, takeA: op !== 2, takeB: op !== 1 });
  }
  type Edit = (typeof edits)[number];
  // A block that holds two high-priority concerns would label only one of them,
  // so a missing 不 next to a wrong price must not be reported as a price alone.
  function concern(edit: Edit) {
    const tokens = [edit.takeA ? a[edit.i] : undefined, edit.takeB ? b[edit.j] : undefined];
    if (tokens.some((t) => t?.number)) return "number";
    if (tokens.some((t) => t && negation.test(t.raw))) return "negative";
    if (tokens.some((t) => t && keys.includes(t.raw))) return "keyword";
    return "";
  }
  const issues: Issue[] = [];
  let group: Edit[] = [];
  function emit(run: Edit[]) {
    const expected = run.filter((e) => e.takeA).map((e) => a[e.i]);
    const actual = run.filter((e) => e.takeB).map((e) => b[e.j]);
    const first = run[0].i,
      anchor = run[0].j;
    const left = expected.map((t) => t.raw).join(""),
      right = actual.map((t) => t.raw).join("");
    const hasNumber = [...expected, ...actual].some((t) => t.number);
    const negative = negation.test(left + right);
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
  }
  function flush() {
    if (!group.length) return;
    const kinds = group.map(concern);
    if (new Set(kinds.filter(Boolean)).size < 2) emit(group);
    else {
      let run: Edit[] = [],
        kind = "";
      for (const [n, edit] of group.entries()) {
        if (kinds[n] && kinds[n] !== kind && run.length) {
          emit(run);
          run = [];
        }
        if (kinds[n]) kind = kinds[n];
        run.push(edit);
      }
      if (run.length) emit(run);
    }
    group = [];
  }
  for (const edit of edits.reverse()) {
    if (edit.takeA && edit.takeB && a[edit.i].key === b[edit.j].key) {
      flush();
      continue;
    }
    group.push(edit);
  }
  flush();
  return issues;
}
