"use strict";
const $ = (id) => document.getElementById(id),
  player = $("player");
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
};
const sources = { speech: "语音", subtitles: "字幕", video: "画面", audio: "音轨" };
const states = { confirmed: "已确认", ignored: "已忽略", pending: "待复核" };
const hints = {
  black: "核对转场和片尾是否符合预期。",
  freeze: "复看这一段，确认是否为刻意定格。",
  silence: "试听停顿，确认是否存在缺音。",
  noAudio: "确认成片是否需要配音。",
  noSpeech: "请复听声道、方言和背景噪声。",
  timing: "检查最后一条字幕的结束时间。",
};
let report,
  current = 0,
  active = -1,
  filter = "all",
  stopAt = 0,
  files = [],
  controller,
  timer,
  serial = 0,
  storageKey,
  marks = {};
const take = () => report?.takes[current];
const stamp = (n) => String(Math.floor(n / 60)).padStart(2, "0") + ":" + (n % 60).toFixed(2).padStart(5, "0");
const action = (label, fn, cls = "") => {
  const el = node("button", label, cls);
  el.onclick = fn;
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
async function load(data, isDemo = false) {
  if (!data) return notify("还没有聊天审片记录，可导入视频或体验样片");
  const key = JSON.stringify([
    data.script,
    data.takes.map((t) => [t.name, t.duration, t.issues, t.fingerprint]),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  storageKey =
    "takecheck-" +
    Array.from(new Uint8Array(digest))
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("");
  marks = {};
  try {
    marks = JSON.parse(localStorage.getItem(storageKey) || "{}") || {};
  } catch {}
  for (const t of report?.takes || []) if (t.url.startsWith("blob:")) URL.revokeObjectURL(t.url);
  report = data;
  $("script").textContent = data.script || "未提供原稿";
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
  stopAt = 0;
  const t = take();
  $("empty").hidden = true;
  $("subtitle").hidden = true;
  player.pause();
  player.src = t.url;
  player.load();
  $("title").textContent = t.name;
  $("meta").textContent = t.width + " × " + t.height + "   ·   " + t.codec.toUpperCase();
  $("seek").max = t.duration;
  $("duration").textContent = stamp(t.duration);
  $("scope").textContent = t.checks.includes("speech")
    ? "语音识别可能有误。点击时间点复听原声，确认后再补拍。"
    : t.checks.includes("subtitles")
      ? "当前核对原稿与 SRT，未识别实际发音。请复听原声确认。"
      : "仅检查画面和音轨。未核对台词。";
  [...$("takes").children].forEach((e, j) => e.classList.toggle("active", i === j));
  $("issues").scrollTop = 0;
  draw();
  tick();
}
const status = (j, i = current) => marks[i + "-" + j] || "pending";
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
  if (filter !== "all" && status(j) !== filter) filter = "all";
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
  $("issuesTotal").textContent = issues.length;
  $("done").textContent =
    issues.filter((_, j) => status(j) !== "pending").length + " / " + issues.length + " 已复核";
  $("issues").replaceChildren();
  $("tracks").replaceChildren();
  for (const el of document.querySelectorAll("[data-filter]"))
    el.classList.toggle("selected", el.dataset.filter === filter);
  $("ruler").replaceChildren(
    ...[0, 1, 2, 3, 4].map((i) => node("span", stamp((t.duration * i) / 4).slice(0, 5))),
  );
  for (const [label, group] of [
    ["对白", ["speech", "subtitles"]],
    ["画面", ["video"]],
    ["音轨", ["audio"]],
  ]) {
    const row = node("div", undefined, "track"),
      rail = node("div", undefined, "rail");
    row.append(node("span", label), rail);
    $("tracks").append(row);
    issues.forEach((x, j) => {
      if (!group.includes(x.source)) return;
      const el = action("", () => jump(j), "marker " + x.priority + (j === active ? " sel" : ""));
      el.title = titles[x.kind] + " " + stamp(x.start);
      el.setAttribute("aria-label", el.title);
      el.style.left = Math.min(99, (100 * x.start) / t.duration) + "%";
      el.style.width = ((x.end - x.start) * 100) / t.duration + "%";
      if (status(j) === "ignored") el.style.opacity = 0.35;
      rail.append(el);
    });
  }
  issues.forEach((x, j) => {
    if (filter !== "all" && filter !== status(j)) return;
    const card = node("div", undefined, "issue " + x.priority + (active === j ? " active" : ""));
    card.id = "issue" + j;
    const a = action("", () => jump(j), "jump"),
      line = node("span", undefined, "row");
    line.append(
      node("span", stamp(x.start), "time"),
      node("b", titles[x.kind]),
      node("span", undefined, "spacer"),
      node("small", sources[x.source]),
    );
    a.append(line);
    if (x.expected !== undefined) {
      const diff = node("span", undefined, "diff");
      diff.append(
        node("span", report.script ? "原稿" : "字幕"),
        node("b", x.expected || "（无）", "good"),
        node("span", sources[x.source]),
        node("b", x.actual || "（无）", "bad"),
      );
      a.append(diff);
      a.title = "原稿上下文 · " + x.context;
    } else a.append(node("span", (x.end - x.start).toFixed(2) + " 秒 · " + hints[x.kind], "detail"));
    card.append(a);
    const ops = node("div", undefined, "actions");
    ops.append(action(x.source === "video" ? "▶ 复看" : "▶ 复听", () => jump(j, true)));
    for (const [key, name] of [
      ["confirmed", "确认"],
      ["ignored", "忽略"],
    ]) {
      const chosen = status(j) === key;
      const b = action(chosen ? "✓ " + states[key] : name, () => mark(j, key), chosen ? "chosen" : "");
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
}
function tick() {
  const s = player.currentTime || 0;
  $("now").textContent = stamp(s);
  $("seek").value = s;
  $("tracks").style.setProperty("--time", (100 * s) / (take()?.duration || 1) + "%");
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
player.onplay = () => ($("play").textContent = "Ⅱ");
player.onpause = () => ($("play").textContent = "▶");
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
    if (id === serial) await load(data, !!data?.takes[0]?.url.endsWith("/demo-0"));
  } catch (err) {
    notify(err.message);
    $("empty").textContent = "点击导入视频，开始审片。";
  }
}
$("latest").onclick = () => openReport("latest");
$("demo").onclick = () => openReport("demo");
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
  files = Array.from(list);
  const txt = files.find((x) => /\.txt$/i.test(x.name));
  if (txt && txt.size < 100000) $("copy").value = await txt.text();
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
  const names = $("names")
    .value.split(/[,，、]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const takes = [];
  controller = new AbortController();
  $("submit").disabled = true;
  try {
    if (clips.length < 1 || clips.length > 12) throw Error("请选择 1–12 条视频");
    for (const [i, file] of clips.entries()) {
      if (file.size > 512 * 1024 * 1024) throw Error(file.name + " 超过 512 MiB");
      const side = files.find(
        (x) => x.name.toLowerCase() === file.name.replace(/\.[^.]+$/, ".srt").toLowerCase(),
      );
      if (side?.size > 100000) throw Error("字幕超过 100 KB");
      if (script && !side && !speech) throw Error("请添加与视频同名的 SRT 或勾选识别实际音轨");
      const meta = {
        name: file.name,
        srt: side ? await side.text() : undefined,
        options: { script, names, speech },
      };
      $("progress").textContent = "正在检查 " + (i + 1) + " / " + clips.length + " · " + file.name;
      const body = new Blob([JSON.stringify(meta) + "\n", file]);
      const t = await api("inspect", body, controller.signal);
      takes.push({ ...t, url: URL.createObjectURL(file), fingerprint: file.size + "-" + file.lastModified });
    }
    const scores = takes.map((t) => t.issues.reduce((a, x) => a + (x.priority === "high" ? 10 : 1), 0));
    const min = Math.min(...scores);
    const preferred =
      takes.length > 1 &&
      takes.every((t) => t.checks.join() === takes[0].checks.join()) &&
      scores.filter((x) => x === min).length === 1
        ? scores.indexOf(min)
        : null;
    serial++;
    await load({ takes, script, preferred });
    $("modal").close();
  } catch (err) {
    for (const t of takes) URL.revokeObjectURL(t.url);
    $("progress").textContent = controller.signal.aborted ? "已取消" : err.message;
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
  const takes = report.takes.map(({ url, fingerprint, ...t }, i) => {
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
      const ready = s.modelsPresent && s.speechEngine;
      $("engine").textContent = !s.mediaReady
        ? "FFmpeg 未就绪"
        : ready
          ? "本地语音模型已安装"
          : "音画与字幕检查就绪";
      $("asr").disabled = !ready;
      if (!ready) $("asr").checked = false;
      $("info").textContent =
        (ready ? "" : "请在对话中调用 takecheckSetup 安装语音模型（约 227 MiB）。") +
        "未勾选时可用同名 SRT 核对原稿。文件送至当前 Harness 主机，检查后移除临时副本。";
    })
    .catch((e) => notify(e.message));
}
$("asr").disabled = true;
refresh();
