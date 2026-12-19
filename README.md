# TakeCheck · AI 审片师

[English](README.en.md) · [npm](https://www.npmjs.com/package/dsh-takecheck) · [试用样片](examples/) · [实现与测试](docs/implementation.md)

**原稿写的是 9.9 元，视频里却说成了 99 元。点一下，直接复听那一秒。**

在 DeepSeek Harness 内对照原稿审查普通话口播或 SRT 字幕，同时检查黑屏、冻结和长静音。一次对比最多 12 个版本，确认或忽略疑点，导出补拍清单。视频可以来自手机、剪辑软件或任意生成工具。

![Harness 内的 TakeCheck 工作台，A 版的实际语音在 2.25 秒附近读成九十九元](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/desktop.png)

## 安装和试用

在 DeepSeek Harness 的插件管理器安装并启用 **`dsh-takecheck@latest`**。也可以直接把下面这段发给 Harness。

> 请用 plugin_manager 在当前配置安装并启用 npm 包 dsh-takecheck@latest。启用后先调用 takecheckStatus，再调用 takecheckDemo，告诉我两个版本的差别。暂时不要下载语音模型。

打开左侧「更多」里的「AI 审片师」，或从插件详情页打开。刚安装时若入口未出现，请重新加载客户端或完全退出后重启。点「体验样片」即可。插件使用 npm 预编译包，无需克隆仓库、编译、Python 或额外的媒体服务密钥。

| 复核点 | [版本 A](examples/take-a.mp4) | [版本 B](examples/take-b.mp4) |
| --- | --- | --- |
| 价格 | 九十九元，与原稿不符 | 九块九，与 9.9 元一致 |
| 画面 | 约 4.33 秒起定格，7.25 秒起黑屏 | 未检出上述异常 |
| 声音 | 约 6.37 秒起静音 | 同样有片尾静音，可人工忽略 |

「体验样片」用 [原稿](examples/script.txt) 与配套 SRT 核对，时间定位到字幕段。它会真的解码两条视频。要复现上图的**实际发音**检查，请安装语音模型，再只选两个 MP4 和原稿，勾选「识别实际音轨」。本机识别到 A 版价格的起点约在 2.25 秒。

![无需语音模型的字幕复核界面](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/workbench.png)

## 三种审片方式

| 准备材料 | 能检查什么 |
| --- | --- |
| 视频 | 黑屏、疑似定格、长静音、缺失音轨 |
| 视频 + 原稿 + 同名 SRT | 对照字幕发现漏字、多字、金额、人名和否定词差异。无法据此判断实际发音 |
| 视频 + 原稿 + 本地语音模型 | 对照实际普通话音轨，支持字级或语段定位。加入 SRT 后可以分别比较两种证据 |

点击「导入视频」，可一起拖入 `.mp4`、同名 `.srt` 和一份 UTF-8 `.txt`。原稿只放台词，可粘贴到输入框。人名、品牌名可单独列在「重点核对」中。

- 点击问题卡片或时间轴标记定位，点「复听」或「复看」从前约 1.25 秒开始播放。
- 确认或忽略后，再点一次即可撤销。当前客户端会在本地存储中按报告特征保存选择。
- 「导出清单」提供 Markdown 补拍清单和完整 JSON。补拍清单省略已忽略项，待复核项仍需人工判断。
- 多版本只有在检查类型相同且最低加权疑点数唯一时才标记「建议优先看」。重点项权重为 10，其余为 1。它不衡量演技、画质或传播效果。

## 本地语音识别

> 请调用 takecheckSetup 准备普通话审片模型，等任务结束后用 takecheckStatus 检查状态。

首次约下载 227 MiB，在 CPU 上运行。模型就绪后重新打开「导入视频」即可。准备过程中会核对文件长度和 SHA-256。网络受限时可设置 `HTTPS_PROXY`，Windows 支持读取已启用的简单系统代理。也可将以下三个匹配版本的文件放入 `TAKECHECK_MODELS` 指定的绝对目录，或用 `TAKECHECK_MODEL_BASE` 指向按这些文件名提供下载的 HTTPS 目录。

- `senseVoice.onnx` 和 `tokens.txt`，来自 [SenseVoice INT8](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/tree/355f4d4884d8afd08aef04b9007a8556d7b463b2)，模型原文件名为 `model.int8.onnx`。
- `voiceDetect.onnx`，来自 [Silero VAD](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx)。
- 具体文件大小、下载地址与校验值见 [模型清单](src/models.ts)。中断后重试会保留已完成文件，未完成的单文件重新下载。

## 从对话发起

> 核对我指定的文件夹中所有视频的原声，原稿用文件夹里的 script.txt，重点检查「林一」和「星野」。按版本列出时间点、原句与识别文本，等后台任务结束后把报告路径给我。

| 工具 | 用途 |
| --- | --- |
| `takecheckStatus` | 检查版本、工具、模型文件和界面服务，不触发下载 |
| `takecheckDemo` | 运行内置的两条样片及字幕 |
| `takecheckSetup` | 后台下载并校验本地语音模型 |
| `takecheckReview` | 读取明确指定的本机视频，后台处理后生成 JSON |

`takecheckReview` 支持 `files` 绝对路径数组或 `directory` 非递归目录，二选一。可传 `script` 或 `scriptFile`、`names`、`speech`、`autoSrt` 或按顺序指定 `subtitles`。提供原稿且没有字幕时默认走语音识别。语音和字幕都存在且未提供原稿时，以字幕为参照核对语音。

### 范围与隐私

- 面向同一台电脑的 Harness Desktop / Web。实测 Windows x64 Desktop 0.3.0-rc.3。运行时为 Node 24，保留 npm 可选依赖。Windows x64、Linux x64、macOS arm64 声明了 FFmpeg 和 FFprobe 平台包。其他环境可设置 `TAKECHECK_FFMPEG`、`TAKECHECK_FFPROBE`。
- 每批 1–12 条，每条最多 10 分钟，原稿与识别文本各最多 3000 个有效字符。界面导入每条不超过 512 MiB。推荐 H.264 + AAC MP4，其他编码能否预览取决于客户端。
- 画面以每秒 12 帧采样，提示约 0.35 秒以上黑屏、1.25 秒以上定格和 1.5 秒以上低于 −45 dB 的静音。转场、静帧海报、停顿、背景音乐、口音和同音字都可能影响结果。暂不做画面内字幕 OCR、口型或人脸一致性判断。
- 工作台把所选文件交给**当前 Harness 主机**，处理完删除临时视频副本。预览使用浏览器本地文件。对话工具直接读取本机文件，在 `TAKECHECK_HOME/reports` 保存包含原稿和转写的 JSON，默认根目录为 `$DSH_HOME/takecheck` 或 `~/.dsh/takecheck`。原片保持不变。
- 工作台「最近审片」只指当前宿主进程最近一次对话审片。重启或替换批次前请导出。已认证的同一宿主客户端可读取最近批次报告和视频，请仅在可信的个人配置使用。工具返回的摘要会进入 Harness 对话，可能随对话发送给你选用的模型。审片引擎本身不调用云端媒体服务。

[Apache-2.0](license.txt) · [第三方组件与样片](NOTICE.md)
