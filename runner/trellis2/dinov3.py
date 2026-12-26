# Written for Axolithe (2/12/2026) after the DINOv3 ViT of transformers (https://github.com/huggingface/transformers,
# version 5.17.0: src/transformers/models/dinov3_vit/modeling_dinov3_vit.py), Copyright 2025 Meta AI and The
# HuggingFace Inc. team, Apache License 2.0: see runner/trellis/LICENSE-Apache-2.0.txt. Changed from it: the
# ViT-L/16 of facebook/dinov3-vitl16-pretrain-lvd1689m alone, in inference (no gated MLP, no backbone, no masked
# tokens, no drop path, no augmentation of the positions, no output records), its attention through runner/
# trellis/sdpa.py; the weights are read from its model.safetensors as they are, under the same names. What it
# returns is what TRELLIS.2 reads of it (trellis2/modules/image_feature_extractor.py, DinoV3FeatureExtractor, commit
# 75fbf01; Copyright (c) Microsoft Corporation, MIT License: see runner/trellis2/LICENSE): every token after the
# last layer, layer-normalised without the model's own final norm. No line of facebookresearch/dinov3 is here.
"""DINOv3 ViT-L/16: the features TRELLIS.2 reads an image through."""

import json
import math
import os

import torch
import torch.nn as nn
import torch.nn.functional as F

from runner.trellis import sdpa

# The tensors of model.safetensors the features do not read: the token of masked patches (training) and the final
# norm (TRELLIS.2 normalises the tokens without it).
UNUSED = ('embeddings.mask_token', 'norm.bias', 'norm.weight')


def patch_rope(height, width, inv_freq, device):
    """cos and sin [height · width, head_dim] of a grid of patches: each patch's centre in [-1, 1] (rows, then
    columns), its angles 2π · centre · inv_freq along each axis, the whole repeated twice."""
    coords_h = torch.arange(0.5, height, dtype=torch.float32, device=device) / height
    coords_w = torch.arange(0.5, width, dtype=torch.float32, device=device) / width
    coords = torch.stack(torch.meshgrid(coords_h, coords_w, indexing='ij'), dim=-1).flatten(0, 1)
    coords = 2.0 * coords - 1.0
    angles = 2 * math.pi * coords[:, :, None] * inv_freq[None, None, :]
    angles = angles.flatten(1, 2).tile(2)
    return torch.cos(angles), torch.sin(angles)


