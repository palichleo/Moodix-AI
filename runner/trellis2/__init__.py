"""TRELLIS.2 in the engine of Axolithe: the networks and steps of TRELLIS.2-4B that turn an image into a mesh and a
volume of colours, in PyTorch alone.

Most files here are taken from TRELLIS.2 (https://github.com/microsoft/TRELLIS.2, commit 75fbf01, Copyright (c)
Microsoft Corporation, MIT License: LICENSE), the extraction of the mesh from O-Voxel inside it (o-voxel/, the same
copyright and licence). The head of each file says where it comes from and what was changed. dinov3.py is written
for Axolithe after the description of DINOv3 ViT-L/16 in transformers (Apache License 2.0); no line of
facebookresearch/dinov3 is in it. The CUDA extensions TRELLIS.2 calls (FlexGEMM, CuMesh, O-Voxel, flash-attn) are
replaced by plain PyTorch: runner/trellis/submconv.py finds the neighbours of the convolutions, runner/trellis/sdpa.py
does the attention, mesh.py extracts the mesh and reads the volume of colours.

Only PyTorch, numpy, PIL, safetensors and accelerate are used: what the engine has already.
"""
