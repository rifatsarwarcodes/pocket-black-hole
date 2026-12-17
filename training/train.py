"""Teach RoomSense to see depth by copying Depth Anything V2 Small (Apache-2.0).

Runs as one Kaggle job on two T4s:  build the dataset, train both sizes, measure, export.

Why inverse depth with a plain L1 loss? How far a lens moves a background point is proportional
to 1 - D_lens / D_background, which is linear in inverse depth. An error here is an error in
pixels on screen, so this is the quantity to get right.
"""

import argparse
import copy
import json
import math
import os
import random
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn.functional as F

from network import RoomSense, fold_batchnorm

cv2.setNumThreads(0)
TEACHER = "depth-anything/Depth-Anything-V2-Small-hf"
# (height, width) the network is trained on: webcams, phones held upright, phones on their side.
SHAPES = ((160, 256), (192, 256), (256, 160), (256, 192))
WORK = Path("/tmp/roomsense")
OUT = Path("/kaggle/working")


def find(name):
    """Kaggle has moved its mount points before, so look rather than assume."""
    for root, dirs, _ in os.walk("/kaggle/input"):
        if name in dirs:
            return Path(root) / name
        if root.count("/") > 7:
            dirs.clear()
    raise FileNotFoundError(name)


# ---------------------------------------------------------------- dataset


def random_crop(h, w, aspect, rng):
    """A crop of the wanted aspect, give or take 12%, covering 45-100% of the picture."""
    aspect *= math.exp(rng.uniform(-0.12, 0.12))
    cw, ch = (w, w / aspect) if w / aspect <= h else (h * aspect, h)
    zoom = rng.uniform(0.67, 1.0)
    cw, ch = max(32, int(cw * zoom)), max(32, int(ch * zoom))
    return rng.randint(0, max(0, w - cw)), rng.randint(0, max(0, h - ch)), cw, ch


def list_jobs(coco, split, others, seed):
    """Every picture with people in it, plus some without, each assigned a shape and a crop."""
    ann = json.loads((coco / f"annotations/instances_{split}2017.json").read_text())
    people = {}
    for a in ann["annotations"]:
        if a["category_id"] == 1:
            people.setdefault(a["image_id"], []).append(a)
    rng = random.Random(seed)
    jobs = [[] for _ in SHAPES]
    for img in ann["images"]:
        masks = people.get(img["id"], [])
        if not masks and rng.random() > others:
            continue
        # A crowd region is not outlined person by person, so its mask cannot be trusted.
        if any(a["iscrowd"] for a in masks):
            continue
        for shape in rng.sample(range(len(SHAPES)), 2):
            h, w = SHAPES[shape]
            crop = random_crop(img["height"], img["width"], w / h, rng)
            path = str(coco / f"{split}2017" / img["file_name"])
            jobs[shape].append((path, crop, [a["segmentation"] for a in masks]))
    for j in jobs:
        rng.shuffle(j)
    return jobs


