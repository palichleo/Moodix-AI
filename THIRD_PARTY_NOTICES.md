# Third-party components

Axolithe is licensed under PolyForm Noncommercial 1.0.0 (see `LICENSE`). This file lists the components it relies on and their licenses.

## Code included in this repository

Apart from those of `runner/trellis/` and `runner/trellis2/` (below), no third-party source file is copied into this repository; some texts given to the chat model are copied from OpenCode and Mistral Vibe (below). Some network definitions are written after published architectures, whose licenses are reproduced here:

- `runner/models/rrdbnet.py` follows the RRDBNet architecture of [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) — BSD 3-Clause License, Copyright (c) 2021, Xintao Wang. All rights reserved.
- `runner/models/rife.py` follows the IFNet architecture of [Practical-RIFE](https://github.com/hzwer/Practical-RIFE) — MIT License, Copyright (c) 2021 hzwer.
- `runner/models/seedvr2.py`, `runner/models/seedvr2_vae.py` and `runner/pipelines/seedvr2.py` follow the SeedVR2 architecture and one-step sampling of [SeedVR](https://github.com/ByteDance-Seed/SeedVR) — Apache License 2.0, Copyright (c) 2025 Bytedance Ltd. and/or its affiliates — as packaged by [ComfyUI-SeedVR2_VideoUpscaler](https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler) — Apache License 2.0, Copyright 2025 seed. `runner/models/seedvr2_color.py` implements the colour corrections described there (CIELAB histogram matching, wavelet, AdaIN).
- `runner/models/moss_sfx.py` and `runner/pipelines/moss_sfx.py` follow the text-to-sound inference of [MOSS-SoundEffect v2](https://github.com/OpenMOSS/MOSS-TTS/tree/main/moss_soundeffect_v2) — Apache License 2.0, Copyright the OpenMOSS Team — itself built on [DiffSynth-Studio](https://github.com/modelscope/DiffSynth-Studio) (Apache License 2.0, Copyright ModelScope) and the Wan transformer blocks of [Wan2.1](https://github.com/Wan-Video/Wan2.1) (Apache License 2.0, Copyright Alibaba). The audio decoder follows the DAC architecture of [descript-audio-codec](https://github.com/descriptinc/descript-audio-codec) — MIT License, Copyright (c) 2023-present, Descript. Changes: only the inference path is kept, the weight-normalised convolutions are folded at load time, the VAE file is read without running pickled code, and the text encoder, transformer and decoder take the GPU one after the other. Neither project ships a `NOTICE` file.
- `runner/models/moss_image.py`, `runner/models/moss_image_text.py` and `runner/pipelines/moss.py` follow the text-to-image inference of [MOSS-Image](https://github.com/OpenMOSS/MOSS-Image) (`pipeline_moss_image.py`: transformer, scheduler, prompt encoding, guidance and decoding) — Apache License 2.0, Copyright the OpenMOSS Team. Changes: only the inference path of the dense text-to-image model is kept, one picture at a time; the weights are found by the names of the published files and of the files repacked for ComfyUI alike (queries, keys and values in three matrices or one), and computed in the format their file stores them in; the positions of a size are computed once and kept; the text encoder (Qwen3.5 9B, through the `Qwen3_5TextModel` of transformers, Apache-2.0) reads the language model of its file only, and the conditioning of the last prompts is kept; the text encoder, the transformer and the VAE (the `AutoencoderKLFlux2` of diffusers, Apache-2.0) take the GPU one after the other; the negative prediction leaves its block out for the first half of the steps, as the workflow published for ComfyUI does. The project ships no `NOTICE` file.
- `runner/models/qwen_image.py`, `runner/models/qwen_image_text.py` and `runner/pipelines/qwen_image_edit.py` compute again what the Qwen-Image transformer and the Qwen-Image-Edit-Plus pipeline of [diffusers](https://github.com/huggingface/diffusers) compute (`models/transformers/transformer_qwenimage.py`, `pipelines/qwenimage/pipeline_qwenimage_edit_plus.py`: the blocks and their modulation, the positions of the text and of each image, the images given read at step 0 as Qwen-Image-Edit-2511 asks, the prompt template and the tokens of its system message left out, the sizes of the picture and of the images the text encoder sees, the latents of the VAE) — Apache License 2.0, Copyright 2025 Qwen-Image Team and The HuggingFace Team. Changes: the blocks run with the kernels of comfy-kitchen and the INT8 weights of their file, the feed-forward a slice of the tokens at a time; the modulations of every step are computed once and kept with the LoRAs that change them; the text encoder (Qwen2.5-VL-7B, through the `Qwen2_5_VLForConditionalGeneration` of transformers, Apache-2.0) reads the 8-bit float file of Comfy-Org, its images prepared by the `Qwen2VLImageProcessor` of transformers with the settings published with Qwen-Image-Edit-2511; the eight steps follow the scheduler settings published by lightx2v with [Qwen-Image-Lightning](https://github.com/ModelTC/LightX2V-Qwen-Image-Lightning) (Apache-2.0); with several images given, the picture takes the ratio of the first (the image to modify), where the pipeline takes the last one's; the share of the transformer that stays on the card, for the decoding and for the next picture, lends the text encoder and the VAE what they lack and takes it back.
- `runner/pipelines/acestep15.py` calls the `AceStepPipeline` of diffusers (Apache-2.0); no ACE-Step source is copied.
- `runner/models/wan22.py` and `runner/pipelines/wan22.py` are written after the official implementation of [Wan2.2](https://github.com/Wan-Video/Wan2.2) (`wan/image2video.py`, `wan/modules/model.py`, `wan/configs/wan_i2v_A14B.py`, `wan/configs/shared_config.py`: what the model is given beside the latents, the two models and the noise level at which the second takes over, the guidance, the shift and the default negative prompt) — Apache License 2.0, Copyright 2024-2025 The Alibaba Wan Team Authors. Changes: Euler steps in the place of UniPC's, one model on the card at a time, its weights streamed. The repository ships no `NOTICE` file.
- `runner/video/camera.py` and the camera adapter of `runner/models/wan22.py` (`camera_adapter`, `seen`, and where `forward` adds its result to the tokens) are written after [VideoX-Fun](https://github.com/aigc-apps/VideoX-Fun) (`videox_fun/models/wan_camera_adapter.py`, `videox_fun/models/wan_transformer3d.py`, `process_pose_file` and `ray_condition` of `videox_fun/data/utils.py`, `videox_fun/pipeline/pipeline_wan2_2_fun_control.py`, the camera paths of `asset/*.txt`) — Apache License 2.0; its `wan_transformer3d.py` is headed "Copyright 2024-2025 The Alibaba Wan Team Authors" — whose camera rays are those of [CameraCtrl](https://github.com/hehao13/CameraCtrl) (`inference.py`) — Apache License 2.0. Changes: the poses are computed from a movement and a speed instead of read from a file; the rays are computed a few latent frames at a time; the adapter is read beside the model and run once for each of the two models, its result kept for every step; turning and orbiting movements are added, which VideoX-Fun does not ship. Neither repository ships a `NOTICE` file. No line of ComfyUI's own camera nodes was read or copied.
- `runner/models/wan_scail2.py`, `runner/models/wan_clip.py`, `runner/models/wan_text.py` and `runner/video/scail.py` are written after the official implementation of [SCAIL-2](https://github.com/zai-org/SCAIL-2) (`wan/modules/model_scail2.py`, `wan/modules/clip.py`, `wan/modules/t5.py`, `wan/scail.py`, `wan/utils/scail_utils.py`) — Apache License 2.0, Copyright 2024-2025 The Alibaba Wan Team Authors — itself the code of [Wan2.1](https://github.com/Wan-Video/Wan2.1) (Apache License 2.0). The repository ships no `NOTICE` file.
- `runner/models/sparse_attention.py` follows the method and the layout of the video sparse attention of [FastVideo](https://github.com/hao-ai-lab/FastVideo) (`fastvideo/attention/backends/video_sparse_attn_h3.py`) — Apache License 2.0, Copyright the FastVideo authors — written from its description. The repository ships no `NOTICE` file.
- `runner/models/sam3.py` renames the tensors of SAM 3.1 after the table of the conversion script of [transformers](https://github.com/huggingface/transformers) (`models/sam3/convert_sam3_to_hf.py`) — Apache License 2.0, Copyright 2025 The Meta AI Authors and The HuggingFace Inc. team.
- `runner/models/ltx25_block.py`, `runner/models/ltx25_decoder.py`, `runner/models/wan_block.py`, `runner/models/minimax_h3.py`, `runner/models/minimax_h3_vae.py` and `runner/pipelines/minimax_h3.py` compute again, with other kernels or for other file layouts, what the matching classes of [diffusers](https://github.com/huggingface/diffusers) compute — Apache License 2.0, Copyright 2025 The Lightricks team and The HuggingFace Team (LTX-2 transformer), Copyright 2026 Lightricks and The HuggingFace Team (LTX-2 decoder), Copyright 2025 The Wan Team and The HuggingFace Team (Wan), Copyright 2026 The MiniMax Team and The HuggingFace Team (MiniMax-H3).
- `runner/models/moge2.py` is written after the architecture and the inference of [MoGe](https://github.com/microsoft/MoGe) (`moge/model/v2.py`, `moge/model/modules`, `moge/utils/geometry_torch.py`, `moge/utils/geometry_numpy.py`) — MIT License, Copyright (c) Microsoft Corporation — and of its DINOv2 ViT-L/14 encoder, the code of [DINOv2](https://github.com/facebookresearch/dinov2) (`dinov2/models/vision_transformer.py`, `dinov2/layers`) — Apache License 2.0, Copyright (c) Meta Platforms, Inc. and affiliates. Changes: only what gives the depth is kept (no normals); the encoder computes in half precision on the GPU; the focal length and the shift of the point map are found by a least squares of our own. Neither repository ships a `NOTICE` file.
- `runner/video/camera_warp.py` draws the guides of the CrossView-Warp IC-LoRA after the conventions of the warp its author published with it, [ComfyUI-CrossViewWarp](https://github.com/cseti007/ComfyUI-CrossViewWarp) (`crossview_warp_node.py`: the frame and the lens of the camera, the orbit around a pivot and where it looks, the far points left out, the squares of five pixels drawn in 25 passes) — Apache License 2.0, Copyright cseti007 — written from those conventions: no line of it is copied. The repository ships no `NOTICE` file.
- `runner/video/ic_reference.py` appends the reference videos of an IC-LoRA to the sequence as the IC-LoRA and DFR pipelines of diffusers do for LTX-2 (`pipelines/ltx2/pipeline_ltx2_ic_lora.py`, `pipelines/ltx2/pipeline_ltx2_dfr.py`) — Apache License 2.0, Copyright 2025 Lightricks and The HuggingFace Team.
- `runner/models/minimax_h3_dwd.py` (the pixel head of pi H3) and, in `runner/pipelines/minimax_h3.py`, the schedule and the starting noise of pi H3 (`pi_sigmas`, `pi_noise`) are written after [ComfyUI-piFlow](https://github.com/Lakonik/ComfyUI-piFlow) (`piflow_scheduler.py`, `lakonlab_loaders.py`, `modules/architectures/minimax_h3_dwd.py`, `modules/architectures/dwd_head.py`, `modules/architectures/sol_h3.py`, `docs/piH3.md`: the grid of the schedule, which tensors of the adapter replace those of the model, the norm at the entrance of the head, how its tokens are laid out and how its pixels are read) — Apache License 2.0, Copyright 2025-2026 Hansheng Chen; the repository ships no `NOTICE` file. They are written from a description of what that code computes, and none of its lines is copied. The loop of its head follows the decoder of ComfyUI (GPL): ours is written from the rules of the layout alone (the windows, the global rows, the positions), set down as formulas.
- `runner/trellis/` (0.6.526, not offered by the application yet) holds files of [TRELLIS](https://github.com/microsoft/TRELLIS) (commit 193e050: `trellis/models`, `trellis/modules`, `trellis/pipelines/samplers`, `trellis/pipelines/trellis_image_to_3d.py`, `trellis/representations/mesh`) — MIT License, Copyright (c) Microsoft Corporation (`runner/trellis/LICENSE`) — with the FlexiCubes it carries (`flexicubes.py`, `flexicubes_tables.py`) — Apache License 2.0, Copyright (c) 2025 NVIDIA CORPORATION & AFFILIATES (`runner/trellis/LICENSE-Apache-2.0.txt`) — and of its DINOv2 image encoder, the code of [DINOv2](https://github.com/facebookresearch/dinov2) (commit 7764ea0: `dinov2/models/vision_transformer.py`, `dinov2/layers`) — Apache License 2.0, Copyright (c) Meta Platforms, Inc. and affiliates. Changes, written at the head of each file: only the inference path from one image to a mesh is kept (no radiance fields, no training), with, from 0.6.576, the decoder of the Gaussians (`SLatGaussianDecoder` in `models.py`, its settings in `slat_dec_gs_swin8_B_64l8gs32_fp16.json`, its reading in `gaussians.py`) used only to colour the mesh and its texture, never to render the Gaussians; the sparse convolutions of spconv and the attention of xformers and flash-attn are replaced by `submconv.py` and `sdpa.py`, written for Axolithe with PyTorch alone; FlexiCubes reads the occupied cubes only, without the dense grid of 256³; DINOv2 keeps the model with four registers in 518 pixels. Neither repository ships a `NOTICE` file. `runner/objects/` (the background cut, the reduction of the faces, the GLB and its picture) is Axolithe's own.

- `runner/trellis2/` (0.6.577) holds files of [TRELLIS.2](https://github.com/microsoft/TRELLIS.2) (commit 75fbf01: `trellis2/models`, `trellis2/modules`, `trellis2/pipelines/samplers`, `trellis2/pipelines/trellis2_image_to_3d.py`, `trellis2/representations`) — MIT License, Copyright (c) Microsoft Corporation (`runner/trellis2/LICENSE`). Changes, written at the head of each file: only the inference path from images to a mesh and its colours is kept (no encoders, no training, no rendering); the CUDA extensions it asks for (FlexGEMM, O-Voxel, CuMesh, flash-attn) are replaced by code written for Axolithe with PyTorch alone, and nvdiffrast and nvdiffrec (NVIDIA, non-commercial) are never used. Its reading of images, DINOv3 ViT-L/16, is written for Axolithe after the implementation of DINOv3 in [Transformers](https://github.com/huggingface/transformers) — Apache License 2.0, Copyright The HuggingFace Team. `runner/objects/holes.py`, which closes the small holes of its mesh as CuMesh does, is Axolithe's own.
- `runner/models/birefnet.py` (0.6.573) is adapted from the model code of [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) as published with its weights (`birefnet.py` of `ZhengPeng7/BiRefNet` on Hugging Face), its inference path only — MIT License, Copyright (c) 2024 ZhengPeng — with the Swin Transformer backbone that file carries, from [Swin Transformer](https://github.com/microsoft/Swin-Transformer) — MIT License, Copyright (c) 2021 Microsoft. It cuts the object of an image out of its background before TRELLIS (Zheng et al., « Bilateral Reference for High-Resolution Dichotomous Image Segmentation », CAAI AIR 2024).
- `rust/crates/axolithe-outils/src/plan.rs` (the work plan of the chat model, 20/12/2026) gives the model the description of the `todowrite` tool of [OpenCode](https://opencode.ai) (`todowrite.txt`, as shipped with OpenCode 2.4.5) and the summary it returns after each call — MIT License, Copyright the OpenCode authors. Changes: three states instead of four (no `cancelled`), and one line added (« Keep only one item `in_progress` at a time. »). No code of OpenCode is copied.
- `rust/crates/axolithe-outils/src/web/lire.rs` (reading a web page, 21/12/2026) gives the model the description and the parameters of the `webfetch` tool of [OpenCode](https://opencode.ai) (`packages/core/src/tool/plugin/webfetch.ts` of OpenCode 2.4.5), without « Use a more targeted tool when one is available. », its `Accept` headers and its error messages for an unsupported content type, a too large response and too many redirects — MIT License, Copyright (c) 2025 opencode. No code of OpenCode is copied.
- `rust/crates/axolithe-outils/src/web/chercher.rs` (searching the web, 21/12/2026) gives the model the description and the parameter of the `websearch` tool of [OpenCode](https://opencode.ai) 2.4.5 (`packages/core/src/tool/plugin/websearch.ts`), without « using the user's selected search integration », and the form of its results and its message when nothing is found — MIT License, Copyright (c) 2025 opencode. No code of OpenCode is copied.
- `rust/crates/axolithe-net/src/exa.rs` (searching the web through Exa without a key, 21/12/2026) follows the Exa client of [OpenCode](https://opencode.ai) 2.4.5 (`packages/core/src/plugin/websearch/exa.ts` and `mcp.ts`): the public MCP endpoint, the call of `web_search_exa` with 8 results, the reading of its results and of the response stream, its limits (25 s, 256 KiB) and its error messages — MIT License, Copyright (c) 2025 opencode. No code of OpenCode is copied.
- `rust/crates/axolithe-outils/src/sous_agent.rs` and `src/sous_agent/` (the sub-agents of the chat model, 21/12/2026) give the model the description of the `task` tool of [OpenCode](https://opencode.ai) (`task.txt` of OpenCode 1.19.6), the descriptions of its `general` and `explore` agents, the prompt of `explore` (`explore.txt`), the first line of a sub-agent and the form of its result (`<task id=… state=…><task_result>…`) — MIT License, Copyright (c) 2025 opencode. Changes: the sentence about background tasks removed (Axolithe always waits for its sub-agents), the two agent types listed in the description of `subagent_type`, the tools called by their names in Axolithe (`read`, `glob`, `grep`, `shell`, `task`), `explore` told about files and folders, not only code, and its shell only for commands that read. No code of OpenCode is copied.
- The file tools of the chat model (`rust/crates/axolithe-outils/`: reading, writing, editing, searching and running a command) take their names, their parameters and their wording after the built-in tools of [OpenCode](https://opencode.ai), as do the limits on the size of a result (`src/taille.rs`) and the way the passage to replace is found (`src/modifier/correspondances.rs`) — MIT License, Copyright (c) 2025 opencode. No code of OpenCode is copied.
- `rust/crates/axolithe-boucle/src/conduite/manque.rs` (what the chat model reads after a tool call that could not be read or was cut off, 24/12/2026) takes the sentences of [Mistral Vibe](https://github.com/mistralai/mistral-vibe) 3.2.9 (`harness/core/src/core/features/text_tool_call_recovery.rs` and `output_limit_recovery.rs`) and when they are said; `rust/crates/axolithe-outils/src/modifier/correspondances.rs` finds the closest passage after a missed edit in the way its `_sandbox_helper.py` describes (shared pieces of three characters, 60% at least) — Apache License 2.0, Copyright Mistral AI. No code of Mistral Vibe is copied; its `NOTICE` only covers a library of its Linux packages, which Axolithe does not use.
- `runner/models/gguf.py` reads the block quantisation of GGUF files after the layouts of [ggml](https://github.com/ggml-org/ggml), written again for PyTorch from their description — MIT License, Copyright (c) 2023-2024 The ggml authors.
- `public/layout-boxes.mjs` builds the layout prompt of MOSS Image after the user guide and the prompt enhancer skill of [MOSS-Image](https://github.com/OpenMOSS/MOSS-Image) — Apache License 2.0, Copyright the OpenMOSS Team.

### License of OpenCode

The texts and behaviours taken from OpenCode, listed above, are under the MIT License:

> MIT License
>
> Copyright (c) 2025 opencode
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

No line of ComfyUI or of its custom nodes is copied: the Python engine was compared line by line with an installed ComfyUI and its nodes on 17 November 2026 (17 trivial lines alike out of 3,662, never two in a row).

Any future adaptation of MIT, BSD or Apache-2.0 code must be listed here with its copyright line and license, and an Apache-2.0 `NOTICE` file must be reproduced when one exists. GPL and AGPL code (including ComfyUI) cannot be included.

## Fonts included in this repository

The interface uses three fonts served by the application itself (`public/fonts/`), so the page loads nothing from the web. Each is licensed under the [SIL Open Font License 1.1](https://openfontlicense.org), whose full text sits beside it. JetBrains Mono is the unmodified release of the [Google Fonts repository](https://github.com/google/fonts); Gloock and Jost (the interface « Salle obscure », 0.6.0) are their latin and latin-ext subsets in WOFF2 as published by [Fontsource](https://fontsource.org) (`@fontsource/gloock`, `@fontsource-variable/jost`), unmodified and renamed. The window of Axolithe carries copies of JetBrains Mono and Jost in `rust/crates/axolithe-app/dist/fonts/`, with the same license texts.

| Font           | File                                       | Copyright                                                                                      | License                           |
| -------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------- | --------------------------------- |
| JetBrains Mono | `public/fonts/JetBrainsMono-Variable.ttf`  | Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono) | OFL-1.1 (`OFL-JetBrainsMono.txt`) |
| Gloock         | `public/fonts/Gloock-latin.woff2`, `public/fonts/Gloock-latin-ext.woff2` | Copyright 2022 The Gloock Project Authors (https://github.com/duartp/gloock) | OFL-1.1 (`OFL-Gloock.txt`) |
| Jost           | `public/fonts/Jost-latin.woff2`, `public/fonts/Jost-latin-ext.woff2` | Copyright 2020 The Jost Project Authors (https://github.com/indestructible-type/Jost) | OFL-1.1 (`OFL-Jost.txt`) |

## Images, icons and sounds included in this repository

None of them comes from a third party: the textures and marks of the interface (`public/assets/`), its icons (`public/favicon.*`, `public/apple-touch-icon.png`, `public/icon-512.png`), those of the window (`rust/crates/axolithe-app/icons/`, `dist/tramage-64.png`), the watermarks of the exports (`runner/video/watermark/`, `rust/crates/axolithe-media/filigranes/`) and the screenshots of `docs/captures/` are Axolithe's own. The small files under `rust/crates/axolithe-store/essais/ancien/` are made for the tests by `essais/fabriquer.mjs`.

## Libraries included in this repository

The grey maquette of a video in the Studio (0.6.548, `public/maquette.mjs`) is drawn with three.js, served by the application itself: the unmodified `build/three.module.min.js` of its npm release, never a dependency of `package.json`.

| Library  | File                                | Version | Copyright                                                 | License                    |
| -------- | ----------------------------------- | ------- | --------------------------------------------------------- | -------------------------- |
| three.js | `public/vendor/three.module.min.js` | 0.170.0 | Copyright © 2010-2024 three.js authors (https://threejs.org) | MIT (`public/vendor/three.LICENSE`) |
| KaTeX | `public/vendor/katex/katex.min.js`, `public/vendor/katex/katex.min.css` | 0.19.1 | Copyright (c) 2013-2020 Khan Academy and other contributors (https://katex.org) | MIT (`public/vendor/katex/katex.LICENSE`) |

The formulas of an answer (24/12/2026, `public/composants/formule.mjs`) are drawn with KaTeX, served by the application itself: the unmodified `dist/katex.min.js`, `dist/katex.min.css` and the twenty WOFF2 fonts of its npm release, never a dependency of `package.json`. The repository of these fonts (https://github.com/KaTeX/katex-fonts) carries the MIT license of Khan Academy, but each font declares the SIL Open Font License 1.1, with a second author: Axolithe follows what the fonts say.

| Fonts | Files | Copyright | License |
| ----- | ----- | --------- | ------- |
| KaTeX_AMS, KaTeX_Caligraphic, KaTeX_Fraktur, KaTeX_Main, KaTeX_Math, KaTeX_SansSerif, KaTeX_Script, KaTeX_Size1 to KaTeX_Size4, KaTeX_Typewriter | `public/vendor/katex/fonts/` (20 `.woff2` files) | Copyright (c) 2009-2010 Design Science, Inc.; Copyright (c) 2014-2018 Khan Academy | OFL-1.1 (`public/vendor/katex/fonts/OFL-KaTeX.txt`) |

## The program of Axolithe (`rust/`)

The program, `axolithe` (the window and the server in one program, `rust/crates/axolithe` and `rust/crates/axolithe-app`), is made by `rust/outils/livrer`, which writes beside it `BIBLIOTHEQUES.txt`: every Rust library compiled into it, with its version and the license it declares (the list for Windows x64 is kept in `rust/crates/axolithe/BIBLIOTHEQUES.txt`). None is under a GPL license: the tool refuses to make the program otherwise, and `cargo deny` (`rust/deny.toml`) allows MPL-2.0 for these five libraries only, named one by one. They are used unmodified; under the Mozilla Public License 2.0 (https://www.mozilla.org/MPL/2.0/), their source code is available at:

| Library | Version | License | Source |
|---|---|---|---|
| cssparser | 0.38.0 | MPL-2.0 | https://crates.io/crates/cssparser/0.38.0 (https://github.com/servo/rust-cssparser) |
| cssparser-macros | 0.7.1 | MPL-2.0 | https://crates.io/crates/cssparser-macros/0.7.1 (only writes code while the program compiles) |
| selectors | 0.41.0 | MPL-2.0 | https://crates.io/crates/selectors/0.41.0 (https://github.com/servo/stylo) |
| dtoa-short | 0.3.5 | MPL-2.0 | https://crates.io/crates/dtoa-short/0.3.5 (https://github.com/upsuper/dtoa-short) |
| option-ext | 0.2.0 | MPL-2.0 | https://crates.io/crates/option-ext/0.2.0 (https://github.com/soc/option-ext) |

One compiled part comes from Microsoft: the WebView2 loader (`WebView2LoaderStatic.lib`, brought by webview2-com-sys), from the Microsoft.Web.WebView2 SDK — Copyright (C) Microsoft Corporation. All rights reserved. Its license is a three-clause BSD-style one (redistribution in source and binary forms with the notice, the conditions and the disclaimer kept; the name of Microsoft Corporation not used to endorse derived products), to read in full at https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.2903.40/License.

The window is made with [Tauri](https://github.com/tauri-apps/tauri) (MIT or Apache-2.0, Copyright (c) 2017 - Present Tauri Apps Contributors); its pages and fonts are in `rust/crates/axolithe-app/dist/`. On Windows the page is shown by the WebView2 runtime of Microsoft Edge, on Linux by WebKitGTK and on Mac by WKWebView: parts of the system that are not included.

## Components installed separately

These are not distributed with the sources. llama.cpp is provided by the user or downloaded by the application from the official releases of its project on GitHub (the build that fits the computer, with the CUDA runtime libraries published beside it for an NVIDIA card). The Python packages are downloaded by uv into `data/runtime/` when generation is enabled, at the versions locked in `runner/uv.lock`.

| Component                        | Version              | License                                                                                                                          |
| -------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| llama.cpp (`llama-server`)       | official build or user-supplied | MIT; the CUDA runtime libraries published beside its CUDA builds are NVIDIA's, under NVIDIA's own license            |
| uv                               | 0.13.7               | MIT or Apache-2.0                                                                                                                |
| Python (python-build-standalone) | 3.13                 | PSF-2.0 (plus bundled component licenses)                                                                                        |
| torch                            | 2.14.0               | Apache-2.0 AND Apache-2.0 WITH LLVM-exception AND BSD-2-Clause AND BSD-3-Clause AND BSL-1.0 AND MIT (as declared by the package) |
| torchvision                      | 0.29.0               | BSD-3-Clause                                                                                                                     |
| diffusers                        | 0.41.0               | Apache-2.0                                                                                                                       |
| transformers                     | 5.17.0               | Apache-2.0                                                                                                                       |
| accelerate                       | 1.15.0               | Apache-2.0                                                                                                                       |
| safetensors                      | 0.8.0                | Apache-2.0                                                                                                                       |
| tokenizers                       | 0.23.2               | Apache-2.0                                                                                                                       |
| huggingface_hub                  | 1.33.0               | Apache-2.0                                                                                                                       |
| comfy-kitchen                    | 0.2.41               | Apache-2.0                                                                                                                       |
| triton / triton-windows          | 3.8.0 / 3.9.0.post30 | MIT                                                                                                                              |
| pillow                           | 12.3.0               | MIT-CMU                                                                                                                          |
| numpy                            | 2.5.3                | BSD-3-Clause (with bundled 0BSD, MIT, Zlib, CC0-1.0 parts)                                                                       |
| av (PyAV)                        | 19.0.0               | BSD-3-Clause; its wheel bundles FFmpeg libraries (built as LGPL v3 or later) with libx264 and libx265, which are GPL-2.0-or-later |
| imageio                          | 2.38.0               | BSD-2-Clause                                                                                                                     |
| imageio-ffmpeg                   | 0.6.0                | BSD-2-Clause; its wheel bundles an FFmpeg executable built with `--enable-gpl --enable-version3` (GPL v3 or later)               |
| sentencepiece                    | 0.2.2                | Apache-2.0                                                                                                                       |
| protobuf                         | 7.36.2               | BSD-3-Clause                                                                                                                     |
| nvidia-\* (CUDA libraries pulled by torch: cuBLAS, cuDNN, cuFFT…) | as locked | NVIDIA proprietary licenses (as declared by the packages)                                                    |

The other packages of `runner/uv.lock` are dependencies of those above. None declares a GPL or AGPL license on PyPI (71 packages checked on 17 November 2026); certifi is under MPL-2.0 and tqdm under MPL-2.0 and MIT.

FFmpeg comes with two of these packages, and neither copy is distributed with Axolithe:

- the executable of imageio-ffmpeg is run as a separate program, to write and convert videos;
- the libraries of PyAV, with libx264 and libx265 (GPL), are loaded into the engine's own process, to read videos and sound.

An archive that shipped this Python environment together with Axolithe would therefore distribute GPL libraries combined with the engine, which a noncommercial or proprietary license does not fit: the environment must stay a download made on the user's computer, or video reading must first go through the FFmpeg executable. This is the project's own reading, not legal advice.

### FFmpeg for the Rust server (`rust/crates/axolithe-media`)

The Rust server writes the films of the Bobine, reads the wave and the pictures of a take, the first or last picture of a video and the sounds brought from the computer with the FFmpeg executables (`ffmpeg`, `ffprobe`), run as separate programs: FFmpeg is never linked into Axolithe nor loaded into its process, and it is never added to the repository. On first use it is either the FFmpeg already installed on the system (when it is version 7 or later with libx264, aac and the filters Axolithe uses), or downloaded by Axolithe on the user's computer into the data folder (`engines/ffmpeg/<version>/`), from the builds that ffmpeg.org links to, at a fixed version whose SHA-256 is checked before anything is unpacked:

| Systems                              | Build                                                                                                     | License                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Windows x64, Linux x64, Linux arm64  | FFmpeg n8.1.3 (release/8.1), BtbN FFmpeg-Builds `autobuild-2026-11-30-12-45`, `gpl` variant (https://github.com/BtbN/FFmpeg-Builds) | GPL (FFmpeg built with `--enable-gpl` for libx264 and the other GPL parts; its `LICENSE.txt`, kept beside the executables, says which version) |
| macOS (Intel; Apple Silicon through Rosetta) | FFmpeg 8.1 static build of evermeet.cx (https://evermeet.cx/ffmpeg/)                              | GPL (built with `--enable-gpl`, libx264 among others)                                     |

These executables are the unmodified builds of those projects; their sources are those of FFmpeg 8.1 (https://ffmpeg.org/download.html) and of the libraries each build lists. Axolithe passes them file names and numbers on their command line and reads what they write: the GPL of FFmpeg does not extend to Axolithe through that use. An Axolithe installer that ships FFmpeg itself, instead of downloading it, would have to give its license and offer its sources with it. This is the project's own reading, not legal advice.

To unpack those archives the server is built with the Rust libraries `zip` (MIT), `lzma-rs` (MIT) and `tar` (MIT or Apache-2.0). The four watermark pictures of the exports (`rust/crates/axolithe-media/filigranes/`) are Axolithe's own, the same as `runner/video/watermark/`.

The agent reads Word, Excel, PowerPoint and LibreOffice documents with `zip` (MIT) and `quick-xml` (MIT, Copyright (c) 2016 Johann Tuffe), both linked into the server.

It reads the text of PDF files with `pdf-inspector` 1.27.2 (MIT, Copyright (c) 2026 Firecrawl, https://github.com/firecrawl/pdf-inspector) and `lopdf` 0.45.0 (MIT, https://github.com/J-F-Liu/lopdf), linked into the program without their options for character recognition: no PDFium, no model, no download. With them come data of other authors, whose notices follow.

- The predefined CMaps (character tables) of Adobe, as converted by pdf.js, embedded in the program — BSD-3-Clause; and the names of the Adobe Glyph List — BSD-3-Clause, Copyright 2002-2019 Adobe (http://www.adobe.com/), under the same conditions. No font is embedded: only the widths of the 14 standard fonts, from the Adobe Core 14 AFM files (Copyright (c) 1985-1997 Adobe Systems Incorporated).

> Copyright 1990-2009 Adobe Systems Incorporated.
> All rights reserved.
>
> Redistribution and use in source and binary forms, with or
> without modification, are permitted provided that the
> following conditions are met:
>
> Redistributions of source code must retain the above
> copyright notice, this list of conditions and the following
> disclaimer.
>
> Redistributions in binary form must reproduce the above
> copyright notice, this list of conditions and the following
> disclaimer in the documentation and/or other materials
> provided with the distribution.
>
> Neither the name of Adobe Systems Incorporated nor the names
> of its contributors may be used to endorse or promote
> products derived from this software without specific prior
> written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND
> CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
> INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
> MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
> DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
> CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
> SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT
> NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
> LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
> HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
> CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR
> OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
> SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

- `encoding_rs` 0.8.44 (Copyright Mozilla Foundation, MIT or Apache-2.0) includes data of the WHATWG Encoding Standard — BSD-3-Clause:

> Copyright © WHATWG (Apple, Google, Mozilla, Microsoft).
>
> Redistribution and use in source and binary forms, with or without
> modification, are permitted provided that the following conditions are met:
>
> 1. Redistributions of source code must retain the above copyright notice, this
> list of conditions and the following disclaimer.
>
> 2. Redistributions in binary form must reproduce the above copyright notice,
> this list of conditions and the following disclaimer in the documentation
> and/or other materials provided with the distribution.
>
> 3. Neither the name of the copyright holder nor the names of its
> contributors may be used to endorse or promote products derived from
> this software without specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
> AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
> IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
> DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
> FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
> DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
> SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
> CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
> OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
> OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

- `alloc-no-stdlib` 2.0.4 and `alloc-stdlib` 0.2.4 — BSD-3-Clause, Copyright (c) 2016 Dropbox, Inc., All rights reserved: the three conditions and the disclaimer just above, word for word.

- `unicode-properties` 0.1.5 (MIT or Apache-2.0) and the mirrored characters of `pdf-inspector` include data of the Unicode Character Database — Unicode License v3:

> UNICODE LICENSE V3
>
> COPYRIGHT AND PERMISSION NOTICE
>
> Copyright © 1991-2026 Unicode, Inc.
>
> NOTICE TO USER: Carefully read the following legal agreement. BY
> DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
> SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
> TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
> DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.
>
> Permission is hereby granted, free of charge, to any person obtaining a
> copy of data files and any associated documentation (the "Data Files") or
> software and any associated documentation (the "Software") to deal in the
> Data Files or Software without restriction, including without limitation
> the rights to use, copy, modify, merge, publish, distribute, and/or sell
> copies of the Data Files or Software, and to permit persons to whom the
> Data Files or Software are furnished to do so, provided that either (a)
> this copyright and permission notice appear with all copies of the Data
> Files or Software, or (b) this copyright and permission notice appear in
> associated Documentation.
>
> THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
> KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
> MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
> THIRD PARTY RIGHTS.
>
> IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
> BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
> OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
> WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
> ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
> FILES OR SOFTWARE.
>
> Except as contained in this notice, the name of a copyright holder shall
> not be used in advertising or otherwise to promote the sale, use or other
> dealings in these Data Files or Software without prior written
> authorization of the copyright holder.

### Remote chat models (optional)

When the user chooses one in Paramètres › Axolithe, the chat is answered by an online service under that service's own terms, with the user's own account: ChatGPT (the user's ChatGPT Plus or Pro plan, through OpenAI's [ChatGPT plan usage for open-source and locally hosted apps](https://developers.openai.com/siwc/token-sharing-open-source); offering it in a paid application requires OpenAI's interest form first), Claude (an API key of the user's Claude Console: Anthropic does not permit third-party applications to sign in with a Claude.ai account or to use Claude subscription plans), OpenRouter (a key of the user's account made by its official OAuth PKCE sign-in), or any server « compatible OpenAI » with its own key. Axolithe never reuses the identity of another tool (Codex, Claude Code…).

## Models

Checkpoints, text encoders, VAEs, LoRAs, tokenizers and GGUF files are never distributed with Axolithe. For a workflow it ships, Axolithe can download the missing files when the user asks for it, from the repositories listed in `runner/downloads.json` (Hugging Face, and GitHub for Real-ESRGAN): the files go from their publisher to the user's computer, and a file behind a license gate needs the user's own Hugging Face account. Each model keeps its own license, which may restrict commercial use, or the countries where the model may be used, independently of Atelier's license. Before a download, the application shows the license of each file (its name, a link to its text and its limits, as written in `runner/downloads.json` after the table below), and asks the user to confirm those with conditions (LTX 2.5, MiniMax H3, Krea 2, SAM 3.1, DINOv3); the choice stays the user's.

The licenses below were read at their source on 17 November 2026. A license can change with a new version of a model: read it again before relying on it. The last column is a summary, not legal advice; the text of each license prevails.

| Model (files of the shipped workflows) | License | Limits to know |
| --- | --- | --- |
| LTX 2.5 — `Lightricks/LTX-2.5` (transformer, Gemma 4 text encoder with its projection, VAEs, latent upscaler) | [LTX-2.x Community License Agreement](https://github.com/Lightricks/LTX-2/blob/main/LICENSE-2_x) (as amended on 11 November 2026, read at its source on 5 December 2026) | A paid license from US$10 million of annual revenue, affiliates included. Not in a product or service that directly competes with Lightricks' own, or is meant to replace them, without a separate license. Outputs published must be disclosed as machine-made; watermarking and provenance features must not be removed, or the license may be revoked. |
| LTX 2.5, subjects — the Multiple Subject Reference LoRA V1 of `LiconStudio/LTX-2.5-Multiple-Subject-Reference` (`LTX-2.5-Licon-MSR-V1.safetensors`), read when a request has subject images | Apache-2.0 | It only serves with LTX 2.5 above, under its own license. |
| MiniMax H3, FastH3 Omni — `FastVideo/FastH3-Omni-Comfy`, `Comfy-Org/MiniMax-H3` | [MiniMax H3 Community License Agreement](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) | Not licensed in the European Union, the United Kingdom, the Republic of Korea and the United States of America, for the model and for its outputs alike. Elsewhere: an authorization from US$20 million of yearly revenue, "MiniMax H3" shown in a commercial product, a `NOTICE` file with any copy. |
| pi H3 — the 4-step adapter with its pixel head of `Lakonik/pi-H3` (`pi_h3_4step_dwd_adapter_int8_convrot.safetensors`), a fine-tune of MiniMax H3 computed with the FL2VA model of `Comfy-Org/MiniMax-H3` and the text encoder and VAEs of MiniMax H3 above | [MiniMax H3 Community License Agreement](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) | Not licensed in the European Union, the United Kingdom, the Republic of Korea and the United States of America, for the model and for its outputs alike. Elsewhere: an authorization from US$20 million of yearly revenue, "MiniMax H3" shown in a commercial product, a `NOTICE` file with any copy. |
| Krea 2 Turbo — `Comfy-Org/Krea-2` | [Krea 2 Community License Agreement v.1](https://huggingface.co/Comfy-Org/Krea-2/blob/main/LICENSE.pdf) | Commercial use of the model and of its outputs only under US$1 million of total annual revenue. Content filters required. Krea may end the license with 30 days' notice. |
| SAM 3.1 — `Comfy-Org/sam3.1` (finds the characters for SCAIL-2) | [SAM License](https://huggingface.co/Comfy-Org/sam3.1/blob/main/LICENSE) (Meta) | Redistribution under the same license, with its copy. No use for military, nuclear or weapons purposes. |
| MOSS Image — `Comfy-Org/MOSS-Image`, from `OpenMOSS-Team/MOSS-Image-SFT`, with its Qwen3.5-9B text encoder | Apache-2.0 | Its VAE is the FLUX.2 VAE of Black Forest Labs, published under Apache-2.0 with FLUX.2 [klein] 4B and the FLUX.2 small decoder; the file used here, repackaged by Comfy-Org, carries no license label of its own. |
| Qwen-Image-Edit 2511 — `Comfy-Org/Qwen-Image-Edit` (INT8 conversion of `Qwen/Qwen-Image-Edit-2511`), with the Qwen2.5-VL-7B text encoder of `Comfy-Org/Qwen-Image` (8-bit float), the Qwen-Image VAE and the tokenizer of Krea 2, and the step LoRA of `lightx2v/Qwen-Image-Edit-2511-Lightning` (8 steps) | Apache-2.0 for Qwen-Image-Edit-2511, its conversion, Qwen2.5-VL-7B and Qwen-Image-Edit-2511-Lightning | Read at their source on 24 November 2026. |
| MOSS-SoundEffect v2 — `OpenMOSS-Team/MOSS-SoundEffect-v2.0`, with its Qwen3-1.7B text encoder | Apache-2.0 | |
| Dictée (Paramètres › Axolithe) — Qwen3-ASR 1.7B, the GGUF files of `ggml-org/Qwen3-ASR-1.7B-GGUF` (`Qwen3-ASR-1.7B-Q8_0.gguf` and its audio projector `mmproj-Qwen3-ASR-1.7B-BF16.gguf`), converted from `Qwen/Qwen3-ASR-1.7B` and run by llama.cpp | Apache-2.0 | Read at its source on 26 November 2026. |
| Voix (0.6.720) — ZONOS3 Mini, the GGUF files of `ggml-org/ZONOS3-Mini-GGUF` (`ZONOS3-Mini-Q8_0.gguf` and its speaker projector `mmproj-ZONOS3-Mini-F32.gguf`), converted from `Zyphra/ZONOS3-Mini` and run by llama.cpp | Apache-2.0 | Read at its source on 5 December 2026. What it says is written as a voice of synthesis in the sheet of its file. A recording is copied only when the user says it is their voice or that they have the consent of the person. |
| ACE-Step 1.5 XL — `ACE-Step/acestep-v15-xl-sft-diffusers` | MIT | |
| Wan 2.1 SCAIL-2 — `Comfy-Org/SCAIL-2`, with the UMT5 and CLIP encoders of `Comfy-Org/Wan-2.1`, the Wan VAE and the lightx2v LoRA of `Kijai/WanVideo_comfy` | MIT on the model page of `zai-org/SCAIL-2`, Apache-2.0 for its code, for Wan 2.1 and for lightx2v | `Kijai/WanVideo_comfy` declares no license of its own; its files are conversions of Apache-2.0 ones. |
| Wan 2.2 image to video 14B — `obsxrver/ComfyUI-Native-INT8_ConvRot` (INT8 conversions of `Wan-AI/Wan2.2-I2V-A14B`), with the UMT5 encoder of `Comfy-Org/Wan-2.1`, the Wan VAE of `Kijai/WanVideo_comfy` and the two step LoRAs of `lightx2v/Wan2.2-Lightning` (I2V-A14B, 4 steps, rank 64) | Apache-2.0 for Wan 2.2, Wan 2.1 and Wan2.2-Lightning | `obsxrver/ComfyUI-Native-INT8_ConvRot` and `Kijai/WanVideo_comfy` declare no license of their own; their files are conversions of Apache-2.0 ones. |
| Wan 2.2 Fun Camera 14B — `Comfy-Org/Wan-2.2` (8-bit float repackaging of `alibaba-pai/Wan2.2-Fun-A14B-Control-Camera`, itself a fine-tune of `Wan-AI/Wan2.2-I2V-A14B`), converted on the user's computer to the INT8 format of the engine, with the UMT5 encoder, the Wan VAE and the two step LoRAs of Wan 2.2 above | Apache-2.0 for Wan 2.2 Fun Camera, its repackaging, Wan 2.2, Wan 2.1 and Wan2.2-Lightning | Read at its source on 22 November 2026. |
| SeedVR2 7B — `Comfy-Org/SeedVR2` | Apache-2.0 | |
| Real-ESRGAN x2plus, x4plus — releases of `xinntao/Real-ESRGAN` | BSD-3-Clause | |
| RIFE 4.26 — `Comfy-Org/Frame-Interpolation` | MIT | |
| Changer la caméra (LTX 2.5) — the CrossView-Warp v2 IC-LoRA of `Cseti/LTX2.3-22B_IC-LoRA-CrossView-Warp_v2` (trained on LTX 2.3) and the depth of MoGe-2 ViT-L of `Comfy-Org/MoGe` (`geometry_estimation/moge_2_vitl_normal_fp16.safetensors`, the weights of `Ruicheng/moge-2-vitl-normal`), with the files of LTX 2.5 above | Apache-2.0 for the IC-LoRA; MIT for MoGe-2 (Copyright (c) Microsoft Corporation), whose DINOv2 encoder is under Apache-2.0 | What it makes with LTX 2.5 stays under the LTX license above. The [attribution of the LoRA](https://huggingface.co/Cseti/LTX2.3-22B_IC-LoRA-CrossView-Warp_v2/blob/17a34a4664586131340d68f73c4aa3152ed27efc/ATTRIBUTION.md) lists the CC-BY assets its training scenes were rendered with; it stays with the weights, which Axolithe does not distribute. Read at their source on 22 November 2026. |
| Objets 3D — TRELLIS-image-large of `microsoft/TRELLIS-image-large` (the four networks of the mesh and `pipeline.json`, and from 0.6.576 the decoder of the Gaussians `slat_dec_gs_swin8_B_64l8gs32_fp16`, for the colours and the texture), with the DINOv2 ViT-L/14 encoder with registers of Meta (`dinov2_vitl14_reg4_pretrain.pth`, from `dl.fbaipublicfiles.com`) and, to cut the object out of its background (0.6.573), BiRefNet of `ZhengPeng7/BiRefNet` (`model.safetensors`, kept as `birefnet_general_fp16.safetensors`) | MIT for TRELLIS-image-large (Copyright (c) Microsoft Corporation); Apache-2.0 for DINOv2; MIT for BiRefNet (Copyright (c) 2024 ZhengPeng) | Read at their source on 1 and 2 December 2026. |
| Objets 3D, TRELLIS.2 (0.6.577) — TRELLIS.2-4B of `microsoft/TRELLIS.2-4B` (`pipeline.json` and the networks of the structure, of the shape and of the texture, without its encoders), with the decoder of the structure of TRELLIS-image-large (`ss_dec_conv3d_16l8_fp16`), the DINOv3 ViT-L/16 encoder of Meta (`facebook/dinov3-vitl16-pretrain-lvd1689m`, behind a license gate) and BiRefNet above | MIT for TRELLIS.2-4B and TRELLIS-image-large (Copyright (c) Microsoft Corporation); [DINOv3 License](https://ai.meta.com/resources/models-and-libraries/dinov3-license/) (Meta) for DINOv3 | DINOv3: commercial use allowed; no use for military, warfare or weapons purposes, nor against export controls or sanctions; a copy of its license with any redistribution (it downloads with its `LICENSE.md`). TRELLIS.2 asks for RMBG-2.0 to cut the background (non-commercial): BiRefNet is used instead. Read at their source on 2 December 2026. |
| Maquette 3D (not offered by the application yet, 0.6.535) — the Layout to Render IC-LoRA of `Lightricks/LTX-2.5-22b-IC-LoRA-Layout-To-Render` (`ltx-2.5-22b-ic-lora-layout-to-render-1.0.safetensors`, behind a license gate), and the depth of Depth Anything V2 Small of `depth-anything/Depth-Anything-V2-Small-hf`, with the files of LTX 2.5 above | [LTX-2.x Community License Agreement](https://github.com/Lightricks/LTX-2/blob/main/LICENSE-2_x) for the IC-LoRA; Apache-2.0 for Depth Anything V2 Small | The IC-LoRA has the limits of LTX 2.5 above. Read at their source on 30 November and 1 December 2026. |
| Text encoders and VAE used by the models above: Gemma 4 12B (LTX 2.5), Qwen3-VL-4B and the Qwen-Image VAE (Krea 2; the VAE also for Qwen-Image-Edit), Qwen3-VL-32B (MiniMax H3) | Apache-2.0 | They come inside the repositories of their models. |
| Tokenizers — `Qwen/Qwen2.5-7B-Instruct`, `openai/clip-vit-large-patch14` | Apache-2.0; MIT (license of `openai/CLIP`) | The model page of the CLIP tokenizer declares no license. |

The acceptable use policies that the LTX and Krea licenses refer to are part of them and are not summarised here. The chat model is the user's choice and keeps the license of its publisher.

The two sound models chosen for Axolithe's own engine allow commercial use without a revenue or usage cap: [ACE-Step 1.5 XL](https://huggingface.co/ACE-Step/acestep-v15-xl-sft-diffusers) (music, MIT) and [MOSS-SoundEffect v2](https://huggingface.co/OpenMOSS-Team/MOSS-SoundEffect-v2.0) (sound effects, Apache-2.0, with a Qwen3-1.7B text encoder under Apache-2.0).
