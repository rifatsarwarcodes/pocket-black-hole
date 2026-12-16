"""Send the training job to Kaggle.  python submit.py [--smoke | --calibrate]

Kaggle script jobs are a single file, so the modules are packed into one that unpacks itself.
"""

import argparse
import json
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).parent

ap = argparse.ArgumentParser()
ap.add_argument("--user", default="rifatsarwarcodes")
ap.add_argument("--smoke", action="store_true", help="a few minutes, to see that it all runs")
ap.add_argument("--calibrate", action="store_true", help="measure a finished training run in metres")
ap.add_argument("--of", default="roomsense-train", help="the run to calibrate")
args = ap.parse_args()

name, main, flags, reads = "roomsense-train", "train.py", ["--limit", "32000"], []
if args.smoke:
    name, flags = "roomsense-smoke", ["--limit", "400", "--epochs", "2"]
if args.calibrate:
    name, main, flags, reads = "roomsense-calibrate", "calibrate.py", [], [f"{args.user}/{args.of}"]
files = {f: (HERE / f).read_text() for f in {"network.py", "train.py", main}}
job = f"""import pathlib, subprocess, sys
pathlib.Path("/tmp/job").mkdir(exist_ok=True)
for name, text in {files!r}.items():
    pathlib.Path("/tmp/job", name).write_text(text)
sys.exit(subprocess.call([sys.executable, "/tmp/job/{main}", *{flags!r}]))
"""
meta = {
    "id": f"{args.user}/{name}",
    "title": name,
    "code_file": "job.py",
    "language": "python",
    "kernel_type": "script",
    "is_private": True,
    "enable_gpu": not args.calibrate,
    "enable_internet": True,
    "kernel_sources": reads,
    "dataset_sources": ["awsaf49/coco-2017-dataset", "soumikrakshit/nyu-depth-v2"],
}
if meta["enable_gpu"]:
    meta["machine_shape"] = "NvidiaTeslaT4"
with tempfile.TemporaryDirectory() as tmp:
    Path(tmp, "job.py").write_text(job)
    Path(tmp, "kernel-metadata.json").write_text(json.dumps(meta))
    subprocess.run(["kaggle", "kernels", "push", "-p", tmp], check=True)
