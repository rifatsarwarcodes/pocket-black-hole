# 1. Estimate depth, with a network of our own

**Decision.** Train a small network (RoomSense, 0.25M and 0.96M weights) to copy Depth Anything V2 Small,
and run it as fragment shaders inside the renderer.

**Why.** Bending light correctly needs to know how far away things are, and phones do not give that to web
pages. The teacher itself is 25M weights, too slow next to a renderer on a phone. Ready-made runtimes add
megabytes and use a second graphics context, so every result would travel through the processor. Ours
weighs under 2 MB and its output is already a texture.

**Alternatives.** Indoor models that give metres directly state no licence for their weights. WebXR
depth exists only in Chrome on some Android phones.

**Result.** With scale and shift fitted to the truth, distances are off by 12.5% (large) and 13.9% (small),
against 7.2% for the teacher, on 654 NYU rooms. With only what the page can know, it is 21% and 22%.

**Cost.** Depth has no absolute scale. Your hand supplies one known distance. The second is the far end of the
room, judged from the network's own reading there by a rule tuned on 600 other rooms (see `RULER` in
`packages/lens` and `training/calibrate.py`). That gap between 12.5% and 21% is what a better ruler could win.