def rotate_half(x):
    x1 = x[..., :x.shape[-1] // 2]
    x2 = x[..., x.shape[-1] // 2:]
    return torch.cat((-x2, x1), dim=-1)


def turn_patches(x, cos, sin):
    """x [B, H, L, D] with its patch tokens (the last cos.shape[0]) turned; the class and register tokens before
    them are left as they are."""
    patches = cos.shape[-2]
    prefix, rest = x.split((x.shape[-2] - patches, patches), dim=-2)
    rest = (rest * cos) + (rotate_half(rest) * sin)
    return torch.cat((prefix, rest), dim=-2)


class Embeddings(nn.Module):
    def __init__(self, hidden, registers, patch, channels):
        super().__init__()
        self.cls_token = nn.Parameter(torch.empty(1, 1, hidden))
        self.register_tokens = nn.Parameter(torch.empty(1, registers, hidden))
        self.patch_embeddings = nn.Conv2d(channels, hidden, kernel_size=patch, stride=patch)

    def forward(self, pixels):
        """pixels [B, 3, H, W] → the class token, the registers, then the patches row after row
        [B, 1 + R + HW/p², C]."""
        batch = pixels.shape[0]
        patches = self.patch_embeddings(pixels).flatten(2).transpose(1, 2)
        return torch.cat([self.cls_token.expand(batch, -1, -1), self.register_tokens.expand(batch, -1, -1),
                          patches], dim=1)


class Attention(nn.Module):
    def __init__(self, hidden, heads, query_bias=True, key_bias=False, value_bias=True, proj_bias=True):
        super().__init__()
        self.heads = heads
        self.head_dim = hidden // heads
        self.k_proj = nn.Linear(hidden, hidden, bias=key_bias)
        self.v_proj = nn.Linear(hidden, hidden, bias=value_bias)
        self.q_proj = nn.Linear(hidden, hidden, bias=query_bias)
        self.o_proj = nn.Linear(hidden, hidden, bias=proj_bias)

    def forward(self, x, cos, sin):
        B, L, _ = x.shape
        q = self.q_proj(x).view(B, L, self.heads, self.head_dim).transpose(1, 2)
        k = self.k_proj(x).view(B, L, self.heads, self.head_dim).transpose(1, 2)
        v = self.v_proj(x).view(B, L, self.heads, self.head_dim)
        q, k = turn_patches(q, cos, sin), turn_patches(k, cos, sin)
        # (sdpa.attention lays its [B, L, H, D] operands back to [B, H, L, D]: the tensors transformers gives it)
        out = sdpa.attention(q.transpose(1, 2), k.transpose(1, 2), v)
        return self.o_proj(out.reshape(B, L, -1))


class LayerScale(nn.Module):
    def __init__(self, hidden):
        super().__init__()
        self.lambda1 = nn.Parameter(torch.empty(hidden))

    def forward(self, x):
        return x * self.lambda1


class MLP(nn.Module):
    def __init__(self, hidden, intermediate, bias=True):
        super().__init__()
        self.up_proj = nn.Linear(hidden, intermediate, bias=bias)
        self.down_proj = nn.Linear(intermediate, hidden, bias=bias)

    def forward(self, x):
        return self.down_proj(F.gelu(self.up_proj(x)))


class Layer(nn.Module):
    def __init__(self, config):
        super().__init__()
        hidden, eps = config['hidden_size'], config['layer_norm_eps']
        self.norm1 = nn.LayerNorm(hidden, eps=eps)
        self.attention = Attention(hidden, config['num_attention_heads'], config['query_bias'], config['key_bias'],
                                   config['value_bias'], config['proj_bias'])
        self.layer_scale1 = LayerScale(hidden)
        self.norm2 = nn.LayerNorm(hidden, eps=eps)
        self.mlp = MLP(hidden, config['intermediate_size'], config['mlp_bias'])
        self.layer_scale2 = LayerScale(hidden)

    def forward(self, x, cos, sin):
        x = self.layer_scale1(self.attention(self.norm1(x), cos, sin)) + x
        x = self.layer_scale2(self.mlp(self.norm2(x))) + x
        return x


# What this ViT is written for; any other value of these in config.json is refused.
WRITTEN = dict(model_type='dinov3_vit', hidden_act='gelu', use_gated_mlp=False, num_channels=3)


class DINOv3ViT(nn.Module):
    """The DINOv3 ViT of a config.json of transformers (ViT-L/16 with 4 registers for TRELLIS.2)."""

    def __init__(self, config):
        super().__init__()
        for key, value in WRITTEN.items():
            if config.get(key, value) != value:
                raise ValueError(f'DINOv3 is written here with {key} = {value!r}, not {config[key]!r}')
        hidden, heads = config['hidden_size'], config['num_attention_heads']
        self.patch_size = config['patch_size']
        self.embeddings = Embeddings(hidden, config['num_register_tokens'], self.patch_size, 3)
        self.layer = nn.ModuleList([Layer(config) for _ in range(config['num_hidden_layers'])])
        # (made on the processor even when the network is built without memory, then moved with the weights)
        head_dim = hidden // heads
        inv_freq = 1 / config['rope_theta'] ** torch.arange(0, 1, 4 / head_dim, dtype=torch.float32, device='cpu')
        self.register_buffer('inv_freq', inv_freq, persistent=False)

    @torch.no_grad()
    def features(self, pixels):
        """pixels [B, 3, H, W], normalised → every token after the last layer, layer-normalised without affine
        [B, 1 + 4 + (H / 16) · (W / 16), 1024] (TRELLIS.2's DinoV3FeatureExtractor.extract_features)."""
        pixels = pixels.to(self.embeddings.patch_embeddings.weight.dtype)
        hidden = self.embeddings(pixels)
        cos, sin = patch_rope(pixels.shape[2] // self.patch_size, pixels.shape[3] // self.patch_size, self.inv_freq,
                              pixels.device)
        cos, sin = cos.to(pixels.dtype), sin.to(pixels.dtype)
        for layer in self.layer:
            hidden = layer(hidden, cos, sin)
        return F.layer_norm(hidden, hidden.shape[-1:])


def build(config):
    """The ViT of `config` (a dict of config.json) without memory: meta weights, its buffer on the processor."""
    from accelerate import init_empty_weights

    with init_empty_weights(include_buffers=True):
        return DINOv3ViT(config)


def load(config_path, weights, device):
    """DINOv3 of `config_path` (config.json) with the weights `weights` (model.safetensors: its path, or a store
    already open, runner.models.residency's or anything with keys() and get_tensor()), laid on `device` in
    float32 (the type of the file, which TRELLIS.2 keeps)."""
    if isinstance(weights, (str, os.PathLike)):
        from runner.models.residency import open_store

        with open_store(str(weights)) as store:
            return load(config_path, store, device)
    with open(config_path, encoding='utf-8') as file:
        config = json.load(file)
    network = build(config)
    # (before the weights are given: under torch.inference_mode they may not be made to ask for gradients)
    network.requires_grad_(False)
    expected = network.state_dict(keep_vars=True)
    keys = set(weights.keys())
    if keys != set(expected) | set(UNUSED):
        missing = sorted((set(expected) | set(UNUSED)) - keys)
        extra = sorted(keys - set(expected) - set(UNUSED))
        raise ValueError(f'Unexpected DINOv3 weights: missing {missing[:3]}, extra {extra[:3]}')
    state = {}
    for name, meta in expected.items():
        tensor = weights.get_tensor(name)
        if tuple(tensor.shape) != tuple(meta.shape):
            raise ValueError(f'DINOv3 weight {name} has the shape {tuple(tensor.shape)}, not {tuple(meta.shape)}')
        # (a copy even on the processor: the network must not lean on the memory of the store, gone once closed)
        state[name] = tensor.to(device=device, dtype=meta.dtype, non_blocking=True, copy=True)
    network.load_state_dict(state, strict=True, assign=True)
    device = torch.device(device)
    network.inv_freq = network.inv_freq.to(device)
    if device.type != 'meta':
        left = [name for name, t in network.state_dict(keep_vars=True).items() if t.is_meta]
        if left or network.inv_freq.is_meta:
            raise RuntimeError(f'DINOv3 tensors left without values: {(left or ["inv_freq"])[:3]}')
    if device.type == 'cuda':
        # (the copies from pinned memory are asynchronous: done before the file can be let go)
        torch.cuda.synchronize()
    return network.eval()
