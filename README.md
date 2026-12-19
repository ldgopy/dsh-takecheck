# TakeCheck · AI 审片师

[English](README.en.md) · [npm](https://www.npmjs.com/package/dsh-takecheck) · [样片](examples/) · [实现与测试](docs/implementation.md) · [反馈问题](https://github.com/ldgopy/dsh-takecheck/issues)

**原稿写 9.9 元，成片字幕却写成九十九元。点一下时间码，确认该改字幕、补录声音，还是重拍商品镜头。**

TakeCheck 是 DeepSeek Harness 的视频复核插件。它把口播、外挂字幕和画面文字分开核对，支持对比多个版本，还能把短剧成片中的问题定位到原镜头。选中要修的片段，即可生成补拍提示词。

![测试片中，画面内字幕金额与原稿不符，第二镜商品区域也发生变化](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/vision.png)

## 0.2.1 性能

在一台 Windows x64 电脑上，三轮交替实测中，15 秒短剧全项审片的中位耗时从 19.60 秒降至 10.27 秒。抽帧数和疑点一致。不同电脑、素材与检测组合的结果会有差异。可设置 `TAKECHECK_CONCURRENCY=1` 后重启，以节省并发任务占用的内存。[基准数据与复测步骤](docs/implementation.md#性能验证)

## 一分钟试用

在 Harness 的插件管理器安装并启用 **`dsh-takecheck@latest`**。也可以直接把这句话发给 Harness。

> 请用 plugin_manager 在当前配置安装或更新并启用 npm 包 dsh-takecheck@latest。先调用 takecheckStatus 确认版本，再调用 takecheckDemo 比较两条样片，暂时不要下载模型。

如果 npm 或镜像仍返回旧版，可在同一插件管理器中把包名换成下面的 0.2.1 预编译包地址。已在空白 Desktop 配置中验证安装和重启。

```text
https://github.com/ldgopy/dsh-takecheck/releases/download/v0.2.1/dsh-takecheck-0.2.1.tgz
```

打开「更多 → AI 审片师」或插件详情页，点「体验样片」。如果没有看到入口，重新加载客户端或彻底退出后重启。使用 npm 预编译包，无需源码、Python 或额外的媒体服务密钥。请用 `takecheckStatus` 确认已更新到 0.2.1 或更高版本。

[版本 A](examples/take-a.mp4) 的配套字幕为九十九元，约 4.33 秒出现定格，7.25 秒进入黑屏。[版本 B](examples/take-b.mp4) 的九块九与[原稿](examples/script.txt)一致。两条样片都有片尾停顿。体验样片会解码实际视频，使用 SRT 核对台词。想复现下图的实际发音检查，请先准备语音模型，只导入两个 MP4 和原稿，勾选「识别实际音轨」。

![Desktop 中的实际音轨复听，A 版的金额在约 2.25 秒处](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/desktop.png)

## 准备模型

黑屏、定格、长静音、音轨缺失、SRT 比对、短剧时间线及本地补拍草稿均可直接使用。需要额外识别时，通过对话按组准备，完成后重新打开导入窗口。

> 请调用 takecheckSetup，group 用 vision，下载并校验三组视觉模型。任务完成后用 takecheckStatus 检查哪些组已就绪。

| group | 首次下载约 | 适用场景 |
| --- | ---: | --- |
| `ocr` | 6.0 MiB | PP-OCRv6 Tiny 读取烧录在画面里的字幕 |
| `person` | 37.1 MiB | YuNet 和 SFace 比对同一角色的清晰单人镜头 |
| `product` | 23.3 MiB | DINOv2 Small 比对固定区域里的商品外观 |
| `vision` | 66.5 MiB | 上述三组 |
| `speech`（默认） | 227 MiB | SenseVoice 和 Silero VAD 识别实际普通话音轨 |
| `all` | 294 MiB | 全部四组 |

模型在本机 CPU 上运行。只在明确调用准备工具时下载，使用前校验文件大小和 SHA-256。可配置 `HTTPS_PROXY` 或 `TAKECHECK_MODEL_BASE` 指向 HTTPS 镜像目录，Windows 也支持简单系统代理。可把[清单](src/models.ts)中对应版本的文件放入 `TAKECHECK_MODELS` 指定的绝对目录。模型默认保存在 `TAKECHECK_HOME/models`。

## 实际审片

点击「导入视频」，一起选中视频、同名 UTF-8 SRT 和一份纯台词 TXT，或直接粘贴台词。可单独填写重点人名或品牌。原稿和外挂字幕都可省略。

| 复核目标 | 怎样设置 | 如何判断 |
| --- | --- | --- |
| 金额、姓名、漏字、否定词 | 对照台词检查 SRT 或识别实际音轨 | 先确认疑点来自哪一路。只有音轨能帮助判断口误 |
| 画面字幕 | 勾选「画面字幕 OCR」。默认从画面高度 68% 开始，可调到 50%–90% | 可点击识别文字跳转。优先对照原稿，其次字幕文件或已识别的语音。没有参照时查看文字记录 |
| 角色跳变 | 勾选「单人镜头比对」，填清晰正脸的参考秒数 | 跳过多人、侧向差异较大和看不清的画面。适合同一主角的连续镜头，多角色切换需人工判断 |
| 商品换样 | 勾选「商品外观比对」，按左、上、宽、高输入区域百分比，默认 `15,15,70,70` | 选框尽量只含商品。包装、构图、背景、遮挡或光线变化都能影响相似度 |

每条视频独立取参考画面，留空时用首个可用帧。人物和商品同时启用时共用指定秒数。视觉检测每条最多抽 180 帧，通常间隔至少 0.6 秒。短暂文字可能漏检，画面内标牌可能混入字幕。分数仅用于找出需要回看的片段，不能证明身份、商品真伪或连续性完全正确。证据不足会显示原因。

点击问题卡片、镜号、参考帧或时间轴复看。确认或忽略后可再点一次撤销。只有检查项相同、加权疑点最少的版本唯一时才标记「建议优先看」。重点项计 10，其余计 1。导出支持 Markdown 和 JSON，清单略去已忽略项。

## 联动短剧与生成补拍提示词

- **已有成片**　一起导入同一集的 `final.mp4`、`plan.json`、`export.json`，另可加 `captions.ass`。也可把成片目录的绝对路径交给 `takecheckDrama`。无需安装其他插件。
- **已有计划号**　在同一配置启用 [dsh-short-drama](https://github.com/ldgopy/dsh-short-drama)，调用 `takecheckDrama` 并传 `planId` 和 `episode`。通过 `dramaStatus` 读取已导出集，按 24 fps 剪辑时间线映射镜号和原片秒数。不会修改短剧计划或提交生成任务。
- **只处理确认项**　在工作台点「补拍提示词」。优先选已确认项，未确认任何问题时选待复核项，最多 12 项。草稿可以编辑、复制和导出。点「用 AI 生成」会把所选问题、时间、镜号和相关台词文字交给 Harness 默认模型，可能计费。不会发送音视频、参考帧或人脸向量。
- **自动生成**　明确要求 `aiRetakes: true` 后，可在审片结束时按视频调用模型，每条视频取前 12 个疑点。模型失败时保留逐条本地草稿。请在实际补拍前复核原文和金额。

> 用 takecheckDrama 检查我提供的计划第 1 集，开启 ocr 和 person。先给我镜号、时间和证据。确认后只对我选的问题用 AI 写补拍提示词，不调用视频生成。

![对已确认的字幕和商品问题按镜头生成本地补拍草稿](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/retakes.png)

## 对话工具

| 工具 | 输入与结果 |
| --- | --- |
| `takecheckStatus` | 版本、FFmpeg、语音运行库、模型组文件与工作台状态，不触发下载 |
| `takecheckDemo` | 比较内置两条广告和配套字幕 |
| `takecheckSetup` | 按 `group` 后台下载并校验模型 |
| `takecheckReview` | `files` 本机绝对路径数组或 `directory` 非递归目录。可传 `script` 或 `scriptFile`、`names`、`speech`、`autoSrt` 或按顺序传 `subtitles`。有稿无字幕且未启用 OCR 时默认识别音轨 |
| `takecheckDrama` | 传 `directory` 或 `planId` 和 `episode`。可另开 `speech` |
| `takecheckRetakes` | 取当前对话最近一次工具审片的 `take` 和 `indices`，都从 1 开始。默认返回本地草稿，`ai: true` 调用模型 |

两种审片工具都支持 `ocr`、`ocrTop`、`person`、`product`、`referenceAt`、`productRegion` 和 `aiRetakes`。工具中的区域与字幕位置使用 0–1 的比例，时间单位为秒。例如 `{"ocr":true,"ocrTop":0.68,"product":true,"referenceAt":1.5,"productRegion":[0.15,0.15,0.7,0.7]}`。后台任务结束后查看「最近审片」或 JSON 报告。

## 范围与隐私

- 面向本机 Harness Desktop 或 Web，实测 Windows x64 Desktop 0.3.0-rc.3。Node 24，保留 npm 可选依赖。Windows x64、Linux x64、macOS arm64 声明了 FFmpeg 和 FFprobe 平台包。也可设置 `TAKECHECK_FFMPEG`、`TAKECHECK_FFPROBE`。
- 每批 1–12 条，每条最多 10 分钟，界面导入每条最多 512 MiB。原稿与识别文本比对各最多 3000 个有效字符。推荐 H.264 + AAC MP4。其他编码能否预览取决于客户端。
- 工作台把所选文件交给**当前 Harness 主机**，处理完删除临时视频副本。预览使用浏览器本地文件，复核选择保存在客户端。使用有权处理的素材，尤其是人脸画面。
- 对话工具直接读取指定文件，保留原片。在 `TAKECHECK_HOME/reports` 保存包含原稿、识别结果和时间码的 JSON。根目录默认为 `$DSH_HOME/takecheck` 或 `~/.dsh/takecheck`。人脸和商品特征向量仅在视觉子进程中使用。
- 已认证的同一宿主客户端可读取最近一批对话审片报告和视频。请只在可信个人配置上使用，重启或切换批次前导出。工具摘要会进入对话，可能随对话发给你选择的模型。

[Apache-2.0](license.txt) · [第三方组件和样片](NOTICE.md) · [社区目录条目](data/plugins/ldgopy__dsh-takecheck.yml)
