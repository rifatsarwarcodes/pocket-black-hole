"""Turn RoomSense's unscaled output into metres the way the page does, and measure how well it works.

The page knows one true distance, that of the hand, and assumes how far away the farthest thing in view
is. Here the hand is played by a near patch of the room whose distance the depth camera measured. The
two assumed constants are chosen on NYU training rooms. Errors are reported on NYU test rooms.

Runs on Kaggle, without a GPU, after train.py, whose output it reads:  python submit.py --calibrate
"""

import json
from pathlib import Path

import cv2
import numpy as np
import torch

from network import RoomSense
from train import find

OUT = Path("/kaggle/working")


def rooms(split, limit):
    """Colour pictures with measured depth in metres, at the network's output size."""
    if split == "test":
        pairs = [(p, p.with_name(p.name.replace("colors", "depth"))) for p in sorted(find("nyu2_test").glob("*_colors.png"))]
    else:
        colours = sorted(find("nyu2_train").rglob("*.jpg"))
        pairs = [(p, p.with_suffix(".png")) for p in colours[:: max(1, len(colours) // limit)]]
    for colour, depth in pairs[:limit]:
        rgb = cv2.cvtColor(cv2.imread(str(colour)), cv2.COLOR_BGR2RGB)[16:-16, 16:-16]
        raw = cv2.imread(str(depth), cv2.IMREAD_UNCHANGED)[16:-16, 16:-16].astype(np.float32)
        # Test depth is in millimetres, training depth is 0 to 255 for 0 to 10 metres.
        metres = raw / 1000 if split == "test" else raw / 25.5
        metres = cv2.resize(metres, (128, 96), interpolation=cv2.INTER_NEAREST)
        yield cv2.resize(rgb, (256, 192), interpolation=cv2.INTER_AREA), metres


@torch.no_grad()
def look(model, split, limit):
    """For each room: prediction, true inverse depth, where that is known, and the page's far reading."""
    seen = []
    for rgb, metres in rooms(split, limit):
        x = torch.from_numpy(rgb).permute(2, 0, 1)[None].float() / 255
        p = model(x)[0, 0].numpy()
        good = (metres > 0.4) & (metres < 9.8)
        if good.mean() < 0.4:
            continue
        # RULER in packages/lens reads the smallest of 12 x 8 points.
        far = p[6::12, 5::11][:8, :12].min()
        seen.append((p, 1 / np.maximum(metres, 0.1), good, far))
    return seen


def anchors(room, rng, n=4):
    """Near places that can stand in for the hand: 5 x 5 patches among the nearest tenth of the view."""
    p, t, good, _ = room
    near = np.argwhere(good & (t >= np.quantile(t[good], 0.9)))
    for y, x in near[rng.integers(len(near), size=n)]:
        box = np.s_[max(0, y - 2) : y + 3, max(0, x - 2) : x + 3]
        if good[box].all():
            yield float(np.median(p[box])), float(np.median(t[box]))


def metric(room, far_inverse, usual, anchor=None):
    """What the ruler shader does."""
    p, _, _, far = room
    scale = usual
    if anchor:
        scale = np.clip((anchor[1] - far_inverse) / max(anchor[0] - far, 0.05), usual * 0.2, usual * 5)
    return np.clip(p * scale + far_inverse - scale * far, 0.05, 6)


def errors(rooms_, far_inverse, usual, held, rng):
    inverse, relative = [], []
    for room in rooms_:
        _, t, good, _ = room
        for anchor in anchors(room, rng) if held else [None]:
            m = metric(room, far_inverse, usual, anchor)
            inverse.append(np.abs(m - t)[good].mean())
            relative.append((np.abs(1 / m - 1 / t) * t)[good].mean())
    return float(np.mean(inverse)), float(np.mean(relative))


def flat(rooms_, inverse):
    """What every other black-hole filter assumes: everything is equally far away."""
    return float(np.mean([np.abs(inverse - t)[good].mean() for _, t, good, _ in rooms_]))


report = {}
for size in ("base", "lite"):
    model = RoomSense(size)
    model.load_state_dict(torch.load(next(Path("/kaggle/input").rglob(f"{size}.pt")), map_location="cpu"))
    model.eval()
    train, test = look(model, "train", 600), look(model, "test", 654)
    slopes = [np.polyfit(p[good], t[good], 1)[0] for p, t, good, _ in train]
    usual = float(np.median(slopes))
    tries = {f: errors(train, f, usual, True, np.random.default_rng(1))[0] for f in np.arange(0.05, 0.6, 0.025)}
    best = min(tries, key=tries.get)
    alone = {f: errors(train, f, usual, False, None)[0] for f in tries}
    best_alone = min(alone, key=alone.get)
    walls = {f: flat(train, f) for f in np.arange(0.1, 1, 0.05)}
    wall = min(walls, key=walls.get)
    report[size] = {
        "rooms": [len(train), len(test)],
        "usual_scale": usual,
        "usual_scale_spread": [float(np.quantile(slopes, q)) for q in (0.1, 0.9)],
        "far_inverse": float(best),
        "far_inverse_without_hand": float(best_alone),
        "test_with_hand": errors(test, best, usual, True, np.random.default_rng(2)),
        "test_without_hand": errors(test, best_alone, usual, False, None),
        "test_first_guess_with_hand": errors(test, 0.3, 1.6, True, np.random.default_rng(2)),
        "test_best_flat_wall": flat(test, wall),
    }
    print(size, json.dumps(report[size], indent=1), flush=True)
(OUT / "calibration.json").write_text(json.dumps(report, indent=1))
