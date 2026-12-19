# TakeCheck for DeepSeek Harness

[简体中文](README.md) · [npm](https://www.npmjs.com/package/dsh-takecheck) · [Samples](examples/)

**Your script says ¥9.90. The presenter says ¥99. Jump to the line and hear it yourself.**

Review Mandarin takes against a script, flag black frames, frozen pictures and silence, then export a retake list. The workbench currently uses Chinese labels.

![A spoken price mismatch in the Harness workbench](https://raw.githubusercontent.com/ldgopy/dsh-takecheck/main/docs/desktop.png)

## Try it

Install and enable **`dsh-takecheck@latest`** in the DeepSeek Harness plugin manager. Reload the client if necessary. Open **更多 → AI 审片师** or use the action on the plugin detail page. Click **体验样片** for a local two-take demo. You can also ask the agent to run `takecheckStatus` and `takecheckDemo` with empty arguments.

The demo compares the provided SRT files to a script without downloading speech models. Take A has a price discrepancy, a freeze near 4.33 s and a black ending near 7.25 s. Take B has matching dialogue. Both have a quiet tail. Click a finding to seek, play it with context, confirm or ignore it. Export Markdown retake notes or full JSON.

## Review your files

- Select **导入视频** and choose up to 12 videos, an optional UTF-8 script and matching SRT files sharing the video basenames. Max 10 minutes per clip and 512 MiB per UI import. Prefer H.264/AAC MP4.
- To check the audio itself, explicitly run `takecheckSetup` once. It downloads about 227 MiB of verified CPU models. Reopen the import dialog and enable **识别实际音轨**. Try the two sample MP4s with [script.txt](examples/script.txt) and no subtitles. The spoken price discrepancy appears near 2.25 seconds.
- In chat, `takecheckReview` takes either `files` (absolute paths) or `directory` (non-recursive), optional `script` or `scriptFile`, `names`, `speech`, and either `autoSrt` or `subtitles`. A script without subtitles defaults to speech recognition. Wait for the job result, then open **最近审片**.
- Word times fall back to segment ranges when unavailable. Subtitles alone do not verify speech. Prioritized differences count as 10, other findings as 1. Only comparable takes with a unique minimum are highlighted. Check intentional pauses, cuts, names and homophones manually.

## Environment and data

Tested on Windows x64, Desktop 0.3.0-rc.3. Use Node 24 and keep npm optional dependencies. Override media binaries with `TAKECHECK_FFMPEG` and `TAKECHECK_FFPROBE`. The model directory can be set through `TAKECHECK_MODELS`. For downloads use `HTTPS_PROXY` or an HTTPS mirror under `TAKECHECK_MODEL_BASE`. See [the manifest](src/models.ts) for filenames and checksums.

Use a trusted personal Harness host. The workbench sends selected files to that host and removes temporary video copies after processing. Chat jobs save JSON reports with transcripts under `TAKECHECK_HOME/reports`, defaulting to `$DSH_HOME/takecheck/reports` or `~/.dsh/takecheck/reports`. Authenticated clients of this host can access its most recent chat batch and footage until replacement or restart. Export decisions before leaving. Chat summaries can reach the configured conversation model. The review engine does not call cloud media APIs.

[Apache-2.0](license.txt) · [Notices](NOTICE.md) · [Test plan](docs/implementation.md)
