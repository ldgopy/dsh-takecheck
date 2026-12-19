# TakeCheck

Copyright 2026 ldgopy. The project code is distributed under the Apache License 2.0.

The local speech integration, model references, host test strategy and FFmpeg package discovery build on [dsh-short-drama](https://github.com/ldgopy/dsh-short-drama) by the same author. They have been adapted for independent take review. The original demo scripts and motion cards are in this repository. The sample narration uses synthesized Mandarin speech. The Windows voice engine is not included.

## Components installed separately

- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) provides the optional native speech runtime.
- [SenseVoice](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09) and [Silero VAD](https://github.com/snakers4/silero-vad) are separate, on-demand assets. Check their upstream terms before use or redistribution.
- The optional @cherrystudio platform packages provide separate [Jellyfin FFmpeg executables](https://github.com/jellyfin/jellyfin-ffmpeg/tree/v8.1.3-2), distributed by their publisher under GPL-3.0-or-later. TakeCheck runs them as subprocesses. Neither FFmpeg nor speech model binaries are embedded in this tarball.
- [pinyin-pro](https://github.com/zh-lx/pinyin-pro) and [Zod](https://github.com/colinhacks/zod) are installed from npm. See each package for its license.

## Visual analysis

The vision kernel adapts code from [dsh-short-drama](https://github.com/ldgopy/dsh-short-drama) under Apache-2.0. TakeCheck uses [sharp](https://github.com/lovell/sharp) for image preprocessing and [yaml](https://github.com/eemeli/yaml) for the recognition dictionary.

The build includes the CPU bindings and libraries for Windows x64, Linux x64 and macOS arm64 from [ONNX Runtime Node 1.25.1](https://www.npmjs.com/package/onnxruntime-node/v/1.25.1) and the WebAssembly backend from [ONNX Runtime Web 1.25.1](https://www.npmjs.com/package/onnxruntime-web/v/1.25.1). See the [MIT license](third-party/onnxruntime/LICENSE) and [third-party notices](third-party/onnxruntime/ThirdPartyNotices.txt).

Visual weights are downloaded only on request and remain subject to their respective upstream terms.

- PaddlePaddle PP-OCRv6 Tiny [detection](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx) and [recognition](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx).
- OpenCV [YuNet](https://huggingface.co/opencv/face_detection_yunet) and [SFace](https://huggingface.co/opencv/face_recognition_sface).
- [DINOv2 Small](https://huggingface.co/onnx-community/dinov2-small) quantized ONNX model.
