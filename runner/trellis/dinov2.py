# Copyright (c) Meta Platforms, Inc. and affiliates.
#
# This source code is licensed under the Apache License, Version 2.0
# found in the LICENSE file in the root directory of this source tree (runner/trellis/LICENSE-Apache-2.0.txt).
#
# Taken from DINOv2 (https://github.com/facebookresearch/dinov2, commit 7764ea0): dinov2/models/
# vision_transformer.py, dinov2/layers/{attention,block,mlp,layer_scale,patch_embed}.py and dinov2/hub/backbones.py.
# Changed for Axolithe (30/11/2026): the ViT-L/14 with 4 registers alone (what TRELLIS reads an image with), for
# images of 518 × 518 (no interpolation of the positions), in inference: no xformers, no nested tensors, no drop
# path, no masks, no weight initialisation, no chunked blocks; built without memory and laid on the card from
# the file (`load`); the files are put together.
"""DINOv2 ViT-L/14 with registers: the features TRELLIS reads an image through."""

from functools import partial

import torch
from torch import Tensor, nn

SIDE = 518


class Attention(nn.Module):
    def __init__(self, dim: int, num_heads: int = 8, qkv_bias: bool = False, proj_bias: bool = True) -> None:
        super().__init__()
        self.dim = dim
        self.num_heads = num_heads
        self.qkv = nn.Linear(dim, dim * 3, bias=qkv_bias)
        self.proj = nn.Linear(dim, dim, bias=proj_bias)

    def forward(self, x: Tensor) -> Tensor:
        B, N, C = x.shape
        qkv = self.qkv(x).reshape(B, N, 3, self.num_heads, C // self.num_heads)
        q, k, v = torch.unbind(qkv, 2)
        q, k, v = [t.transpose(1, 2) for t in [q, k, v]]
        x = nn.functional.scaled_dot_product_attention(q, k, v, attn_mask=None, dropout_p=0, is_causal=False)
        x = x.transpose(1, 2).contiguous().view(B, N, C)
        return self.proj(x)


class Mlp(nn.Module):
    def __init__(self, in_features: int, hidden_features: int, bias: bool = True) -> None:
        super().__init__()
        self.fc1 = nn.Linear(in_features, hidden_features, bias=bias)
        self.act = nn.GELU()
        self.fc2 = nn.Linear(hidden_features, in_features, bias=bias)

    def forward(self, x: Tensor) -> Tensor:
        return self.fc2(self.act(self.fc1(x)))


class LayerScale(nn.Module):
    def __init__(self, dim: int) -> None:
        super().__init__()
        self.gamma = nn.Parameter(torch.ones(dim))

    def forward(self, x: Tensor) -> Tensor:
        return x * self.gamma


class Block(nn.Module):
    def __init__(self, dim: int, num_heads: int, mlp_ratio: float = 4.0) -> None:
        super().__init__()
        norm_layer = partial(nn.LayerNorm, eps=1e-6)
        self.norm1 = norm_layer(dim)
        self.attn = Attention(dim, num_heads=num_heads, qkv_bias=True, proj_bias=True)
        self.ls1 = LayerScale(dim)
        self.norm2 = norm_layer(dim)
        self.mlp = Mlp(in_features=dim, hidden_features=int(dim * mlp_ratio), bias=True)
        self.ls2 = LayerScale(dim)

    def forward(self, x: Tensor) -> Tensor:
        x = x + self.ls1(self.attn(self.norm1(x)))
        x = x + self.ls2(self.mlp(self.norm2(x)))
        return x


class PatchEmbed(nn.Module):
    """2D image to patch embedding: (B,C,H,W) -> (B,N,D)"""

    def __init__(self, img_size: int, patch_size: int, in_chans: int, embed_dim: int) -> None:
        super().__init__()
        self.num_patches = (img_size // patch_size) ** 2
        self.proj = nn.Conv2d(in_chans, embed_dim, kernel_size=patch_size, stride=patch_size)

    def forward(self, x: Tensor) -> Tensor:
        x = self.proj(x)  # B C H W
        return x.flatten(2).transpose(1, 2)  # B HW C


class DinoVisionTransformer(nn.Module):
    """ViT-L/14 with registers (dinov2_vitl14_reg: img_size 518, patch 14, 4 registers, LayerScale)."""

    def __init__(self, img_size=SIDE, patch_size=14, in_chans=3, embed_dim=1024, depth=24, num_heads=16,
                 mlp_ratio=4.0, num_register_tokens=4):
        super().__init__()
        self.embed_dim = embed_dim
        self.patch_size = patch_size
        self.num_register_tokens = num_register_tokens
        self.patch_embed = PatchEmbed(img_size=img_size, patch_size=patch_size, in_chans=in_chans,
                                      embed_dim=embed_dim)
        num_patches = self.patch_embed.num_patches
        self.cls_token = nn.Parameter(torch.zeros(1, 1, embed_dim))
        self.pos_embed = nn.Parameter(torch.zeros(1, num_patches + 1, embed_dim))
        self.register_tokens = nn.Parameter(torch.zeros(1, num_register_tokens, embed_dim))
        self.blocks = nn.ModuleList([Block(embed_dim, num_heads, mlp_ratio) for _ in range(depth)])
        self.norm = nn.LayerNorm(embed_dim, eps=1e-6)
        self.mask_token = nn.Parameter(torch.zeros(1, embed_dim))

    def prepare_tokens(self, x):
        B, nc, w, h = x.shape
        if (w, h) != (SIDE, SIDE):
            raise ValueError(f'DINOv2 reads images of {SIDE} × {SIDE} here')
        x = self.patch_embed(x)
        x = torch.cat((self.cls_token.expand(x.shape[0], -1, -1), x), dim=1)
        # (at 518 × 518 the positions are those learned: DINOv2 interpolated them for other sizes only)
        x = x + self.pos_embed
        x = torch.cat((x[:, :1], self.register_tokens.expand(x.shape[0], -1, -1), x[:, 1:]), dim=1)
        return x

    def prenorm(self, x):
        """The tokens before the last norm (`x_prenorm` of DINOv2's forward_features): what TRELLIS reads."""
        x = self.prepare_tokens(x)
        for blk in self.blocks:
            x = blk(x)
        return x


def load(path, device):
    """DINOv2 ViT-L/14 reg4 with the weights of `path` (dinov2_vitl14_reg4_pretrain.pth), laid on `device`."""
    from accelerate import init_empty_weights

    # (a .pth of PyTorch: read as data only, mapped instead of read whole)
    state = torch.load(path, map_location='cpu', weights_only=True, mmap=True)
    with init_empty_weights(include_buffers=True):
        network = DinoVisionTransformer()
    # (before the weights are given: under torch.inference_mode they may not be made to ask for gradients)
    network.requires_grad_(False)
    expected = dict(network.named_parameters())
    if set(state) != set(expected):
        missing, extra = sorted(set(expected) - set(state)), sorted(set(state) - set(expected))
        raise ValueError(f'Unexpected DINOv2 weights: missing {missing[:3]}, extra {extra[:3]}')
    for name, meta in expected.items():
        if tuple(state[name].shape) != tuple(meta.shape):
            raise ValueError(f'DINOv2 weight {name} has the shape {tuple(state[name].shape)}')
    network.load_state_dict({name: tensor.to(device=device, dtype=torch.float32) for name, tensor in state.items()},
                            strict=True, assign=True)
    return network.eval()
