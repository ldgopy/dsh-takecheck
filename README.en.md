<div align="center">

# dsh-takecheck · TakeCheck

[简体中文](README.md) · **English**

**Review Mandarin takes in DeepSeek Harness. Jump from a script discrepancy to the spoken line, the caption or the shot that needs a retake.**

[![TakeCheck comparing two coffee ads with a price discrepancy in the first subtitle](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/workbench.png)](https://cdn.jsdelivr.net/gh/ldgopy/dsh-takecheck@4e30e23487b1836f475fa4331f4c2c6e98c9fc16/examples/take-a.mp4)

**One coffee, two prices**　[Play take A](https://cdn.jsdelivr.net/gh/ldgopy/dsh-takecheck@4e30e23487b1836f475fa4331f4c2c6e98c9fc16/examples/take-a.mp4) · [Play take B](https://cdn.jsdelivr.net/gh/ldgopy/dsh-takecheck@4e30e23487b1836f475fa4331f4c2c6e98c9fc16/examples/take-b.mp4) · [Script and subtitles](examples/) · [Install](#quick-install) · [Compare the samples](#compare-the-samples)

</div>

The script offers a coffee for **¥9.90**. Take A’s subtitle says “ninety-nine yuan”. Take B says “nine yuan nine”. Should you fix the subtitle or record the line again? Select **复听** to hear the original audio. The workbench and retake drafts are in Chinese.

## Quick install

In **Plugins** in DeepSeek Harness Desktop, install and enable the package.

```text
dsh-takecheck@latest
```

Alternatively, send this to a Harness assistant with access to the plugin manager.

> Use plugin_manager to install or update and enable dsh-takecheck@latest in this profile. Call takecheckStatus to check the version, media tools and workbench. Then compare both samples with takecheckDemo. Skip model downloads for now.

If prompted, quit Desktop completely and reopen it. In `takecheckStatus({})`, `mediaReady: true` indicates that FFmpeg and FFprobe are available. `workbench: true` means the web route is connected. The model groups can all be absent at this stage.

> [!NOTE]
> npm installs the published version. The benchmarks below use the **0.2.2 source tree** on GitHub. To try those changes now, [build a local package](#build-a-local-package). If your npm mirror lags, the plugin manager also accepts the [prebuilt 0.2.1 package](https://github.com/ldgopy/dsh-takecheck/releases/download/v0.2.1/dsh-takecheck-0.2.1.tgz).

[Import videos](#review-your-own-videos) · [Models](#prepare-local-models) · [Short Drama](#find-the-original-shot) · [Performance](#performance) · [FAQ](#faq) · [Tool reference](#tool-reference)

## Compare the samples

**1. Open More → AI 审片师 and select 体验样片.** TakeCheck decodes two eight-second MP4s, compares the matching SRT files with the script and checks for freezes, black video and long silences. This step requires no model download.

| Evidence | Take A | Take B |
| --- | --- | --- |
| First subtitle at 0.30 s | ¥99, a price discrepancy | ¥9.90, matches the script |
| Picture | Freezes around 4.33 s and cuts to black at 7.25 s | No freeze or black interval flagged |
| Review list | Four findings, including a pause at the end | One pause at the end, suggested first for review |

**2. Replay the price in take A.** The subtitle begins at 0.30 seconds. To locate the actual spoken price, ask Harness to prepare the speech model.

> Run takecheckSetup with group set to speech. Wait for completion, then check the speech engine and model files with takecheckStatus.

Reopen **导入视频** (Import). Select the [two MP4s and script TXT](examples/), enable **普通话识别** (Mandarin recognition) and choose **开始审片**. Take A’s spoken price is flagged at **about 2.25 seconds**. You can hear “ninety-nine yuan” in the audio, so fixing the SRT alone would leave an incorrect voice-over.

![Replaying the spoken price in Desktop near the 2.25-second mark](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/desktop.png)

**3. Decide what to fix.** Confirm or ignore a finding and click again to undo. Markdown omits ignored findings. JSON retains the full review record. TakeCheck suggests a take only when all checks match and one take has the lowest weighted total. High-priority findings count as ten and all others count as one.

## Review your own videos

Choose **导入视频**. Select videos, optional UTF-8 SRT files with matching base names and one optional plain dialogue TXT file. You can also paste dialogue and specify important names and brands. A video alone is enough for basic audio and picture checks.

| Question | Input or switch | How to review |
| --- | --- | --- |
| Is the subtitle file correct? | Video, matching SRT and script | Check numbers, negatives, names and omissions. Replay the audio before concluding that a line was misspoken |
| What did the speaker say? | 普通话识别 | Compare the audio with the script or supplied subtitles |
| Is the caption in the image correct? | 画面字幕 OCR, top boundary 68% by default, adjustable from 50% to 90% | Uses the script, then external subtitles, then recognized speech in order of availability. With no reference, read the OCR log |
| Does a character change? | 单人镜头比对, with a clear reference time in seconds | Multiple faces, unclear faces and substantially different angles are skipped |
| Does the packaging change? | 商品外观比对, with left, top, width and height in percent, default `15,15,70,70` | Keep the product inside the region and check for changes in lighting, framing and occlusion |

Each video has its own reference. Leave the time blank to use the first eligible frame. The two continuity checks share an explicit reference time. Sampling is capped at 180 frames per video, normally at least 0.6 seconds apart. Brief captions can be missed and signs can be mistaken for dialogue. Similarity scores help select shots for review and cannot establish identity or authenticity.

![Burned-in price discrepancy and a change in the product region in the second shot](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/vision.png)

## Prepare local models

Basic audio and video checks, SRT comparison, shot mapping and local retake drafts work immediately. Recognition runs on the Harness host CPU. Only `takecheckSetup` downloads model files.

> Run takecheckSetup with group set to ocr. After the job finishes, call takecheckStatus and check groups.ocr.present.

| Group | Approximate download | Purpose |
| --- | ---: | --- |
| `speech` (default) | 227 MiB | Mandarin speech with SenseVoice and Silero VAD |
| `ocr` | 6.0 MiB | Burned-in captions with PP-OCRv6 Tiny |
| `person` | 37.1 MiB | Single-person shots with YuNet and SFace |
| `product` | 23.3 MiB | Fixed product region with DINOv2 Small |
| `vision` | 66.5 MiB | All three visual checks |
| `all` | 294 MiB | Speech and all visual checks |

Reopen the import dialog after setup. To reuse compatible files, set `TAKECHECK_MODELS` to their absolute directory. TakeCheck verifies sizes and SHA-256 hashes against the [model list](src/models.ts). For restricted networks, configure `HTTPS_PROXY` or set `TAKECHECK_MODEL_BASE` to an HTTPS mirror directory. Simple Windows system proxies are supported.

## Find the original shot

- **With exported files** select `final.mp4`, `plan.json`, `export.json` and optionally `captions.ass` from one episode. You can also give `takecheckDrama` the absolute export directory. No additional plugin is required.
- **With a plan ID** enable [dsh-short-drama](https://github.com/ldgopy/dsh-short-drama) in the same profile. With `planId` and `episode`, TakeCheck reads the export through `dramaStatus` and maps the 24 fps edit timeline to shot IDs and source times.

> Use takecheckDrama to review episode 1 of the plan we just discussed. Enable ocr and person. List the findings in playback order with shot IDs and source times. Wait for my confirmation before drafting local retake prompts for the selected shots.

Select **补拍提示词** (Retake prompts). The workbench uses confirmed findings first, or pending findings if none have been confirmed, up to 12 at a time. Edit, copy or export drafts. TakeCheck leaves the source video and plan untouched and never starts video generation.

![Local retake prompts for a confirmed price and packaging discrepancy](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/retakes.png)

> [!IMPORTANT]
> **用 AI 生成** sends selected findings, timestamps, shot IDs and relevant dialogue text to the default Harness language model. Charges may apply. Audio, video, reference images and face embeddings stay on the host. Explicitly enabling `aiRetakes: true` requests prompts for the first 12 findings in each affected video after review. Local drafts remain available if generation fails.

## Performance

Median times over three alternating runs on one Windows x64 PC. Each review started without cached evidence. Full review includes audio and picture checks, speech, OCR, face and product comparisons.

| Workload | 0.2.1 | 0.2.2 source |
| --- | ---: | ---: |
| 15.17-second episode, full review | 10.11 s | **5.01 s** |
| Six short takes, Mandarin and media checks | 9.30 s | **5.28 s** |
| Two samples, SRT and media checks | 0.41 s | 0.36 s |

Both versions sampled 26 frames and identified the same five findings at matching times. Native CPU and WASM inference produced different product similarity scores. Results near a threshold may change. Hardware, footage and enabled checks affect timing. [Method and individual runs (Chinese)](docs/implementation.md#性能验证)

- **Revising a script or subtitle file** can reuse the existing media analysis within five minutes. Workbench uploads still transfer the video. Changing the region or reference time triggers new visual inference.
- **Low memory** – set `TAKECHECK_CONCURRENCY=1` and restart the host to run one clip and one stage at a time.
- **Reproducing older scores** – set `TAKECHECK_VISION_BACKEND=wasm` and restart. The report records the active engine in `vision.backend`.

## FAQ

**How large can videos be?** Each batch supports 1–12 videos of up to 10 minutes and 17 megapixels each. Workbench uploads are limited to 512 MiB per video. Text alignment accepts up to 3,000 effective characters per side. H.264 and AAC in MP4 are recommended for client playback.

**Missing entry or playback issues?** Check that the plugin is enabled in the current profile, reload the client or restart Desktop. Supported versions are Harness `>=0.3.0-rc.3 <0.4.0` and Node.js 24+. Keep npm optional dependencies. Windows x64, Linux x64 and macOS arm64 have platform FFmpeg packages. Override the executables with `TAKECHECK_FFMPEG` and `TAKECHECK_FFPROBE`.

**Where do the files go?** The workbench uploads to the **current Harness host** and deletes temporary video copies after processing. Previews and decisions stay on the client. Chat tools read the original files and save JSON reports with the script, transcript and timestamps in `TAKECHECK_HOME/reports`. The root defaults to `$DSH_HOME/takecheck` or `~/.dsh/takecheck`, with a `models` subdirectory for model files.

The workbench and chat tools each keep up to 12 videos’ analysis results in host memory. Entries expire after five minutes of inactivity. Set `TAKECHECK_CACHE=0` and restart to disable this reuse. Face and product embeddings stay in the vision subprocess. Authenticated clients on the same host can access the most recent chat review and videos. Tool summaries enter the conversation and may be sent to your selected model. Use a trusted profile and authorized footage.

## Tool reference

| Tool | Input and result |
| --- | --- |
| `takecheckStatus` | Empty object. Reports version, media tools, speech engine, model groups and workbench status without downloading |
| `takecheckDemo` | Empty object. Compares the bundled clips with their SRT files |
| `takecheckSetup` | Downloads and verifies the requested `group` in the background |
| `takecheckReview` | Absolute `files` array or nonrecursive `directory`. Optional `script` or `scriptFile`, `names`, `speech` and `autoSrt` or ordered `subtitles`. Speech defaults on when a script is present without subtitles or OCR |
| `takecheckDrama` | `directory` or `planId` with `episode`, plus optional `speech`. Speech is on by default when the plan has dialogue but no captions and OCR is off |
| `takecheckRetakes` | One-based `take` and `indices` from the last tool review in this conversation. Local drafts by default. `ai: true` invokes the model |

Both review tools accept `ocr`, `ocrTop`, `person`, `product`, `referenceAt`, `productRegion` and `aiRetakes`. Times are in seconds. Tools use fractions from 0 to 1 and the workbench uses percentages. These settings correspond to a 68% caption boundary and a `15,15,70,70` product region.

```json
{"ocr":true,"ocrTop":0.68,"product":true,"referenceAt":1.5,"productRegion":[0.15,0.15,0.7,0.7]}
```

When a background review finishes, open **最近审片** (Latest review) or read the returned JSON report.

## Build a local package

From the project root with Node.js 24+, run the following commands. Give the Harness plugin manager the absolute path to `dsh-takecheck-0.2.2.tgz`. The build includes native CPU and WASM runtimes. Model weights are downloaded separately.

```sh
npm ci --ignore-scripts
npm test
npm pack
```

[npm](https://www.npmjs.com/package/dsh-takecheck) · [Development and tests (Chinese)](docs/implementation.md) · [Issues](https://github.com/ldgopy/dsh-takecheck/issues) · [Apache-2.0](license.txt) · [Third-party components and samples](NOTICE.md) · [Community directory entry](data/plugins/ldgopy__dsh-takecheck.yml)
