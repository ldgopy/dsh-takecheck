import { best } from "./ranking.js";
let batchWidth = 1;
const $ = (id) => document.getElementById(id),
  player = $("player"),
  player2 = $("player2");
const titles = {
  number: "金额或数字有差异",
  negative: "否定词有差异",
  keyword: "重点词有差异",
  change: "台词有差异",
  missing: "可能漏读",
  extra: "可能多读",
  homophone: "同音字待核对",
  black: "发现黑屏",
  freeze: "画面疑似冻结",
  silence: "较长静音",
  noAudio: "没有音轨",
  noSpeech: "未识别到人声",
  timing: "字幕超出片尾",
  faceChange: "角色外观待核对",
  productChange: "商品区域有变化",
  unreadable: "可用证据不足",
};
const sources = {
  ocr: "画面字",
  person: "人物",
  product: "商品",
  speech: "语音",
  subtitles: "字幕",
  video: "画面",
  audio: "音轨",
};
const states = { confirmed: "已确认", ignored: "已忽略", pending: "待复核" };
const hints = {
  black: "核对转场和片尾是否符合预期。",
  freeze: "复看这一段，确认是否为刻意定格。",
  silence: "试听停顿，确认是否存在缺音。",
  noAudio: "确认成片是否需要配音。",
  noSpeech: "请复听声道、方言和背景噪声。",
  timing: "检查最后一条字幕的结束时间。",
  faceChange: "比对同一角色及拍摄角度。",
  productChange: "确认包装、颜色及构图。",
  unreadable: "检查参考帧与可见区域。",
};
let report,
  current = 0,
  active = -1,
  filter = "all",
  source = "all",
  comparing = false,
  stopAt = 0,
  files = [],
  controller,
  timer,
  serial = 0,
  storageKey,
  marks = {};
