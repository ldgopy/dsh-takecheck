# TakeCheck 实施与验收

## 0.2.0 目标

让短剧作者、口播剪辑师和电商团队对比同一份台词的多个版本。用户能从具体差异回到原始证据，决定确认、忽略或补拍。优先降低误报影响，保留原始素材。

| 阶段 | 设计与交付 | 验收 |
| --- | --- | --- |
| 1. 独立插件 | TypeScript 编译成 ESM，npm 包提供 Cordis patch、本地化、客户端和样片 | 空配置通过插件管理器启用，重启后六个工具均可见 |
| 2. 证据提取 | FFprobe 读取媒体信息，FFmpeg 分析音画。可选的子进程执行 Silero VAD 和 SenseVoice | 仅凭音轨定位两种价格。没有模型时 SRT 检查可用 |
| 3. 原稿比对 | 规范化金额、数字、标点，使用动态规划跨段对齐，保留精确词时或字幕段范围 | 不误报九块九，标出九十九元、否定词缺失和指定人名 |
| 4. 复核工作台 | 客户端扩展槽打开工作台。宿主认证路由提供时间范围播放，文件导入逐条流式写入私有临时目录 | 双版本切换、定位、复核撤销、刷新保留、导出、异常清理 |
| 5. 发布 | npm 文件白名单、锁文件、验证截图、双语说明与跨平台 CI | 检查包内容，从 registry 安装并重复 Desktop 验收 |

## 代码边界

- `src/index.ts` 负责 Harness 服务、工具参数、文件授权、后台作业与报告落盘。
- `src/review.ts` 串联同一套审片流程，明确证据来源和版本排序条件。
- `src/dialogue.ts` 处理 SRT、中文数字、专名、同音提示和文本对齐。稿件和实读字符数有上限，编辑路径用字节数组保存。
- `src/media.ts` 负责媒体子进程、格式、超时、解码上限和时间段整理。
- `src/models.ts` 和 `src/speech.ts` 负责下载校验及隔离识别。只在明确执行准备工具时联网下载模型。
- `src/vision.ts` 校验选区和参考时间。`vision-worker.ts` 逐帧提取字幕、人物和商品特征，`vision-kernel.ts` 调用 CPU WASM 推理。分离后的子进程随视频处理结束而退出。
- `src/drama.ts` 只读取剪辑时间、镜号和台词，按短剧导出约定换算 24 fps 时间。`src/retakes.ts` 提供逐条本地草稿和按需调用的 Harness 默认模型。
- `src/web.ts` 和 `ui/` 提供认证路由、播放器、问题卡片、导入和导出。预览链接不接受任意磁盘路径。

## 开发验证

Node 24 下使用 `npm ci` 准备开发依赖。面向最终用户只分发 npm 插件包。

| 命令 | 目的 |
| --- | --- |
| `npm test` | 编译、文本比对、真实样片检测、视频范围请求与失败清理 |
| `npm run test:ui` | 使用本机 Chrome 或环境变量 CHROME 指定的浏览器测试导入、跳转、导出与窄屏 |
| `npm run test:speech` | 在已准备的模型目录上验证真实音轨。可用 TAKECHECK_MODELS 指定路径 |
| `npm run test:vision` | 需要三组视觉模型及中文字体。生成咖啡与茶盒测试片，核对烧录字幕金额、包装切换、无人脸提示和镜号。设置 TC_VISION_UI=1 和 CHROME 可联测工作台 |
| `npm run test:desktop -- "Desktop 可执行文件路径"` | 在临时 DSH_HOME 用实际 Electron、pnpm 和官方 profile 启动宿主，安装 npm 打包产物后重启。可另传 --published 验证 registry |
| `npm pack --dry-run` | 检查发布清单 |

Desktop 测试在安装阶段禁用自定义模型目录，重启阶段如设置了 TAKECHECK_MODELS 会验证识别。设置 CHROME 可启用实际宿主页上的插件入口和播放测试。真实宿主与 Chrome 共用临时测试配置，测试退出时清理。设置 EPISODE 为有授权的短剧导出目录，可复核真实成片。设置 TC_SHORT_DRAMA=1 会在临时配置安装 dsh-short-drama@0.4.0，从隔离的测试计划调用真实 dramaStatus。TC_TEST_LLM=1 在同一测试配置接入本机 SSE 模拟服务，确认默认模型路由、请求内容和响应拼接，不需要付费模型密钥。

## 社区插件市场

遵循[社区指南](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)。插件仓库保存 screenshots.json 和截图，npm 通过 repository 字段关联。目录投稿时只向社区仓库添加 [ldgopy__dsh-takecheck.yml](../data/plugins/ldgopy__dsh-takecheck.yml)，仓库需创建满一天。提交前在社区仓库副本运行 `npm ci --ignore-scripts`、`node scripts/generate-readme.mjs` 和 `node scripts/generate-readme.mjs --check`。本仓库中的文件用于准备投稿，不代表已经收录。

## 后续评估

先收集有授权的短剧、课程和广告片段，按金额、否定、专名、安静停顿和有意定格分组。统计每分钟误报、遗漏率和复听定位偏差，再评估 OCR 覆盖、跨镜误报、口型核对和自动剪修。随包两条样片只能证明特定路径可用，不能用来估算普遍准确率。
