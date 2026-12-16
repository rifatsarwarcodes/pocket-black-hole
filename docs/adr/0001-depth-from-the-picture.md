# 1. Estimate depth, with a network of our own

**Decision.** Train a small network (RoomSense, 0.25M and 0.96M weights) to copy Depth Anything V2 Small,
and run it as fragment shaders inside the renderer.

**Why.** Bending light correctly needs to know how far away things are, and phones do not give that to web
pages. The teacher itself is 25M weights, too slow next to a renderer on a phone. Ready-made runtimes add
megabytes and use a second graphics context, so every result would travel through the processor. Ours
weighs under 2 MB and its output is already a texture.

**Alternatives.** Indoor models that give metres directly state no licence for their weights. WebXR
depth exists only in Chrome on some Android phones.

**Cost.** Depth has no absolute scale. Your hand and the far wall supply it (see `RULER` in
`packages/lens`), which is the weakest part of the picture.