const sourceGroups = {
  dialogue: ["speech", "subtitles", "ocr"],
  visual: ["video", "person", "product"],
  audio: ["audio"],
};
const take = () => report?.takes[current];
function stamp(n) {
  const centis = Math.round(n * 100);
  return (
    String(Math.floor(centis / 6000)).padStart(2, "0") +
    ":" +
    ((centis % 6000) / 100).toFixed(2).padStart(5, "0")
  );
}
const action = (label, fn, cls = "", act = "") => {
  const el = node("button", label, cls);
  el.onclick = fn;
  if (act) el.dataset.act = act;
  return el;
};
function node(tag, text, cls = "") {
  const el = document.createElement(tag);
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
function notify(text) {
  $("notice").hidden = false;
  $("notice").textContent = text;
  clearTimeout(timer);
  timer = setTimeout(() => ($("notice").hidden = true), 5500);
}
async function api(path, body, signal) {
  const res = await fetch("./" + path, {
    method: body ? "POST" : "GET",
    body,
    headers: { "X-Takecheck": "1" },
    signal,
  });
  if (!res.headers.get("content-type")?.includes("application/json"))
    throw Error("请在已登录的 Harness 工作台打开审片师");
  const data = await res.json();
  if (!res.ok) throw Error(data?.error || "审片失败");
  return data;
}
// crypto.subtle exists only in a secure context. A workbench reached over plain
// HTTP on another host has none, and without a fallback every report fails to
// load. Two 32-bit FNV-1a passes key the saved decisions well enough locally.
async function fingerprint(text) {
  if (globalThis.crypto?.subtle) {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, "0")).join("");
  }
  let a = 0x811c9dc5,
    b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0") + text.length.toString(16);
}
async function load(data, isDemo = false, request = serial) {
  if (!data) return notify("还没有聊天审片记录，可导入视频或体验样片");
  const key = JSON.stringify([
    data.script,
    data.takes.map((t) => [t.name, t.duration, t.issues, t.fingerprint]),
  ]);
  const digest = await fingerprint(key);
  if (request !== serial) return;
  storageKey = "takecheck-" + digest;
  marks = {};
  try {
    marks = JSON.parse(localStorage.getItem(storageKey) || "{}") || {};
  } catch {}
  for (const t of report?.takes || []) if (t.url.startsWith("blob:")) URL.revokeObjectURL(t.url);
  report = data;
  $("compare").hidden = data.takes.length < 2;
  setCompare(comparing && data.takes.length > 1);
  $("script").textContent = data.script || data.takes[0]?.drama?.script || "未提供原稿";
  $("total").textContent = data.takes.length;
  $("export").disabled = false;
  $("badge").textContent = isDemo ? "体验样片" : "本地视频";
  $("takes").replaceChildren(
    ...data.takes.map((t, i) => {
      const button = action("", () => select(i), "take");
      const thumb = node("video");
      thumb.muted = true;
      thumb.preload = "metadata";
      thumb.src = t.url + "#t=0.3";
      const desc = node("div");
      desc.append(node("b", t.name), node("small", stamp(t.duration) + " · " + t.issues.length + " 项"));
      if (data.preferred === i) {
        const tag = node("span", "建议优先看", "flag");
        tag.title = "同类检查中加权疑点最少。重点项权重 10，其余为 1。";
        desc.append(tag);
      }
      button.append(thumb, desc);
      button.title = t.name;
      return button;
    }),
  );
  select(0);
}
function select(i) {
  current = i;
  active = take().issues.length ? 0 : -1;
  filter = "all";
  source = "all";
  stopAt = 0;
  const t = take();
  $("empty").hidden = true;
  $("subtitle").hidden = true;
  player.pause();
  player.src = t.url;
  player.load();
  if (comparing) {
    player2.src = other().url;
    player2.load();
  }
  $("title").textContent = t.name;
  $("meta").textContent = t.width + " × " + t.height + "   ·   " + t.codec.toUpperCase();
  $("seek").max = t.duration;
  $("duration").textContent = stamp(t.duration);
  showEvidence(t);
  $("scope").textContent = t.vision
    ? "抽帧识别有遗漏可能。相似度只供复核，低分也可能来自遮挡或镜头切换。"
    : t.checks.includes("speech")
      ? "语音识别可能有误。点击时间点复听原声，确认后再补拍。"
      : t.checks.includes("subtitles")
        ? "当前核对原稿与字幕，未识别实际发音。请复听原声确认。"
        : "仅检查画面和音轨。未核对台词。";
  [...$("takes").children].forEach((e, j) => e.classList.toggle("active", i === j));
  $("issues").scrollTop = 0;
  draw();
  tick();
}
const status = (j, i = current) => marks[i + "-" + j] || "pending";
function visible(j) {
  const x = take().issues[j];
  if (filter !== "all" && status(j) !== filter) return false;
  if (source === "all") return true;
  if (source === "high") return x.priority === "high";
  return sourceGroups[source].includes(x.source);
}
// Highlight only the differing middle so a long block stays readable.
function edges(left, right) {
  let head = 0;
  while (head < left.length && head < right.length && left[head] === right[head]) head++;
  let tail = 0;
  while (
    tail < left.length - head &&
    tail < right.length - head &&
    left[left.length - 1 - tail] === right[right.length - 1 - tail]
  )
    tail++;
  return [head, tail];
}
function pair(text, cls, head, tail) {
  const wrap = node("span", undefined, "pair");
  if (!head && !tail) {
    wrap.append(node("b", text, cls));
    return wrap;
  }
  if (head) wrap.append(node("b", text.slice(0, head), cls));
  const mid = text.slice(head, text.length - tail);
  if (mid) wrap.append(node("mark", mid));
  if (tail) wrap.append(node("b", text.slice(text.length - tail), cls));
  return wrap;
}
function mark(j, state) {
  marks[current + "-" + j] = status(j) === state ? "pending" : state;
  try {
    localStorage.setItem(storageKey, JSON.stringify(marks));
  } catch {
    notify("浏览器无法保存，请关闭前导出");
  }
  draw();
}
function jump(j, listen = false) {
  const issue = take().issues[j];
  active = j;
  if (!visible(j)) {
    filter = "all";
    source = "all";
  }
  player.pause();
  stopAt = 0;
  player.currentTime = Math.max(0, issue.start - (listen ? 1.25 : 0));
  draw();
  tick();
  $("issue" + j)?.scrollIntoView({ block: "nearest" });
  if (listen) {
    stopAt = Math.max(issue.end, issue.start + 0.45) + 1;
    play();
  }
}
function draw() {
  const t = take(),
    issues = t.issues;
  // Rebuilding the list drops the focused button, so remember and restore it.
  const held = document.activeElement;
  const heldCard = held?.closest?.("#issues .issue");
  const focusId = heldCard && held?.dataset?.act ? heldCard.id + "|" + held.dataset.act : "";
  $("issuesTotal").textContent = issues.length;
  $("prompts").disabled = !issues.some((_, j) => status(j) !== "ignored");
  $("done").textContent =
    issues.filter((_, j) => status(j) !== "pending").length + " / " + issues.length + " 已复核";
  $("issues").replaceChildren();
  $("tracks").replaceChildren();
  for (const el of document.querySelectorAll("[data-filter]"))
    el.classList.toggle("selected", el.dataset.filter === filter);
  for (const el of document.querySelectorAll("[data-source]"))
    el.classList.toggle("selected", el.dataset.source === source);
  $("ruler").replaceChildren(
    ...[0, 1, 2, 3, 4].map((i) => node("span", stamp((t.duration * i) / 4).slice(0, 5))),
  );
  for (const [label, group] of [
    ["对白", sourceGroups.dialogue],
    ["画面", sourceGroups.visual],
    ["音轨", sourceGroups.audio],
  ]) {
    const row = node("div", undefined, "track"),
      rail = node("div", undefined, "rail");
    row.append(node("span", label), rail);
    $("tracks").append(row);
    issues.forEach((x, j) => {
      if (!group.includes(x.source) || x.kind === "unreadable") return;
      const el = action("", () => jump(j), "marker " + x.priority + (j === active ? " sel" : ""));
      el.title = titles[x.kind] + " " + stamp(x.start);
      el.setAttribute("aria-label", el.title);
      el.style.left = Math.min(99, (100 * x.start) / t.duration) + "%";
      el.style.width = ((x.end - x.start) * 100) / t.duration + "%";
      if (status(j) === "ignored" || !visible(j)) el.style.opacity = 0.35;
      rail.append(el);
    });
  }
  issues.forEach((x, j) => {
    if (!visible(j)) return;
    const card = node("div", undefined, "issue " + x.priority + (active === j ? " active" : ""));
    card.id = "issue" + j;
    const a = action("", () => jump(j), "jump", "jump"),
      line = node("span", undefined, "row");
    line.append(
      node("span", stamp(x.start), "time"),
      node("b", titles[x.kind]),
      node("span", undefined, "spacer"),
      node("small", sources[x.source]),
    );
    a.append(line);
    if (x.expected !== undefined) {
      const [head, tail] = x.expected && x.actual ? edges(x.expected, x.actual) : [0, 0];
      const diff = node("span", undefined, "diff");
      diff.append(
        node("span", report.script ? "原稿" : "字幕"),
        pair(x.expected || "（无）", "good", head, tail),
        node("span", sources[x.source]),
        pair(x.actual || "（无）", "bad", head, tail),
      );
      a.append(diff);
      a.title = "原稿上下文 · " + x.context;
    } else a.append(node("span", (x.end - x.start).toFixed(2) + " 秒 · " + hints[x.kind], "detail"));
    card.append(a);
    if (x.shot) card.append(node("small", x.shot + " · 原片 " + stamp(x.sourceAt), "detail"));
    if (x.score != null) {
      const ref = action(
        "相似度 " + x.score.toFixed(2) + " · 查看参考帧 " + stamp(x.referenceAt),
        () => seekTo(x.referenceAt),
        "ref",
        "ref",
      );
      card.append(ref);
    }
    const ops = node("div", undefined, "actions");
    ops.append(
      action(
        ["video", "person", "product", "ocr"].includes(x.source) ? "▶ 复看" : "▶ 复听",
        () => jump(j, true),
        "",
        "listen",
      ),
    );
    for (const [key, name] of [
      ["confirmed", "确认"],
      ["ignored", "忽略"],
    ]) {
      const chosen = status(j) === key;
      const b = action(chosen ? "✓ " + states[key] : name, () => mark(j, key), chosen ? "chosen" : "", key);
      b.setAttribute("aria-pressed", String(chosen));
      ops.append(b);
    }
    card.append(ops);
    $("issues").append(card);
  });
  if (!$("issues").children.length)
    $("issues").append(
      node("p", issues.length ? "此分类暂无记录" : "本次检查未发现疑点，发布前请再看一遍。"),
    );
  if (focusId) {
    const [id, act] = focusId.split("|");
    document.querySelector("#" + CSS.escape(id) + " [data-act='" + act + "']")?.focus();
  }
}
function tick() {
  const s = player.currentTime || 0;
  $("now").textContent = stamp(s);
  $("seek").value = s;
  $("tracks").style.setProperty("--time", (100 * s) / (take()?.duration || 1) + "%");
  if (comparing && player2.readyState >= 1 && Math.abs(player2.currentTime - s) > 0.15)
    player2.currentTime = s;
  const cue = (take()?.subtitles || take()?.transcript || []).find((c) => s >= c.start && s < c.end);
  $("subtitle").hidden = !cue;
  $("subtitle").textContent = cue?.text || "";
  if (stopAt && s >= stopAt) {
    player.pause();
    stopAt = 0;
  }
}
function play() {
  player.play().catch(() => notify("无法预览该编码，建议转换为 H.264 + AAC 的 MP4"));
}
function toggle() {
  stopAt = 0;
  player.paused ? play() : player.pause();
}
// Side-by-side playback pairs the selected take with the first other take.
function other() {
  return report?.takes[current === 0 ? 1 : 0];
}
function setCompare(on) {
  comparing = !!on && (report?.takes.length ?? 0) > 1;
  $("screen").classList.toggle("compare", comparing);
  $("compare").setAttribute("aria-pressed", String(comparing));
  $("compare").textContent = comparing ? "退出对比" : "对比";
  if (!comparing) {
    player2.pause();
    player2.removeAttribute("src");
    player2.load();
    return;
  }
  player2.src = other().url;
  player2.load();
  player2.currentTime = player.currentTime || 0;
}
$("compare").onclick = () => setCompare(!comparing);
player.onplay = () => {
  $("play").textContent = "Ⅱ";
  if (comparing) player2.play().catch(() => {});
};
player.onpause = () => {
  $("play").textContent = "▶";
  if (comparing) player2.pause();
};
player.onloadedmetadata = () => {
  if (active >= 0) player.currentTime = take().issues[active].start;
  tick();
};
player.ontimeupdate = player.onseeked = tick;
player.onerror = () => {
  $("empty").hidden = false;
  $("empty").textContent = "预览不可用，请确认原文件仍在并使用 H.264 / AAC MP4。";
};
$("play").onclick = player.onclick = toggle;
$("seek").oninput = (e) => {
  stopAt = 0;
  player.currentTime = +e.target.value;
  tick();
};
$("speed").onclick = () => {
  const speeds = [1, 1.25, 1.5, 2, 0.75];
  player.playbackRate = speeds[(speeds.indexOf(player.playbackRate) + 1) % speeds.length];
  $("speed").textContent = player.playbackRate + "×";
};
$("full").onclick = () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : $("screen")
        .requestFullscreen()
        .catch(() => notify("此环境不支持全屏"));
