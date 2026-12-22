"""BiRefNet: the mask of the object of a picture, whatever its background, for the cutout before TRELLIS.

Written after BiRefNet (MIT, Copyright (c) 2024 ZhengPeng); see THIRD_PARTY_NOTICES.md. The model code is the one
published with the weights (`birefnet.py` of ZhengPeng7/BiRefNet and ZhengPeng7/BiRefNet_lite on Hugging Face), with
its Swin Transformer backbone (MIT, Copyright (c) 2021 Microsoft). Its published configuration is the one kept:
the picture read at two scales and concatenated (`mul_scl_ipt='cat'`), three context features (`cxt_num=3`), the
squeeze block `BasicDecBlk_x1`, deformable ASPP in every decoder block, the patches of the picture given to each
step of the decoder (`dec_ipt`, `dec_ipt_split`), BatchNorm everywhere (its `batch_size` is 4) and the gradient
attention of `out_ref`, which acts at inference too.

Left out: the other backbones (VGG, ResNet, PVT), the refiners and every training branch (the multi-scale
supervision, the gradient predictions and their Laplacian labels, the class head); the convolutions they train
are still built, unused, so that the published file loads strictly. timm, einops and kornia are not needed: stochastic
depth and dropout are identities at inference, the weight initialisation is replaced by the file, einops'
rearrange is a view and a permute. The attention is the published file's own (its `SDPA_enabled` is False).

The layout (Swin-L of BiRefNet, Swin-T of BiRefNet_lite: width, depths, heads, window) is read from the weights.
"""

import math
import re

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torchvision.ops import deform_conv2d

# What the networks were trained at; any multiple of GRID is read.
SIDE = 1024
# The patches of the picture given to the first step of the decoder are GRID × GRID: a side must be a multiple of it.
GRID = 32
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)


def _resized(x, size):
    return F.interpolate(x, size=size, mode='bilinear', align_corners=True)


# -- Swin Transformer ----------------------------------------------------------------------------------------------


