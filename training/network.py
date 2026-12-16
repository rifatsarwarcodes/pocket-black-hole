"""RoomSense: a depth and person network small enough to run as a handful of fragment shaders.

Every choice here is made for the WebGL2 engine in packages/roomsense:
  * channel counts are multiples of 4, because one RGBA texel holds four channels;
  * only 3x3 depthwise, 1x1 and one 3x3 stride-2 stem convolution, ReLU6, add and bilinear x2;
  * ReLU6 keeps activations inside the range where 16-bit floats are accurate.

Output, at half the input size: channel 0 is inverse depth (unknown scale), channel 1 is the
logit that the pixel belongs to a person.
"""

import torch
import torch.nn.functional as F
from torch import nn

WIDTHS = {"base": (16, 32, 64, 128, 192), "lite": (8, 16, 32, 64, 96)}
DEPTHS = (2, 3, 4, 3)


def conv(cin, cout, k=1, stride=1, groups=1):
    return nn.Sequential(
        nn.Conv2d(cin, cout, k, stride, k // 2, groups=groups, bias=False),
        nn.BatchNorm2d(cout),
    )


class Down(nn.Module):
    """Halve the resolution: depthwise stride 2, then mix channels."""

    def __init__(self, cin, cout):
        super().__init__()
        self.dw = conv(cin, cin, 3, 2, cin)
        self.pw = conv(cin, cout)

    def forward(self, x):
        return F.relu6(self.pw(F.relu6(self.dw(x))))


class Residual(nn.Module):
    """Expand, look around, contract, add."""

    def __init__(self, c):
        super().__init__()
        self.up = conv(c, 2 * c)
        self.dw = conv(2 * c, 2 * c, 3, 1, 2 * c)
        self.down = conv(2 * c, c)

    def forward(self, x):
        return x + self.down(F.relu6(self.dw(F.relu6(self.up(x)))))


class Context(nn.Module):
    """Tell every pixel what the whole picture looks like. Depth needs to know."""

    def __init__(self, c):
        super().__init__()
        self.mix = nn.Conv2d(c, c, 1)

    def forward(self, x):
        return x + self.mix(x.mean((2, 3), keepdim=True))


class Up(nn.Module):
    """Double the resolution, then add the matching encoder level."""

    def __init__(self, cin, cskip, cout):
        super().__init__()
        self.lateral = conv(cin, cout)
        self.skip = conv(cskip, cout)
        self.dw = conv(cout, cout, 3, 1, cout)
        self.pw = conv(cout, cout)

    def forward(self, x, skip):
        x = F.interpolate(self.lateral(x), scale_factor=2, mode="bilinear", align_corners=False)
        x = F.relu6(x + self.skip(skip))
        return F.relu6(self.pw(F.relu6(self.dw(x))))


class RoomSense(nn.Module):
    def __init__(self, size="base"):
        super().__init__()
        w = WIDTHS[size]
        self.size = size
        self.stem = conv(3, w[0], 3, 2)
        self.down = nn.ModuleList(Down(w[i], w[i + 1]) for i in range(4))
        self.body = nn.ModuleList(
            nn.Sequential(*(Residual(w[i + 1]) for _ in range(DEPTHS[i]))) for i in range(4)
        )
        self.context = Context(w[4])
        self.up = nn.ModuleList(Up(w[4 - i], w[3 - i], w[3 - i]) for i in range(4))
        self.head = nn.Conv2d(w[0], 2, 1)

    def forward(self, rgb):
        x = F.relu6(self.stem(rgb * 2 - 1))
        skips = [x]
        for down, body in zip(self.down, self.body):
            x = body(down(x))
            skips.append(x)
        x = self.context(x)
        for i, up in enumerate(self.up):
            x = up(x, skips[3 - i])
        return self.head(x)


def fold_batchnorm(model):
    """Merge every batch norm into the convolution before it. Same numbers, fewer shaders."""
    for module in model.modules():
        if isinstance(module, nn.Sequential) and len(module) == 2:
            if isinstance(module[0], nn.Conv2d) and isinstance(module[1], nn.BatchNorm2d):
                module[0] = nn.utils.fusion.fuse_conv_bn_eval(module[0], module[1])
                module[1] = nn.Identity()
    return model