document.onkeydown = (e) => {
  if (document.querySelector("dialog[open]") || /INPUT|TEXTAREA|BUTTON/.test(e.target.tagName)) return;
  if (e.key === " ") {
    e.preventDefault();
    toggle();
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    stopAt = 0;
    player.currentTime += e.key === "ArrowLeft" ? -2 : 2;
  }
  if (e.key === "Escape") $("close").click();
};
for (const el of document.querySelectorAll("[data-filter]"))
  el.onclick = () => {
    filter = el.dataset.filter;
    draw();
  };
for (const el of document.querySelectorAll("[data-source]"))
  el.onclick = () => {
    source = el.dataset.source;
    draw();
  };
$("close").hidden = parent === window;
$("close").onclick = () => {
  player.pause();
  parent.postMessage("takecheck:close", location.origin);
};
window.addEventListener("message", (e) => {
  if (e.origin === location.origin && e.data === "takecheck:pause") player.pause();
});
async function openReport(mode) {
  const id = ++serial;
  try {
    let data = mode !== "demo" ? await api("latest") : null;
    if (!data && mode !== "latest") data = await api("demo", "{}");
    if (id === serial) await load(data, !!data?.takes[0]?.url.endsWith("/demo-0"), id);
  } catch (err) {
    notify(err.message);
    $("empty").textContent = "点击导入视频，开始审片。";
  }
}
$("latest").onclick = () => openReport("latest");
$("demo").onclick = () => openReport("demo");
async function openHistory() {
  player.pause();
  $("savedList").replaceChildren();
  $("savedInfo").textContent = "读取中…";
  $("saved").showModal();
  try {
    const rows = await api("reports");
    if (!$("saved").open) return;
    $("savedInfo").textContent = rows.length ? "点击下载完整 JSON 报告。" : "还没有保存的报告。";
    $("savedList").replaceChildren(
      ...rows.map((r) => {
        const row = node("div", undefined, "saved");
        row.append(
          node("b", new Date(r.at).toLocaleString("zh-CN")),
          node("small", r.takes.map((t) => t.name + " · " + t.issues + " 项").join("；")),
        );
        const link = node("a", "下载");
        link.href = "./reports/" + r.name;
        link.download = "takecheck-" + r.name;
        row.append(link);
        return row;
      }),
    );
  } catch (err) {
    $("savedInfo").textContent = err.message;
  }
}
$("historyBtn").onclick = openHistory;
$("exitSaved").onclick = () => $("saved").close();
$("import").onclick = () => {
  player.pause();
  $("progress").textContent = "";
  refresh();
  $("modal").showModal();
};
$("cancel").onclick = () => (controller ? controller.abort() : $("modal").close());
$("modal").oncancel = (e) => {
  if (controller) {
    e.preventDefault();
    controller.abort();
  }
};
async function choose(list) {
  if (controller) return;
  const selected = Array.from(list);
  const previous = files.find((x) => /\.txt$/i.test(x.name));
  files = selected;
  const txt = selected.find((x) => /\.txt$/i.test(x.name));
  if (previous || txt) $("copy").value = "";
  if (txt) {
    if (txt.size > 100000) {
      $("progress").textContent = "原稿超过 100 KB";
      return;
    }
    const text = await txt.text();
    if (files !== selected) return;
    if (text.length > 12000) {
      $("progress").textContent = "原稿超过 12000 个字符，请分段核对";
      return;
    }
    $("copy").value = text;
  }
  $("selection").textContent = files.map((x) => x.name).join(" · ");
}
$("files").onchange = (e) => choose(e.target.files);
$("drop").ondragover = (e) => e.preventDefault();
$("drop").ondrop = (e) => {
  e.preventDefault();
  choose(e.dataTransfer.files);
};
$("form").onsubmit = async (e) => {
  e.preventDefault();
  if (controller) return;
  const clips = files.filter((x) => /\.(mp4|mov|m4v|mkv|webm|avi|flv)$/i.test(x.name));
  const script = $("copy").value.trim(),
    speech = $("asr").checked;
  if (script.length > 12000) {
    $("progress").textContent = "原稿超过 12000 个字符，请分段核对";
    return;
  }
  const names = $("names")
    .value.split(/[,，、]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const takes = [];
  const batch = new AbortController();
  controller = batch;
  const signal = batch.signal;
  $("submit").disabled = true;
  try {
    const sidecar = (name) => files.find((f) => f.name.toLowerCase() === name);
    let drama;
    if (sidecar("plan.json") || sidecar("export.json") || sidecar("captions.ass")) {
      if (
        !sidecar("plan.json") ||
        !sidecar("export.json") ||
        clips.length !== 1 ||
        clips[0].name.toLowerCase() !== "final.mp4"
      )
        throw Error("短剧请一起选中同一集的 final.mp4、plan.json 和 export.json");
      if (files.some((f) => /\.json$/i.test(f.name) && f.size > 300000))
        throw Error("短剧描述文件超过 300 KB");
      if (files.some((f) => /\.ass$/i.test(f.name) && f.size > 100000))
        throw Error("captions.ass 超过 100 KB");
      drama = {
        plan: await sidecar("plan.json").text(),
        timeline: await sidecar("export.json").text(),
        captions: await sidecar("captions.ass")?.text(),
      };
    }
    const ocr = $("ocr").checked,
      person = $("person").checked,
      product = $("product").checked;
    const referenceAt =
      (person || product) && $("referenceAt").value !== "" ? Number($("referenceAt").value) : undefined;
    const regionText = $("region")
      .value.split(/[,，]/)
      .map((v) => v.trim());
    const productRegion = product ? regionText.map((v) => Number(v) / 100) : undefined;
    if (
      product &&
      (regionText.length !== 4 ||
        regionText.some((v) => !v) ||
        !productRegion.every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
    )
      throw Error("请输入 4 个 0 至 100 的区域百分比");
    const ocrTopPercent = Number($("ocrTop").value);
    if (ocr && !(ocrTopPercent >= 50 && ocrTopPercent <= 90))
      throw Error("字幕上边界需在 50%–90% 之间");
    if (files.some((f) => /\.txt$/i.test(f.name) && f.size > 100000)) throw Error("原稿超过 100 KB");
    if (clips.length < 1 || clips.length > 12) throw Error("请选择 1–12 条视频");
    let next = 0,
      complete = 0;
    async function processClip(file, i) {
      if (file.size > 512 * 1024 * 1024) throw Error(file.name + " 超过 512 MiB");
      const side = files.find(
        (x) => x.name.toLowerCase() === file.name.replace(/\.[^.]+$/, ".srt").toLowerCase(),
      );
      if (side?.size > 100000) throw Error("字幕超过 100 KB");
      if (script && !side && !speech && !ocr && !drama) throw Error("请添加同名 SRT、识别实际音轨或开启 OCR");
      const meta = {
        name: file.name,
        srt: side ? await side.text() : undefined,
        options: {
          script,
          names,
          speech,
          ocr,
          ocrTop: ocr ? ocrTopPercent / 100 : undefined,
          person,
          product,
          referenceAt,
          productRegion,
        },
        drama,
      };
      signal.throwIfAborted();
      const body = new Blob([JSON.stringify(meta) + "\n", file]);
      const t = await api("inspect", body, signal);
      signal.throwIfAborted();
      takes[i] = { ...t, url: URL.createObjectURL(file), fingerprint: file.size + "-" + file.lastModified };
      $("progress").textContent = "已检查 " + ++complete + " / " + clips.length + " · " + file.name;
    }
    $("progress").textContent = "正在检查 0 / " + clips.length;
    const workers = Array.from({ length: Math.min(batchWidth, clips.length) }, async () => {
      while (next < clips.length) {
        signal.throwIfAborted();
        const index = next++;
        await processClip(clips[index], index);
      }
    });
    try {
      await Promise.all(workers);
    } catch (error) {
      if (!signal.aborted) batch.abort(error);
      await Promise.allSettled(workers);
      throw error;
    }
    signal.throwIfAborted();
    const preferred = best(takes);
    serial++;
    await load({ takes, script: script || takes[0]?.drama?.script, preferred });
    $("modal").close();
  } catch (err) {
    for (const t of takes) if (t) URL.revokeObjectURL(t.url);
    $("progress").textContent = err.name === "AbortError" ? "已取消" : err.message;
  } finally {
    controller = null;
    $("submit").disabled = false;
  }
};
$("export").onclick = () => $("exports").showModal();
$("dismiss").onclick = () => $("exports").close();
function download(json) {
  const lines = ["# TakeCheck 补拍清单", "", "待复核项需先回看片段。字幕差异不代表实际口误。"];
  const safe = (s) =>
    String(s)
      .replace(/[\r\n]/g, " ")
      .replace(/[\\\x60*_[\]<>#]/g, "\\$&");
  const takes = report.takes.map(({ url, fingerprint, reviewId, ...t }, i) => {
    lines.push("", "## " + safe(t.name), "");
    const issues = t.issues.map((x, j) => ({ ...x, decision: status(j, i) }));
    for (const x of issues.filter((x) => x.decision !== "ignored")) {
      lines.push(
        "- " +
          stamp(x.start) +
          " – " +
          stamp(x.end) +
          " · " +
          states[x.decision] +
          " · " +
          sources[x.source] +
          " · " +
          titles[x.kind] +
          (x.expected === undefined
            ? " · " + hints[x.kind]
            : " · " + safe(x.expected || "（无）") + " → " + safe(x.actual || "（无）")),
      );
    }
    for (const x of issues.filter((x) => x.decision !== "ignored" && x.retake))
      lines.push("", "  " + safe(x.retake));
    const selected = promptSelection(t, i);
    const prompts = t.promptKey === selected.join(",") ? t.promptText : automaticPrompts(t, selected);
    if (prompts) lines.push("", "### 补拍提示词", "", ...prompts.split("\n").map(safe));
    if (issues.every((x) => x.decision === "ignored")) lines.push("暂无待处理项。");
    return { ...t, issues };
  });
  const data = json ? JSON.stringify({ ...report, takes }, null, 2) : lines.join("\n");
  const a = node("a");
  a.href = URL.createObjectURL(
    new Blob([data], { type: json ? "application/json" : "text/markdown;charset=utf-8" }),
  );
  a.download = "takecheck-" + Date.now() + (json ? ".json" : ".md");
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  $("exports").close();
}
$("json").onclick = () => download(true);
$("notes").onclick = () => download(false);
openReport("initial");
function refresh() {
  api("status")
    .then((s) => {
      batchWidth = s.batchWidth === 2 ? 2 : 1;
      const ready = s.modelsPresent && s.speechEngine;
      $("engine").textContent = !s.mediaReady
        ? "FFmpeg 未就绪"
        : ready
          ? "本地语音模型已安装"
          : "音画与字幕检查就绪";
      for (const key of ["ocr", "person", "product"]) {
        $(key).disabled = !s.groups?.[key]?.present;
        if ($(key).disabled) $(key).checked = false;
      }
      updateReference();
      $("asr").disabled = !ready;
      if (!ready) $("asr").checked = false;
      $("info").textContent =
        (ready ? "" : "请在对话中调用 takecheckSetup 安装语音模型（约 227 MiB）。") +
        (["ocr", "person", "product"].some((k) => $(k).disabled)
          ? "视觉模型可在对话中通过 takecheckSetup 选择 vision 安装。"
          : "") +
        "文件仅交给当前 Harness 主机，审片后移除临时副本。";
    })
    .catch((e) => notify(e.message));
}
$("asr").disabled = true;
refresh();
function updateReference() {
  $("ocrlimit").hidden = !$("ocr").checked;
  $("references").hidden = !$("person").checked && !$("product").checked;
  $("area").hidden = !$("product").checked;
}
$("ocr").onchange = $("person").onchange = $("product").onchange = updateReference;
function seekTo(at) {
  stopAt = 0;
  player.pause();
  player.currentTime = at;
  tick();
}
function showEvidence(t) {
  const box = $("signals");
  box.replaceChildren();
  const notes = t.notices || [];
  box.hidden = !t.vision && !t.drama && !notes.length;
  // Skipped cues and unrecognised caption styles change what the diff can prove,
  // so they belong beside the evidence rather than in the console.
  for (const message of notes) box.append(node("p", message));
  if (t.drama) {
    const cuts = t.drama.cuts,
      nav = node("div", undefined, "minutes");
    box.append(node("div", "短剧镜头 · " + cuts.length + " 段", "overline"), nav);
    for (const c of cuts) {
      const b = action(c.shot + " " + stamp(c.start), () => seekTo(c.start));
      b.title = "原片 " + stamp(c.sourceStart) + "  " + c.dialogue.join(" ");
      nav.append(b);
    }
  }
  const v = t.vision;
  if (!v) return;
  box.append(node("div", "视觉抽检 · " + v.samples + " 帧", "overline"));
  for (const k of ["person", "product"]) {
    const c = v[k];
    if (!c) continue;
    box.append(node("p", sources[k] + " · 已比对 " + c.compared + " 帧，跳过 " + c.skipped + " 帧"));
    if (c.referenceAt != null)
      box.append(action("回看" + sources[k] + "参考 " + stamp(c.referenceAt), () => seekTo(c.referenceAt)));
  }
  if (v.ocr.length) {
    const details = node("details");
    details.open = true;
    details.append(node("summary", "画面文字 · " + v.ocr.length + " 段"));
    for (const c of v.ocr) {
      const b = action(stamp(c.start) + "  " + c.text, () => seekTo(c.start));
      b.title = "识别置信分 " + c.confidence.toFixed(2);
      details.append(b);
    }
    box.append(details);
  }
  for (const message of v.notices) box.append(node("p", message));
}
function automaticPrompts(t, indices) {
  if (
    t.retakes?.mode === "ai" &&
    indices.length === Math.min(t.issues.length, 12) &&
    indices.every((n, i) => n === i + 1)
  )
    return t.retakes.text;
}
function promptSelection(t, i = current) {
  const selected = t.issues.map((_, j) => ({ index: j + 1, state: status(j, i) }));
  const confirmed = selected.filter((v) => v.state === "confirmed");
  return (confirmed.length ? confirmed : selected.filter((v) => v.state === "pending"))
    .slice(0, 12)
    .map((v) => v.index);
}
let pendingWriter;
$("prompts").onclick = async () => {
  player.pause();
  const t = take(),
    indices = promptSelection(t);
  if (!indices.length) return;
  const same = t.promptKey === indices.join(",");
  const automatic = automaticPrompts(t, indices);
  $("draft").value = same
    ? t.promptText
    : automatic
      ? automatic
      : indices.map((i) => i + ". " + t.issues[i - 1].retake).join("\n\n");
  $("promptScope").textContent =
    t.name +
    " · " +
    (status(indices[0] - 1) === "confirmed" ? "已确认" : "待复核") +
    " " +
    indices.length +
    " 项 · " +
    (same || automatic ? "已保存提示词" : "本地草稿") +
    "（最多 12 项）";
  $("draft").readOnly = false;
  $("writer").showModal();
  $("generate").disabled = true;
  $("privacy").textContent = "检查 Harness 默认文本模型…";
  try {
    const { model } = await api("model");
    if (!$("writer").open || t !== take()) return;
    $("generate").disabled = !model;
    $("privacy").textContent = model
      ? "点击生成会将所选问题和相关台词文字发送给 " + model + "，可能计费。不会提交音视频或发起补拍。"
      : "未配置 Harness 默认文本模型，可以编辑并复制本地草稿。";
  } catch (err) {
    $("privacy").textContent = err.message;
  }
};
$("generate").onclick = async () => {
  const t = take(),
    indices = promptSelection(t);
  const ctl = new AbortController();
  pendingWriter = ctl;
  $("generate").disabled = true;
  $("draft").readOnly = true;
  $("generate").textContent = "生成中…";
  try {
    const data = await api(
      "retakes",
      JSON.stringify({ reviewId: t.reviewId, indices, ai: true }),
      ctl.signal,
    );
    if (ctl.signal.aborted) return;
    $("draft").value = data.text;
    $("promptScope").textContent = "AI 提示词 · " + data.model + " · 发布前请核对原文";
    t.promptText = data.text;
    t.promptKey = indices.join(",");
  } catch (err) {
    if (!ctl.signal.aborted) $("privacy").textContent = err.message;
  } finally {
    if (pendingWriter === ctl) {
      pendingWriter = null;
      $("draft").readOnly = false;
      $("generate").disabled = !$("writer").open;
      $("generate").textContent = "用 AI 生成";
    }
  }
};
$("draft").oninput = () => {
  const t = take();
  t.promptText = $("draft").value;
  t.promptKey = promptSelection(t).join(",");
};
$("writer").onclose = () => {
  pendingWriter?.abort();
  pendingWriter = null;
  $("generate").textContent = "用 AI 生成";
  $("copyDraft").textContent = "复制提示词";
};
$("exitWriter").onclick = () => $("writer").close();
$("copyDraft").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("draft").value);
    $("copyDraft").textContent = "已复制";
  } catch {
    $("draft").select();
    $("copyDraft").textContent = "请按 Ctrl+C";
  }
};
