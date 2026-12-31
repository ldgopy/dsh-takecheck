<div align="center">

# dsh-takecheck · AI 审片师

**简体中文** · [English](README.en.md)

**在 DeepSeek Harness 里对照原稿审片，点时间码复听口播、核对字幕，找到需要补拍的镜头。**

[![两版咖啡广告的复核工作台，A 版的字幕是九十九元，原稿是 9.9 元](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/workbench.png)](https://cdn.jsdelivr.net/gh/ldgopy/dsh-takecheck@4e30e23487b1836f475fa4331f4c2c6e98c9fc16/examples/take-a.mp4)

**同一杯咖啡，两个价格**　[播放 A 版](https://cdn.jsdelivr.net/gh/ldgopy/dsh-takecheck@4e30e23487b1836f475fa4331f4c2c6e98c9fc16/examples/take-a.mp4) · [播放 B 版](https://cdn.jsdelivr.net/gh/ldgopy/dsh-takecheck@4e30e23487b1836f475fa4331f4c2c6e98c9fc16/examples/take-b.mp4) · [原稿和字幕](examples/) · [快速安装](#快速安装) · [对比两条样片](#对比两条样片)

</div>

原稿写着「今天这杯咖啡只要 **9.9 元**」。A 版配套字幕写成「九十九元」，B 版写的是「九块九」。需要改字幕，还是重录一句？在工作台点 **复听**，从原声里找答案。

## 快速安装

打开 DeepSeek Harness Desktop 的 **插件** 页面，输入包名，安装并启用。

```text
dsh-takecheck@latest
```

也可以把下面的话发给能使用插件管理器的 Harness 助手。

> 请用 plugin_manager 在当前配置里安装或更新并启用 dsh-takecheck@latest。调用 takecheckStatus，告诉我版本号、媒体工具和工作台是否就绪。再用 takecheckDemo 对比两条样片，先不下载模型。

如提示重启，请完全退出后重新打开。`takecheckStatus({})` 返回 `mediaReady: true` 表示 FFmpeg 和 FFprobe 可用，`workbench: true` 表示工作台已接入。刚安装时模型可以全部未就绪。

> [!NOTE]
> npm 安装的是已发布版本。本文的性能数据来自 GitHub 上的 **0.2.2 源码**。需要立即使用这批优化，可按[从源码打包](#从源码打包)安装。镜像更新延迟时，也可在插件管理器中使用 [0.2.1 预编译包](https://github.com/ldgopy/dsh-takecheck/releases/download/v0.2.1/dsh-takecheck-0.2.1.tgz)。

[导入自己的视频](#导入自己的视频) · [准备模型](#准备模型) · [短剧联动](#从成片回到原镜头) · [处理速度](#处理速度) · [常见问题](#常见问题) · [工具参数](#工具参数)

## 对比两条样片

**第一步，打开「更多 → AI 审片师」，点「体验样片」。** 插件会解码两条 8 秒的 MP4，核对同名 SRT，并检查黑屏、定格和长静音。这一步无需下载模型。

| 看哪里 | A 版 | B 版 |
| --- | --- | --- |
| 第一条字幕，0.30 秒开始 | 九十九元，与原稿金额不符 | 九块九，与 9.9 元等价 |
| 画面 | 约 4.33 秒出现定格，7.25 秒开始黑屏 | 未标出定格或黑屏 |
| 复核清单 | 4 项，包括片尾停顿 | 1 项，片尾停顿，建议优先看 |

**第二步，点 A 版的金额卡片复听。** 0.30 秒是整条字幕的起点。要定位到读错价格的那个词，可以继续请助手准备语音模型。

> 用 takecheckSetup 准备 speech 模型。完成后用 takecheckStatus 检查语音运行库和模型是否就绪。

重新打开「导入视频」，选择[两条 MP4 和原稿 TXT](examples/)，勾选「普通话识别」，点「开始审片」。A 版的语音金额疑点在 **2.25 秒左右**。原声也说了「九十九元」，只改 SRT 仍会留下口误。

![Desktop 中复听 A 版的实际音轨，金额疑点位于约 2.25 秒](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/desktop.png)

**第三步，决定怎样处理。** 点「确认」或「忽略」，再点一次可撤销。Markdown 清单略去已忽略项，JSON 保留完整复核记录。检查项相同且只有一版加权疑点最少时，才显示「建议优先看」。重点项计 10，其余计 1。

## 导入自己的视频

点 **导入视频**，可以同时选择多条视频、同名 UTF-8 SRT 和一份纯台词 TXT。也可以直接粘贴原稿，在「重点核对」里填写人名或品牌。只查音画时，直接选视频即可。

| 想确认什么 | 怎样设置 | 如何复核 |
| --- | --- | --- |
| 字幕文件是否写错 | 视频、同名 SRT 和原稿一起导入 | 核对金额、否定词、专名和漏字。字幕差异不能证明口误 |
| 实际说了什么 | 勾选「普通话识别」 | 对照原稿或字幕，点时间码复听 |
| 画面上的字是否正确 | 勾选「画面字幕 OCR」，上边界默认 68%，可调到 50%–90% | 依次优先对照原稿、外挂字幕、已识别语音。无参照时查看文字记录 |
| 同一角色是否跳变 | 勾选「单人镜头比对」，填清晰正脸的参考秒数 | 多人、角度差异大或看不清的帧会跳过 |
| 商品是否换了包装 | 勾选「商品外观比对」，按左、上、宽、高填百分比，默认 `15,15,70,70` | 选框尽量只含商品，复看构图、光照和遮挡的影响 |

每条视频单独选参考帧，留空会使用首个可用画面。人物与商品同时启用时共用指定秒数。每条最多抽 180 帧，通常间隔至少 0.6 秒。短暂字幕可能漏检，标牌也可能混入。相似度用于筛选复看片段，不能鉴定身份或商品真伪。

![在带烧录字幕的测试片中核对金额，并定位第二镜的商品变化](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/vision.png)

## 准备模型

基础音画检测、SRT 比对、短剧镜号定位和本地补拍草稿可直接使用。识别模型在当前 Harness 主机的 CPU 上运行，只在调用 `takecheckSetup` 时下载。按需选择一组即可。

> 请调用 takecheckSetup，group 设为 ocr。等后台任务完成后，用 takecheckStatus 检查 groups.ocr.present。

| `group` | 首次下载约 | 用途 |
| --- | ---: | --- |
| `speech`（默认） | 227 MiB | SenseVoice 和 Silero VAD，普通话音轨 |
| `ocr` | 6.0 MiB | PP-OCRv6 Tiny，画面字幕 |
| `person` | 37.1 MiB | YuNet 和 SFace，单人镜头 |
| `product` | 23.3 MiB | DINOv2 Small，商品区域 |
| `vision` | 66.5 MiB | 上述三组视觉模型 |
| `all` | 294 MiB | 语音和全部视觉模型 |

下载后重新打开导入窗口。已有匹配的模型时，可将 `TAKECHECK_MODELS` 设为模型目录的绝对路径。插件按[模型清单](src/models.ts)校验大小和 SHA-256。下载受限时可设置 `HTTPS_PROXY` 或用 `TAKECHECK_MODEL_BASE` 指向 HTTPS 镜像目录。Windows 也支持简单系统代理。

## 从成片回到原镜头

- **已有导出文件**　一起导入同一集的 `final.mp4`、`plan.json`、`export.json`，可另加 `captions.ass`。也可以把导出目录的绝对路径交给 `takecheckDrama`，无需安装其他插件。
- **已有计划号**　在同一配置启用 [dsh-short-drama](https://github.com/ldgopy/dsh-short-drama)。传入 `planId` 和 `episode` 后，审片师通过 `dramaStatus` 读取已导出的集，按 24 fps 时间线换算镜号和原片秒数。

> 用 takecheckDrama 检查刚才计划的第 1 集，开启 ocr 和 person。按成片时间列出镜号、原片秒数和疑点。等我确认后，只给选中的镜头写本地补拍提示词。

点 **补拍提示词**，优先处理已确认项。尚未确认时使用待复核项，每次最多 12 项。可以编辑、复制或导出草稿。插件不会改写原片、修改计划或发起视频生成。

![对确认过的价格和包装问题按镜头生成补拍草稿](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/retakes.png)

> [!IMPORTANT]
> 点「用 AI 生成」会把所选疑点、时间、镜号和相关台词文字交给 Harness 默认语言模型，可能计费。不会发送音视频、参考帧或人脸向量。明确设置 `aiRetakes: true` 会在审片后按视频调用模型，每条取前 12 个疑点。生成失败时保留本地草稿。

## 处理速度

同一台 Windows x64 电脑交替运行三轮，以下为中位耗时。全项审片包括语音、OCR、单人、商品和音画扫描，未命中审片缓存。

| 工作负载 | 0.2.1 | 0.2.2 源码 |
| --- | ---: | ---: |
| 15.17 秒短剧，全项审片 | 10.11 秒 | **5.01 秒** |
| 6 条短片，普通话识别和音画扫描 | 9.30 秒 | **5.28 秒** |
| 两条样片，SRT 和音画扫描 | 0.41 秒 | 0.36 秒 |

短剧两版均抽取 26 帧，5 个疑点及时间码一致。原生 CPU 推理与 WASM 的商品相似度有差异，接近阈值时可能影响判定。实际速度取决于素材、电脑和检查项。[测试环境、逐轮数据和复测方法](docs/implementation.md#性能验证)

- **只改原稿或字幕**　5 分钟内复核同一视频可复用已有检测结果，重新比对文字。工作台仍需重新上传文件。修改选区或参考秒数会重做视觉检测。
- **内存紧张**　设置 `TAKECHECK_CONCURRENCY=1` 后重启宿主，逐条、逐阶段处理。
- **复现旧版分数**　设置 `TAKECHECK_VISION_BACKEND=wasm` 后重启。报告中的 `vision.backend` 记录实际使用的引擎。

## 常见问题

**能处理多大的视频？** 每批 1–12 条，每条最多 10 分钟、1700 万像素，工作台单文件最多 512 MiB。原稿与识别文本各最多 3000 个有效字符。推荐 H.264 + AAC MP4，预览能力取决于客户端。

**找不到入口或无法播放？** 确认当前配置已启用插件，重新加载客户端或重启 Desktop。支持 Harness `>=0.3.0-rc.3 <0.4.0` 和 Node.js 24+。保留 npm 可选依赖。Windows x64、Linux x64 和 macOS arm64 提供 FFmpeg 平台包，也可指定 `TAKECHECK_FFMPEG` 和 `TAKECHECK_FFPROBE`。

**素材和报告放在哪里？** 工作台把视频上传到**当前 Harness 主机**，处理后删除临时副本，预览和复核选择留在客户端。对话工具读取原片，将含原稿、转写和时间码的 JSON 写入 `TAKECHECK_HOME/reports`。根目录默认是 `$DSH_HOME/takecheck` 或 `~/.dsh/takecheck`，模型默认位于其 `models` 子目录。

工作台和对话工具各在主机内存中最多暂存 12 条视频的检测结果，5 分钟无复用后过期。可设 `TAKECHECK_CACHE=0` 并重启以关闭这项复用。人脸和商品向量只在视觉子进程内使用。同一宿主已认证的客户端能查看最近一次对话审片的报告和视频。工具摘要会进入对话，可能发给所选模型。请使用可信配置和有权处理的素材。

## 工具参数

| 对话工具 | 输入与结果 |
| --- | --- |
| `takecheckStatus` | 空参数，检查版本、媒体工具、语音运行库、模型组和工作台，不下载 |
| `takecheckDemo` | 空参数，对比两条样片和配套 SRT |
| `takecheckSetup` | 按 `group` 在后台下载并校验模型 |
| `takecheckReview` | 传绝对路径数组 `files` 或非递归 `directory`。可加 `script` 或 `scriptFile`、`names`、`speech`、`autoSrt` 或按顺序列出的 `subtitles`。有稿无字幕且未开 OCR 时，默认识别音轨 |
| `takecheckDrama` | 传 `directory` 或 `planId` 和 `episode`，另可开启 `speech`。有台词但无字幕且未开 OCR 时默认识别音轨 |
| `takecheckRetakes` | 使用当前对话最近一次工具审片的 `take` 和 `indices`，都从 1 开始。默认本地草稿，`ai: true` 使用模型 |

两种审片工具都接受 `ocr`、`ocrTop`、`person`、`product`、`referenceAt`、`productRegion` 和 `aiRetakes`。时间单位为秒。**对话工具用 0–1 的比例，工作台用百分比。** 例如下列视觉选项对应字幕上边界 68%、商品区域 `15,15,70,70`。

```json
{"ocr":true,"ocrTop":0.68,"product":true,"referenceAt":1.5,"productRegion":[0.15,0.15,0.7,0.7]}
```

后台任务结束后，打开「最近审片」或查看返回的 JSON 报告。

## 从源码打包

在项目根目录使用 Node.js 24+。以下命令生成 `dsh-takecheck-0.2.2.tgz`，可将包的本机绝对路径交给 Harness 插件管理器安装。构建会打包原生 CPU 和 WASM 运行库，不含模型权重。

```sh
npm ci --ignore-scripts
npm test
npm pack
```

[npm](https://www.npmjs.com/package/dsh-takecheck) · [开发和测试](docs/implementation.md) · [反馈问题](https://github.com/ldgopy/dsh-takecheck/issues) · [Apache-2.0](license.txt) · [第三方组件与样片](NOTICE.md) · [社区目录条目](data/plugins/ldgopy__dsh-takecheck.yml)