def window_partition(x, window):
    """(B, H, W, C) → (B · windows, window, window, C)."""
    batch, height, width, channels = x.shape
    x = x.view(batch, height // window, window, width // window, window, channels)
    return x.permute(0, 1, 3, 2, 4, 5).contiguous().view(-1, window, window, channels)


def window_reverse(windows, window, height, width):
    batch = windows.shape[0] // ((height // window) * (width // window))
    x = windows.view(batch, height // window, width // window, window, window, -1)
    return x.permute(0, 1, 3, 2, 4, 5).contiguous().view(batch, height, width, -1)


def relative_position_index(window):
    """The index in the bias table of each pair of tokens of a window, as Swin builds it."""
    coords = torch.stack(torch.meshgrid(torch.arange(window), torch.arange(window), indexing='ij')).flatten(1)
    relative = (coords[:, :, None] - coords[:, None, :]).permute(1, 2, 0).contiguous()
    relative[:, :, 0] += window - 1
    relative[:, :, 1] += window - 1
    relative[:, :, 0] *= 2 * window - 1
    return relative.sum(-1)


def shift_mask(height, width, window, shift, device, dtype):
    """The additive mask (windows, N, N) of the shifted windows: -100 between tokens of regions that the cyclic shift
    brought together, 0 elsewhere. Built on the padded size, as Swin does."""
    padded_h, padded_w = -(-height // window) * window, -(-width // window) * window
    regions = torch.zeros((1, padded_h, padded_w, 1), device=device)
    slices = (slice(0, -window), slice(-window, -shift), slice(-shift, None))
    count = 0
    for h in slices:
        for w in slices:
            regions[:, h, w, :] = count
            count += 1
    regions = window_partition(regions, window).view(-1, window * window)
    mask = regions.unsqueeze(1) - regions.unsqueeze(2)
    return mask.masked_fill(mask != 0, -100.0).masked_fill(mask == 0, 0.0).to(dtype)


class Mlp(nn.Module):
    def __init__(self, dim, hidden):
        super().__init__()
        self.fc1 = nn.Linear(dim, hidden)
        self.fc2 = nn.Linear(hidden, dim)

    def forward(self, x):
        return self.fc2(F.gelu(self.fc1(x)))


class WindowAttention(nn.Module):
    def __init__(self, dim, window, heads):
        super().__init__()
        self.window = window
        self.heads = heads
        self.scale = (dim // heads) ** -0.5
        self.relative_position_bias_table = nn.Parameter(torch.zeros((2 * window - 1) ** 2, heads))
        # The file holds it too: a persistent buffer, so that the load is strict.
        self.register_buffer('relative_position_index', relative_position_index(window))
        self.qkv = nn.Linear(dim, dim * 3)
        self.proj = nn.Linear(dim, dim)

    def forward(self, x, mask=None):
        batch, tokens, channels = x.shape
        qkv = self.qkv(x).reshape(batch, tokens, 3, self.heads, channels // self.heads).permute(2, 0, 3, 1, 4)
        q, k, v = qkv[0], qkv[1], qkv[2]
        attn = (q * self.scale) @ k.transpose(-2, -1)
        bias = self.relative_position_bias_table[self.relative_position_index.view(-1)].view(tokens, tokens, -1)
        attn = attn + bias.permute(2, 0, 1).contiguous().unsqueeze(0)
        if mask is not None:
            windows = mask.shape[0]
            attn = attn.view(batch // windows, windows, self.heads, tokens, tokens) + mask.unsqueeze(1).unsqueeze(0)
            attn = attn.view(-1, self.heads, tokens, tokens)
        attn = attn.softmax(dim=-1)
        return self.proj((attn @ v).transpose(1, 2).reshape(batch, tokens, channels))


class SwinBlock(nn.Module):
    def __init__(self, dim, heads, window, shift):
        super().__init__()
        self.window = window
        self.shift = shift
        self.norm1 = nn.LayerNorm(dim)
        self.attn = WindowAttention(dim, window, heads)
        self.norm2 = nn.LayerNorm(dim)
        self.mlp = Mlp(dim, dim * 4)

    def forward(self, x, height, width, mask):
        batch, _, channels = x.shape
        window = self.window
        shortcut = x
        x = self.norm1(x).view(batch, height, width, channels)
        # Padded after the norm, with zeros, at the right and the bottom; the padding is not masked out of the
        # attention (Swin as published).
        right, bottom = -width % window, -height % window
        x = F.pad(x, (0, 0, 0, right, 0, bottom))
        padded_h, padded_w = x.shape[1:3]
        if self.shift:
            x = torch.roll(x, shifts=(-self.shift, -self.shift), dims=(1, 2))
        windows = window_partition(x, window).view(-1, window * window, channels)
        windows = self.attn(windows, mask if self.shift else None).view(-1, window, window, channels)
        x = window_reverse(windows, window, padded_h, padded_w)
        if self.shift:
            x = torch.roll(x, shifts=(self.shift, self.shift), dims=(1, 2))
        if right or bottom:
            x = x[:, :height, :width, :].contiguous()
        x = shortcut + x.view(batch, height * width, channels)
        return x + self.mlp(self.norm2(x))


class PatchMerging(nn.Module):
    def __init__(self, dim):
        super().__init__()
        self.reduction = nn.Linear(4 * dim, 2 * dim, bias=False)
        self.norm = nn.LayerNorm(4 * dim)

    def forward(self, x, height, width):
        batch, _, channels = x.shape
        x = x.view(batch, height, width, channels)
        if height % 2 or width % 2:
            x = F.pad(x, (0, 0, 0, width % 2, 0, height % 2))
        # The order of Swin: (0, 0), (1, 0), (0, 1), (1, 1).
        x = torch.cat((x[:, 0::2, 0::2], x[:, 1::2, 0::2], x[:, 0::2, 1::2], x[:, 1::2, 1::2]), -1)
        return self.reduction(self.norm(x.view(batch, -1, 4 * channels)))


class SwinStage(nn.Module):
    def __init__(self, dim, depth, heads, window, merge):
        super().__init__()
        self.window = window
        self.shift = window // 2
        # Every second block attends in windows shifted by half a window.
        self.blocks = nn.ModuleList(SwinBlock(dim, heads, window, self.shift if i % 2 else 0) for i in range(depth))
        self.downsample = PatchMerging(dim) if merge else None

    def forward(self, x, height, width):
        mask = shift_mask(height, width, self.window, self.shift, x.device, x.dtype)
        for block in self.blocks:
            x = block(x, height, width, mask)
        if self.downsample is None:
            return x, x, height, width
        return x, self.downsample(x, height, width), (height + 1) // 2, (width + 1) // 2


class PatchEmbed(nn.Module):
    def __init__(self, dim):
        super().__init__()
        self.dim = dim
        self.proj = nn.Conv2d(3, dim, 4, 4)
        self.norm = nn.LayerNorm(dim)

    def forward(self, x):
        height, width = x.shape[-2:]
        if width % 4:
            x = F.pad(x, (0, 4 - width % 4))
        if height % 4:
            x = F.pad(x, (0, 0, 0, 4 - height % 4))
        x = self.proj(x)
        rows, columns = x.shape[-2:]
        x = self.norm(x.flatten(2).transpose(1, 2))
        return x.transpose(1, 2).reshape(-1, self.dim, rows, columns)


class SwinTransformer(nn.Module):
    """Swin v1 as BiRefNet builds it: no absolute positions, a LayerNorm after the patches and on each output."""

    def __init__(self, embed_dim, depths, heads, window):
        super().__init__()
        self.widths = [embed_dim * 2**i for i in range(len(depths))]
        self.patch_embed = PatchEmbed(embed_dim)
        self.layers = nn.ModuleList(
            SwinStage(self.widths[i], depths[i], heads[i], window, i < len(depths) - 1) for i in range(len(depths))
        )
        for i, width in enumerate(self.widths):
            self.add_module(f'norm{i}', nn.LayerNorm(width))

    def forward(self, x):
        x = self.patch_embed(x)
        height, width = x.shape[-2:]
        x = x.flatten(2).transpose(1, 2)
        outputs = []
        for i, layer in enumerate(self.layers):
            out, x, next_h, next_w = layer(x, height, width)
            out = getattr(self, f'norm{i}')(out)
            outputs.append(out.view(-1, height, width, self.widths[i]).permute(0, 3, 1, 2).contiguous())
            height, width = next_h, next_w
        return outputs


# -- Decoder -------------------------------------------------------------------------------------------------------


class DeformableConv2d(nn.Module):
    def __init__(self, inputs, outputs, kernel, padding):
        super().__init__()
        self.padding = padding
        self.offset_conv = nn.Conv2d(inputs, 2 * kernel * kernel, kernel, 1, padding)
        self.modulator_conv = nn.Conv2d(inputs, kernel * kernel, kernel, 1, padding)
        self.regular_conv = nn.Conv2d(inputs, outputs, kernel, 1, padding, bias=False)

    def forward(self, x):
        offset = self.offset_conv(x)
        modulator = 2.0 * torch.sigmoid(self.modulator_conv(x))
        return deform_conv2d(x, offset, self.regular_conv.weight, None, padding=self.padding, mask=modulator)


class DeformableBranch(nn.Module):
    def __init__(self, inputs, outputs, kernel):
        super().__init__()
        self.atrous_conv = DeformableConv2d(inputs, outputs, kernel, kernel // 2)
        self.bn = nn.BatchNorm2d(outputs)

    def forward(self, x):
        return F.relu(self.bn(self.atrous_conv(x)))


class ASPPDeformable(nn.Module):
    def __init__(self, channels, inner=256, kernels=(1, 3, 7)):
        super().__init__()
        self.aspp1 = DeformableBranch(channels, inner, 1)
        self.aspp_deforms = nn.ModuleList(DeformableBranch(channels, inner, kernel) for kernel in kernels)
        self.global_avg_pool = nn.Sequential(
            nn.AdaptiveAvgPool2d((1, 1)), nn.Conv2d(channels, inner, 1, bias=False), nn.BatchNorm2d(inner), nn.ReLU()
        )
        self.conv1 = nn.Conv2d(inner * (2 + len(kernels)), channels, 1, bias=False)
        self.bn1 = nn.BatchNorm2d(channels)

    def forward(self, x):
        first = self.aspp1(x)
        pooled = _resized(self.global_avg_pool(x), first.shape[2:])
        x = torch.cat((first, *(branch(x) for branch in self.aspp_deforms), pooled), dim=1)
        return F.relu(self.bn1(self.conv1(x)))


class BasicDecBlk(nn.Module):
    def __init__(self, inputs, outputs, inner=64):
        super().__init__()
        self.conv_in = nn.Conv2d(inputs, inner, 3, 1, 1)
        self.bn_in = nn.BatchNorm2d(inner)
        self.dec_att = ASPPDeformable(inner)
        self.conv_out = nn.Conv2d(inner, outputs, 3, 1, 1)
        self.bn_out = nn.BatchNorm2d(outputs)

    def forward(self, x):
        x = F.relu(self.bn_in(self.conv_in(x)))
        return self.bn_out(self.conv_out(self.dec_att(x)))


class BasicLatBlk(nn.Module):
    def __init__(self, inputs, outputs):
        super().__init__()
        self.conv = nn.Conv2d(inputs, outputs, 1, 1, 0)

    def forward(self, x):
        return self.conv(x)


class SimpleConvs(nn.Module):
    """Two convolutions, no activation between them (as published)."""

    def __init__(self, inputs, outputs, inner=64):
        super().__init__()
        self.conv1 = nn.Conv2d(inputs, inner, 3, 1, 1)
        self.conv_out = nn.Conv2d(inner, outputs, 3, 1, 1)

    def forward(self, x):
        return self.conv_out(self.conv1(x))


def image2patches(image, ref):
    """einops' 'b c (hg h) (wg w) -> b (c hg wg) h w', the grid being how many times `ref` fits in the picture."""
    batch, channels, height, width = image.shape
    rows, columns = ref.shape[-2:]
    grid_h, grid_w = height // rows, width // columns
    if grid_h * rows != height or grid_w * columns != width:
        raise ValueError(f'A picture of {height} × {width} does not split into patches of {rows} × {columns}')
    patches = image.view(batch, channels, grid_h, rows, grid_w, columns).permute(0, 1, 2, 4, 3, 5)
    return patches.reshape(batch, channels * grid_h * grid_w, rows, columns)


def gradient_convs(channels):
    return nn.Sequential(nn.Conv2d(channels, 16, 3, 1, 1), nn.BatchNorm2d(16), nn.ReLU())


def head():
    return nn.Sequential(nn.Conv2d(16, 1, 1, 1, 0))


class Decoder(nn.Module):
    def __init__(self, channels):
        super().__init__()
        c0, c1, c2, c3 = channels
        # The patches of the picture: 32 × 32, 16 × 16, 8 × 8, 4 × 4, then the picture itself (`dec_ipt_split`).
        self.ipt_blk5 = SimpleConvs(2**10 * 3, c0 // 8)
        self.ipt_blk4 = SimpleConvs(2**8 * 3, c0 // 8)
        self.ipt_blk3 = SimpleConvs(2**6 * 3, c1 // 8)
        self.ipt_blk2 = SimpleConvs(2**4 * 3, c2 // 8)
        self.ipt_blk1 = SimpleConvs(2**0 * 3, c3 // 8)
        self.decoder_block4 = BasicDecBlk(c0 + c0 // 8, c1)
        self.decoder_block3 = BasicDecBlk(c1 + c0 // 8, c2)
        self.decoder_block2 = BasicDecBlk(c2 + c1 // 8, c3)
        self.decoder_block1 = BasicDecBlk(c3 + c2 // 8, c3 // 2)
        self.conv_out1 = nn.Sequential(nn.Conv2d(c3 // 2 + c3 // 8, 1, 1, 1, 0))
        self.lateral_block4 = BasicLatBlk(c1, c1)
        self.lateral_block3 = BasicLatBlk(c2, c2)
        self.lateral_block2 = BasicLatBlk(c3, c3)
        # Trained alongside and never read at inference (multi-scale supervision, gradient predictions); in the file.
        self.conv_ms_spvn_4 = nn.Conv2d(c1, 1, 1, 1, 0)
        self.conv_ms_spvn_3 = nn.Conv2d(c2, 1, 1, 1, 0)
        self.conv_ms_spvn_2 = nn.Conv2d(c3, 1, 1, 1, 0)
        self.gdt_convs_4 = gradient_convs(c1)
        self.gdt_convs_3 = gradient_convs(c2)
        self.gdt_convs_2 = gradient_convs(c3)
        self.gdt_convs_pred_4, self.gdt_convs_pred_3, self.gdt_convs_pred_2 = head(), head(), head()
        self.gdt_convs_attn_4, self.gdt_convs_attn_3, self.gdt_convs_attn_2 = head(), head(), head()

    @staticmethod
    def patches(x, ref, block):
        # The published code resizes the patches to the size they already have: a plain copy, kept as written.
        return block(_resized(image2patches(x, ref), ref.shape[2:]))

    @staticmethod
    def attended(p, convs, attn):
        """The gradient attention of `out_ref`: applied at inference too."""
        return p * attn(convs(p)).sigmoid()

    def forward(self, x, x1, x2, x3, x4):
        x4 = torch.cat((x4, self.patches(x, x4, self.ipt_blk5)), 1)
        p4 = self.attended(self.decoder_block4(x4), self.gdt_convs_4, self.gdt_convs_attn_4)
        p3 = _resized(p4, x3.shape[2:]) + self.lateral_block4(x3)
        p3 = torch.cat((p3, self.patches(x, p3, self.ipt_blk4)), 1)
        p3 = self.attended(self.decoder_block3(p3), self.gdt_convs_3, self.gdt_convs_attn_3)
        p2 = _resized(p3, x2.shape[2:]) + self.lateral_block3(x2)
        p2 = torch.cat((p2, self.patches(x, p2, self.ipt_blk3)), 1)
        p2 = self.attended(self.decoder_block2(p2), self.gdt_convs_2, self.gdt_convs_attn_2)
        p1 = _resized(p2, x1.shape[2:]) + self.lateral_block2(x1)
        p1 = torch.cat((p1, self.patches(x, p1, self.ipt_blk2)), 1)
        p1 = _resized(self.decoder_block1(p1), x.shape[2:])
        p1 = torch.cat((p1, self.patches(x, p1, self.ipt_blk1)), 1)
        return self.conv_out1(p1)


# -- The network ---------------------------------------------------------------------------------------------------


class BiRefNet(nn.Module):
    def __init__(self, embed_dim, depths, heads, window):
        super().__init__()
        self.bb = SwinTransformer(embed_dim, depths, heads, window)
        # The four outputs of the backbone, deepest first, doubled by the second scale.
        channels = [2 * width for width in reversed(self.bb.widths)]
        context = sum(channels[1:])
        self.squeeze_module = nn.Sequential(BasicDecBlk(channels[0] + context, channels[0]))
        self.decoder = Decoder(channels)

    def encode(self, x):
        height, width = x.shape[-2:]
        full = self.bb(x)
        half = self.bb(_resized(x, (height // 2, width // 2)))
        x1, x2, x3, x4 = (torch.cat((f, _resized(h, f.shape[2:])), dim=1) for f, h in zip(full, half))
        size = x4.shape[2:]
        x4 = torch.cat((_resized(x1, size), _resized(x2, size), _resized(x3, size), x4), dim=1)
        return x1, x2, x3, x4

    def forward(self, x):
        """(B, 3, S, S) normalised picture, S a multiple of GRID → the logits (B, 1, S, S) of the object."""
        x1, x2, x3, x4 = self.encode(x)
        return self.decoder(x, x1, x2, x3, self.squeeze_module(x4))


def layout(shapes):
    """The constructor arguments of BiRefNet for the weights of these {key: shape}, or ValueError."""
    try:
        embed_dim = shapes['bb.patch_embed.proj.weight'][0]
        stages = 1 + max(int(m.group(1)) for key in shapes if (m := re.match(r'bb\.layers\.(\d+)\.', key)))
        depths = [
            1 + max(int(m.group(1)) for key in shapes if (m := re.match(rf'bb\.layers\.{i}\.blocks\.(\d+)\.', key)))
            for i in range(stages)
        ]
        tables = [shapes[f'bb.layers.{i}.blocks.0.attn.relative_position_bias_table'] for i in range(stages)]
    except (KeyError, ValueError):
        raise ValueError('Not a BiRefNet checkpoint') from None
    side = math.isqrt(tables[0][0])
    if stages != 4 or side * side != tables[0][0] or side % 2 == 0 or any(t[0] != tables[0][0] for t in tables):
        raise ValueError('Not a BiRefNet checkpoint')
    return dict(embed_dim=embed_dim, depths=depths, heads=[t[1] for t in tables], window=(side + 1) // 2)


def load(path, device, dtype=None):
    """The network of a BiRefNet safetensors file, in eval mode on `device` (half on a card, single otherwise)."""
    from runner.models.precision import read_file

    weights = read_file(path)
    arguments = layout({key: tuple(value.shape) for key, value in weights.items()})
    with torch.device('meta'):
        model = BiRefNet(**arguments)
    model.load_state_dict(weights, strict=True, assign=True)
    device = torch.device(device)
    if dtype is None:
        dtype = torch.float16 if device.type == 'cuda' else torch.float32
    return model.eval().to(device, dtype)


@torch.inference_mode()
def matte(model, image, side=SIDE):
    """A PIL image → its mask, a PIL 'L' image of its size: 0 for the background, 255 for the object."""
    from PIL import Image

    from runner.models.precision import in_half

    if side <= 0 or side % GRID:
        raise ValueError(f'BiRefNet reads a side that is a multiple of {GRID}, not {side}')
    parameter = next(model.parameters())
    picture = image.convert('RGB').resize((side, side), Image.Resampling.BILINEAR)
    x = torch.from_numpy(np.asarray(picture, dtype=np.float32) / 255).permute(2, 0, 1)
    x = (x - torch.tensor(MEAN)[:, None, None]) / torch.tensor(STD)[:, None, None]
    x = x[None].to(parameter.device)
    found = in_half(model, lambda: model(x.to(next(model.parameters()).dtype))[0, 0].float()).sigmoid()
    mask = (found * 255).round().clamp(0, 255).to(torch.uint8).cpu().numpy()
    return Image.fromarray(mask, 'L').resize(image.size, Image.Resampling.BILINEAR)
