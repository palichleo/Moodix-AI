"""TRELLIS in the engine of Axolithe: the networks and steps of TRELLIS-image-large that turn an image into a mesh.

Most files here are taken from TRELLIS (https://github.com/microsoft/TRELLIS, commit 193e050, Copyright (c)
Microsoft Corporation, MIT License: LICENSE), FlexiCubes inside it (Copyright (c) 2025 NVIDIA CORPORATION &
AFFILIATES, Apache License 2.0: LICENSE-Apache-2.0.txt) and DINOv2 (https://github.com/facebookresearch/dinov2,
commit 7764ea0, Copyright (c) Meta Platforms, Inc. and affiliates, Apache License 2.0). The head of each file says
where it comes from and what was changed. Written for Axolithe (30/11/2026), with no line of those projects:
submconv.py (in place of spconv) and sdpa.py (in place of xformers and flash-attn).

Only PyTorch, numpy, PIL, safetensors and accelerate are used: what the engine has already.
"""
