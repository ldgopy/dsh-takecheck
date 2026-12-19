# TakeCheck for DeepSeek Harness

[简体中文](README.md) · [npm](https://www.npmjs.com/package/dsh-takecheck) · [Sample clips](examples/) · [Implementation and tests (Chinese)](docs/implementation.md) · [Report an issue](https://github.com/ldgopy/dsh-takecheck/issues)

**The script says ¥9.90. The burned-in caption says ¥99. Jump to the line and decide whether to fix the text, record the line again or reshoot the product.**

TakeCheck compares versions of a video inside DeepSeek Harness. It checks Mandarin speech, subtitle files and on-screen captions separately, flags changes in faces and product regions, and maps findings back to the original shots of a Short Drama export. The workbench and retake prompts are in Chinese.

![The test clip shows an incorrect price in a burned-in caption and a change in the second shot](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/vision.png)

## Performance in 0.2.1

On one Windows x64 PC, median review time for a 15-second episode with all local checks enabled fell from 19.60 to 10.27 seconds across three alternating runs. The frame count and findings matched. Results depend on hardware, footage and enabled checks. Set `TAKECHECK_CONCURRENCY=1` and restart the host for lower memory usage. [Benchmark details and reproduction steps (Chinese)](docs/implementation.md#性能验证)

## Try it in a minute

Install and enable **`dsh-takecheck@latest`** in the Harness plugin manager. You can paste this request into Harness.

> Use plugin_manager to install or update and enable the npm package dsh-takecheck@latest in this profile. Call takecheckStatus to check the version, then run takecheckDemo to compare both samples. Skip model downloads for now.

If npm or a mirror still resolves to an older version, use this prebuilt 0.2.1 package URL in the same plugin manager. Installation and restart were tested in a fresh Desktop profile.

```text
https://github.com/ldgopy/dsh-takecheck/releases/download/v0.2.1/dsh-takecheck-0.2.1.tgz
```

Open **More → AI 审片师** or the plugin detail page. Choose **体验样片** (Try samples). Reload the client or restart Desktop if the action is missing. The prebuilt npm package needs no source checkout, Python or separate media API key. Use `takecheckStatus` to verify version 0.2.1 or later.

The subtitle in [Take A](examples/take-a.mp4) says 99 yuan. The picture freezes around 4.33 seconds and cuts to black at 7.25 seconds. [Take B](examples/take-b.mp4) says 9.9 yuan, matching the [script](examples/script.txt). Both clips end with a pause. The demo decodes both clips and compares their SRT files. To check actual speech as shown here, prepare the speech model, import the two MP4 files with the script only and enable **识别实际音轨**.

![TakeCheck in Harness Desktop showing a spoken price mismatch at 2.25 seconds](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/desktop.png)

## Choose local models

Black frames, freezes, long silences, missing audio, SRT comparison, shot mapping and local prompt drafts work immediately. Ask Harness to prepare only the groups you need, then reopen the import dialog.

> Run takecheckSetup with group set to vision. Wait for the background job to finish, then call takecheckStatus and tell me which groups are available.

| Group | Approximate download | What it adds |
| --- | ---: | --- |
| `ocr` | 6.0 MiB | PP-OCRv6 Tiny for burned-in captions |
| `person` | 37.1 MiB | YuNet and SFace for clear, single-person shots |
| `product` | 23.3 MiB | DINOv2 Small for a fixed product region |
| `vision` | 66.5 MiB | All three visual checks |
| `speech` (default) | 227 MiB | SenseVoice and Silero VAD for Mandarin audio |
| `all` | 294 MiB | All four groups |

Inference runs on the host CPU. Only the setup tool downloads models. Files are checked against the expected sizes and SHA-256 hashes before use. For restricted networks, use `HTTPS_PROXY` or point `TAKECHECK_MODEL_BASE` to an HTTPS directory containing the exact files in the [model list](src/models.ts). Simple Windows system proxies are also supported. To reuse matching files, set `TAKECHECK_MODELS` to their absolute directory. The default is `TAKECHECK_HOME/models`.

## Review a take

Choose **导入视频** (Import). Select videos, optional UTF-8 SRT files with matching base names and one optional plain dialogue TXT file. You can also paste dialogue and list important names or brands.

| Goal | Settings | Interpreting the evidence |
| --- | --- | --- |
| Find price, name, omission or negation errors | Compare the script with SRT or enable speech recognition | Check the source label and listen before treating a subtitle discrepancy as a spoken mistake |
| Read burned-in captions | Enable **画面字幕 OCR**. The default search starts 68% down the frame, adjustable from 50% to 90% | Click a recognized line to seek. Reference priority is script, subtitles, then transcribed speech. Without a reference, inspect the extracted lines |
| Review a character across shots | Enable **单人镜头比对** and pick a clear face at a reference time | Multiple visible faces, incompatible angles and unclear faces are skipped. Use a sequence with one main character. A deliberate cast change can trigger a warning |
| Check a product | Enable **商品外观比对**. Enter left, top, width and height as percentages, default `15,15,70,70` | Keep the product in the same region. Framing, background, lighting or occlusion can also affect the score |

Each video gets its own reference. Leave the time blank to select the first usable frame for each check. An explicit reference time applies to both checks. Visual analysis samples up to 180 frames per clip, normally at least 0.6 seconds apart. Brief captions can be missed and signs can be mistaken for subtitles. Similarity flags help you decide what to review. They cannot establish identity, authenticity or perfect continuity. The panel reports skipped frames and insufficient evidence.

Click an issue, shot, reference frame or timeline marker to seek. Confirm or ignore a finding and click again to undo. A preferred take appears only when the checks match and a single version has the lowest weighted issue count. High-priority issues count as ten, others as one. Export Markdown notes or full JSON. The notes omit ignored findings.

## Short Drama and retake prompts

- **From files** — Import one episode's `final.mp4`, `plan.json`, `export.json` and optional `captions.ass` together, or give `takecheckDrama` the absolute export directory. This path works independently.
- **From a plan** — Enable [dsh-short-drama](https://github.com/ldgopy/dsh-short-drama) in the same profile. Pass `planId` and `episode` to `takecheckDrama`. It reads an existing render via `dramaStatus` and maps the 24 fps edit timeline to shot IDs and source times. The plugin leaves the plan and video unchanged.
- **From selected issues** — Click **补拍提示词** (Retake prompts). The dialog uses confirmed findings first, otherwise pending ones, up to 12. Edit, copy or export the local draft. **用 AI 生成** (Generate with AI) sends selected text evidence, timing, shot IDs and relevant dialogue to the Harness default model. Provider charges may apply. The request excludes audio, video, stills and face vectors.
- **Automatic prompts** — Explicitly request `aiRetakes: true` during review to generate prompts for the first 12 findings per video. Local drafts remain available if the model fails. Double-check facts and prices before reshooting. No video generation job is submitted.

> Use takecheckDrama to check episode 1 of my plan with ocr and person enabled. List the shot IDs, timestamps and evidence. After I select the issues, use AI to draft prompts for those issues only.

![Editable local prompts for two confirmed findings](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/retakes.png)

## Harness tools

| Tool | Inputs and results |
| --- | --- |
| `takecheckStatus` | Reports version, media tools, speech runtime, model groups and workbench availability without downloading files |
| `takecheckDemo` | Compares two bundled ad clips and their SRT files |
| `takecheckSetup` | Downloads and verifies a model `group` in the background |
| `takecheckReview` | Pass absolute `files` or one non-recursive `directory`. Optional inputs include `script` or `scriptFile`, `names`, `speech`, `autoSrt` or an ordered `subtitles` list. Speech defaults on for a script without subtitles or OCR |
| `takecheckDrama` | Supply `directory` or both `planId` and `episode`. Speech is opt-in |
| `takecheckRetakes` | Choose a one-based `take` and `indices` from this chat's latest tool review. Drafts are local by default. Use `ai: true` for the model |

Both review tools accept `ocr`, `ocrTop`, `person`, `product`, `referenceAt`, `productRegion` and `aiRetakes`. Tool coordinates are fractions from 0 to 1 and times are in seconds. Example options are `{"ocr":true,"ocrTop":0.68,"product":true,"referenceAt":1.5,"productRegion":[0.15,0.15,0.7,0.7]}`. Once the background job completes, open **最近审片** (Latest review) or the JSON report.

## Limits and privacy

- Designed for local Harness Desktop or Web with Node 24. Desktop tested on Windows x64 with 0.3.0-rc.3. Keep npm optional dependencies enabled. FFmpeg and FFprobe packages are declared for Windows x64, Linux x64 and macOS arm64. Override them with `TAKECHECK_FFMPEG` and `TAKECHECK_FFPROBE` if needed.
- Review 1–12 clips per batch, up to 10 minutes each. The workbench accepts up to 512 MiB per clip. Text comparison supports up to 3,000 significant characters per side. H.264/AAC MP4 is recommended for browser playback.
- The workbench sends selected files to **your current Harness host**. It removes temporary video copies after inspection and previews local files in the browser. Decisions are stored in the client. Use media you have permission to process, especially when comparing faces.
- Chat tools read the specified files and write JSON with dialogue, timestamps and recognition results to `TAKECHECK_HOME/reports`. The default root is `$DSH_HOME/takecheck` or `~/.dsh/takecheck`. Face and product vectors stay inside the short-lived vision process.
- Authenticated clients on the same host can see the latest chat review and play its videos. Use a trusted personal profile. Export results before switching batches or restarting. Chat tool summaries may be sent to your configured chat model with the conversation.

[Apache-2.0](license.txt) · [Third-party components and samples](NOTICE.md) · [Community catalog entry](data/plugins/ldgopy__dsh-takecheck.yml)