def load_job(job, h, w):
    path, (x, y, cw, ch), outlines = job
    img = cv2.cvtColor(cv2.imread(path), cv2.COLOR_BGR2RGB)
    mask = np.zeros(img.shape[:2], np.uint8)
    for polygons in outlines:
        cv2.fillPoly(mask, [np.array(p, np.float32).reshape(-1, 2).round().astype(np.int32) for p in polygons], 255)
    img, mask = img[y : y + ch, x : x + cw], mask[y : y + ch, x : x + cw]
    big = cv2.resize(img, (w * 2, h * 2), interpolation=cv2.INTER_AREA if cw > w * 2 else cv2.INTER_CUBIC)
    small = cv2.resize(big, (w, h), interpolation=cv2.INTER_AREA)
    mask = cv2.resize(mask, (w // 2, h // 2), interpolation=cv2.INTER_AREA)
    return big, small, mask


class Teacher:
    def __init__(self, device):
        from transformers import AutoModelForDepthEstimation

        self.device = device
        self.model = AutoModelForDepthEstimation.from_pretrained(TEACHER).to(device).half().eval()
        self.mean = torch.tensor([0.485, 0.456, 0.406], device=device).view(1, 3, 1, 1)
        self.std = torch.tensor([0.229, 0.224, 0.225], device=device).view(1, 3, 1, 1)

    @torch.no_grad()
    def __call__(self, rgb, out):
        """rgb: uint8 NHWC. Returns inverse depth of unknown scale at size `out`."""
        x = torch.from_numpy(rgb).to(self.device).permute(0, 3, 1, 2).float() / 255
        h, w = x.shape[2:]
        k = 448 / max(h, w)
        size = (round(h * k / 14) * 14, round(w * k / 14) * 14)
        x = F.interpolate(x, size, mode="bicubic", align_corners=False, antialias=True)
        d = self.model(((x - self.mean) / self.std).half()).predicted_depth.float()
        return F.interpolate(d[:, None], out, mode="area")[:, 0].cpu().numpy()


def build(split, others, seed, limit):
    jobs = list_jobs(find("coco2017"), split, others, seed)
    teachers = [Teacher(f"cuda:{i}") for i in range(torch.cuda.device_count())]
    WORK.mkdir(exist_ok=True)
    for s, (h, w) in enumerate(SHAPES):
        todo = jobs[s][:limit]
        n = len(todo)
        rgb = np.lib.format.open_memmap(WORK / f"{split}{s}_rgb.npy", "w+", np.uint8, (n, h, w, 3))
        inv = np.lib.format.open_memmap(WORK / f"{split}{s}_inv.npy", "w+", np.float16, (n, h // 2, w // 2))
        who = np.lib.format.open_memmap(WORK / f"{split}{s}_who.npy", "w+", np.uint8, (n, h // 2, w // 2))
        t0 = time.time()
        size = 48

        def label(args):
            worker, start, batch = args
            big = np.stack([b[0] for b in batch])
            inv[start : start + len(batch)] = teachers[worker](big, (h // 2, w // 2))

        with ThreadPoolExecutor(8) as readers, ThreadPoolExecutor(len(teachers)) as labelers:
            waiting = []
            for k, start in enumerate(range(0, n, size)):
                batch = list(readers.map(lambda j: load_job(j, h, w), todo[start : start + size]))
                rgb[start : start + len(batch)] = np.stack([b[1] for b in batch])
                who[start : start + len(batch)] = np.stack([b[2] for b in batch])
                waiting.append(labelers.submit(label, (k % len(teachers), start, batch)))
                if len(waiting) > 8:
                    waiting.pop(0).result()
            for f in waiting:
                f.result()
        print(f"{split} {h}x{w}: {n} crops in {time.time() - t0:.0f}s", flush=True)


# ---------------------------------------------------------------- training


def augment(rgb):
    """What cheap cameras do: odd exposure, colour casts, noise, softness."""
    n, dev = rgb.shape[0], rgb.device

    def rand(lo, hi, c=1):
        return torch.rand(n, c, 1, 1, device=dev) * (hi - lo) + lo

    x = rgb.clamp(1e-4, 1) ** torch.exp(rand(-0.5, 0.5))
    x = x * rand(0.6, 1.25) * rand(0.88, 1.12, 3)
    grey = x.mean(1, keepdim=True)
    x = grey + (x - grey) * rand(0.4, 1.4)
    soft = F.avg_pool2d(x, 3, 1, 1)
    x = torch.where(torch.rand(n, 1, 1, 1, device=dev) < 0.3, soft, x)
    return (x + torch.randn_like(x) * rand(0, 0.05)).clamp(0, 1)


def loss_fn(out, inv, who):
    """Both sides are divided by the teacher's mean so near and far pictures count the same."""
    scale = inv.mean((1, 2), keepdim=True).clamp(min=0.2)
    p, t = out[:, 0] / scale, inv / scale
    loss = (p - t).abs().mean()
    for _ in range(4):
        e = p - t
        loss = loss + 0.6 * ((e[:, :, 1:] - e[:, :, :-1]).abs().mean() + (e[:, 1:] - e[:, :-1]).abs().mean())
        p, t = F.avg_pool2d(p[:, None], 2)[:, 0], F.avg_pool2d(t[:, None], 2)[:, 0]
    return loss + 0.4 * F.binary_cross_entropy_with_logits(out[:, 1], who)


def batches(split, size, rng, device):
    data = [[np.load(WORK / f"{split}{s}_{k}.npy", mmap_mode="r") for k in ("rgb", "inv", "who")] for s in range(len(SHAPES))]
    plan = []
    for s, (rgb, _, _) in enumerate(data):
        order = rng.permutation(len(rgb)) if rng else np.arange(len(rgb))
        stop = len(order) - size + 1 if rng else len(order)
        plan += [(s, np.sort(order[i : i + size])) for i in range(0, stop, size)]
    if rng:
        rng.shuffle(plan)

    def fetch(item):
        s, idx = item
        rgb, inv, who = (a[idx] for a in data[s])
        return torch.from_numpy(rgb), torch.from_numpy(inv), torch.from_numpy(who)

    with ThreadPoolExecutor(3) as pool:
        waiting = []
        plan = iter(plan)
        for item in plan:
            waiting.append(pool.submit(fetch, item))
            if len(waiting) == 10:
                break
        while waiting:
            rgb, inv, who = waiting.pop(0).result()
            item = next(plan, None)
            if item:
                waiting.append(pool.submit(fetch, item))
            yield (
                rgb.to(device).permute(0, 3, 1, 2).float() / 255,
                # The teacher says about 0 for the sky and 10 for an arm's length. Divide by 10.
                inv.to(device).float() / 10,
                who.to(device).float() / 255,
            )


@torch.no_grad()
def measure(model, device):
    """How close to the teacher, and how well people are outlined, on pictures never trained on."""
    model.eval()
    err, inter, union, n = 0.0, 0.0, 0.0, 0
    for rgb, inv, who in batches("val", 64, None, device):
        out = model(rgb)
        scale = inv.mean((1, 2), keepdim=True).clamp(min=0.02)
        err += ((out[:, 0] - inv).abs() / scale).mean((1, 2)).sum().item()
        p, t = out[:, 1] > 0, who > 0.5
        inter += (p & t).sum().item()
        union += (p | t).sum().item()
        n += len(rgb)
    return {"relative_l1": err / n, "person_iou": inter / union}


def train(size, device, epochs, batch):
    torch.backends.cudnn.benchmark = True
    rng = np.random.default_rng(7)
    torch.manual_seed(7)
    model = RoomSense(size).to(device)
    average = copy.deepcopy(model).eval().requires_grad_(False)
    steps = epochs * sum(len(np.load(WORK / f"train{s}_rgb.npy", mmap_mode="r")) // batch for s in range(len(SHAPES)))
    opt = torch.optim.AdamW(model.parameters(), 3e-3, weight_decay=0.02)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 3e-3, total_steps=steps, pct_start=0.06)
    scaler = torch.amp.GradScaler("cuda")
    print(size, sum(p.numel() for p in model.parameters()), "parameters", steps, "steps", flush=True)
    step = 0
    for epoch in range(epochs):
        model.train()
        t0, total = time.time(), 0.0
        for rgb, inv, who in batches("train", batch, rng, device):
            if random.random() < 0.5:
                rgb, inv, who = rgb.flip(3), inv.flip(2), who.flip(2)
            with torch.amp.autocast("cuda"):
                out = model(augment(rgb))
            loss = loss_fn(out.float(), inv, who)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(opt)
            scaler.update()
            sched.step()
            step += 1
            total += loss.detach()
            keep = min(0.9995, step / (step + 100))
            with torch.no_grad():
                for a, b in zip(average.state_dict().values(), model.state_dict().values()):
                    a.lerp_(b, 1 - keep) if a.is_floating_point() else a.copy_(b)
        report = measure(average, device)
        print(size, epoch, f"loss {total.item() / (steps / epochs):.4f}", report, f"{time.time() - t0:.0f}s", flush=True)
        torch.save(average.state_dict(), OUT / f"{size}.pt")
    report |= nyu(average, device)
    print(size, report, flush=True)
    export(average.cpu(), report)


# ---------------------------------------------------------------- honest measurement on real depth


def align(pred, inv, how):
    """Turn unknown-scale inverse depth into 1/metres the three ways the app could."""
    if how == "scale":
        return pred * np.median(inv) / max(np.median(pred), 1e-6)
    a, b = np.polyfit(pred, inv, 1)
    return a * pred + b


def nyu(model, device):
    """NYU Depth V2 test rooms, measured by a depth camera. Never used in training."""
    teacher = Teacher(device)
    folder = find("nyu2_test")
    rows = {}
    for path in sorted(folder.glob("*_colors.png")):
        rgb = cv2.cvtColor(cv2.imread(str(path)), cv2.COLOR_BGR2RGB)[16:-16, 16:-16]
        depth = cv2.imread(str(path).replace("colors", "depth"), cv2.IMREAD_UNCHANGED)[16:-16, 16:-16]
        depth = cv2.resize(depth.astype(np.float32) / 1000, (128, 96), interpolation=cv2.INTER_NEAREST)
        good = (depth > 0.3) & (depth < 9.9)
        x = torch.from_numpy(cv2.resize(rgb, (256, 192), interpolation=cv2.INTER_AREA)).to(device)
        with torch.no_grad():
            student = model(x.permute(2, 0, 1)[None].float() / 255)[0, 0].cpu().numpy()
        for who, pred in (("student", student), ("teacher", teacher(rgb[None], (96, 128))[0] / 10)):
            for how in ("scale", "scale_shift"):
                fit = align(pred[good], 1 / depth[good], how)
                rel = np.abs(1 / np.clip(fit, 0.08, 4) - depth[good]) / depth[good]
                rows.setdefault(f"nyu_{who}_{how}_absrel", []).append(rel.mean())
                rows.setdefault(f"nyu_{who}_{how}_inverse_l1", []).append(np.abs(fit - 1 / depth[good]).mean())
    return {k: float(np.mean(v)) for k, v in rows.items()} | {"nyu_pictures": len(rows["nyu_student_scale_absrel"])}


# ---------------------------------------------------------------- export


def export(model, report):
    """One little-endian float16 blob, one JSON index, and a worked example to check the shaders by."""
    model = fold_batchnorm(model.eval())
    index, blob = [], b""
    for name, p in model.named_parameters():
        half = p.detach().numpy().astype("<f2")
        index.append({"name": name.replace(".0.weight", ".weight").replace(".0.bias", ".bias"), "shape": list(p.shape), "offset": len(blob) // 2})
        blob += half.tobytes()
    (OUT / f"roomsense-{model.size}.bin").write_bytes(blob)
    (OUT / f"roomsense-{model.size}.json").write_text(json.dumps({"size": model.size, "teacher": TEACHER, "report": report, "tensors": index}, indent=1))
    rgb = np.load(WORK / "val1_rgb.npy", mmap_mode="r")[:6]
    with torch.no_grad():
        out = model(torch.from_numpy(rgb.copy()).permute(0, 3, 1, 2).float() / 255)
    np.savez_compressed(OUT / f"example-{model.size}.npz", rgb=rgb, out=out.numpy(), teacher=np.load(WORK / "val1_inv.npy")[:6])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--size")
    ap.add_argument("--epochs", type=int, default=45)
    ap.add_argument("--batch", type=int, default=64)
    ap.add_argument("--limit", type=int, default=10**9)
    args = ap.parse_args()
    if args.size:
        train(args.size, "cuda:0", args.epochs, args.batch)
        sys.exit()
    build("train", 0.45, 1, args.limit)
    build("val", 0.3, 2, min(args.limit, 800))
    torch.cuda.empty_cache()
    common = [sys.executable, __file__, "--epochs", str(args.epochs), "--batch", str(args.batch)]
    runs = [
        subprocess.Popen([*common, "--size", size], env={**os.environ, "CUDA_VISIBLE_DEVICES": str(gpu % torch.cuda.device_count())})
        for gpu, size in enumerate(("base", "lite"))
    ]
    codes = [r.wait() for r in runs]
    sys.exit(max(codes))
