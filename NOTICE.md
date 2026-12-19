# TakeCheck

Copyright 2026 ldgopy. The project code is distributed under the Apache License 2.0.

The local speech integration, model references, host test strategy and FFmpeg package discovery build on [dsh-short-drama](https://github.com/ldgopy/dsh-short-drama) by the same author. They have been adapted for independent take review. The original demo scripts and motion cards are in this repository. The sample narration uses synthesized Mandarin speech. The Windows voice engine is not included.

## Components installed separately

- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) provides the optional native speech runtime.
- [SenseVoice](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09) and [Silero VAD](https://github.com/snakers4/silero-vad) are separate, on-demand assets. Check their upstream terms before use or redistribution.
- The optional @cherrystudio platform packages provide separate [Jellyfin FFmpeg executables](https://github.com/jellyfin/jellyfin-ffmpeg/tree/v8.1.3-2), distributed by their publisher under GPL-3.0-or-later. TakeCheck runs them as subprocesses. Neither FFmpeg nor speech model binaries are embedded in this tarball.
- [pinyin-pro](https://github.com/zh-lx/pinyin-pro) and [Zod](https://github.com/colinhacks/zod) are installed from npm. See each package for its license.
