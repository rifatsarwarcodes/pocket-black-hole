"""Record what PyTorch makes of the shipped weights, so the shader engine can be held to it.

uv run --with torch --with numpy --with pillow python training/reference.py

Run it again whenever the weights in apps/web/public/models change.
"""

import json
from pathlib import Path

import numpy as np
import torch
from PIL import Image

from network import RoomSense, fold_batchnorm

ROOT = Path(__file__).parent.parent
MODELS = ROOT / "apps/web/public/models"
FIXTURES = ROOT / "e2e/fixtures"
WIDTH, HEIGHT = 256, 160


def shipped(size):
    """The network with the weights the browser gets: folded, and rounded to 16-bit floats."""
    index = json.loads((MODELS / f"roomsense-{size}.json").read_text())
    blob = np.fromfile(MODELS / f"roomsense-{size}.bin", "<f2").astype(np.float32)
    model = fold_batchnorm(RoomSense(size).eval())
    values = {t["name"]: blob[t["offset"] : t["offset"] + int(np.prod(t["shape"]))].reshape(t["shape"]) for t in index["tensors"]}
    with torch.no_grad():
        for name, p in model.named_parameters():
            p.copy_(torch.from_numpy(values.pop(name.replace(".0.weight", ".weight").replace(".0.bias", ".bias"))))
    assert not values, f"weights nobody asked for: {list(values)}"
    return model


room = Image.open(ROOT / "apps/web/public/room/front.webp").convert("RGB")
height = room.width * HEIGHT // WIDTH
top = (room.height - height) // 2
room = room.crop((0, top, room.width, top + height)).resize((WIDTH, HEIGHT), Image.Resampling.BOX)
FIXTURES.mkdir(parents=True, exist_ok=True)
room.save(FIXTURES / "room.png")
picture = torch.from_numpy(np.asarray(room).copy()).permute(2, 0, 1)[None].float() / 255
for size in ("base", "lite"):
    with torch.no_grad():
        out = shipped(size)(picture)[0].permute(1, 2, 0).numpy()
    out.astype("<f4").tofile(FIXTURES / f"roomsense-{size}.f32")
    print(size, out.shape, "inverse depth", out[..., 0].min(), "to", out[..., 0].max())
