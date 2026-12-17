# Earlier work

What was known before this project, and what it adds.

| Work | What it does | What it leaves open |
| --- | --- | --- |
| [Black Hole Vision](https://arxiv.org/abs/2603.05810), iPhone app by Berens, Chang, Gravely and Lupsasca | Exact light bending, spin included, on the live camera | Places the whole scene on one sphere, since the camera gives no depth |
| [black-hole-ar](https://github.com/Karthik-J-Ramoo/black-hole-ar) | A black hole on your palm in the browser | Warps the flat picture; no depth, no recording, not tried on phones |
| [Event-Horizon](https://github.com/DenverDawgs18/Event-Horizon) | Exact ray tracing steered with hand gestures | Shows a made-up sky and not your room |
| Singularity, a mod for Kerbal Space Program | Bends light using the depth of the scene | The depth comes from the game, which knows it |
| [Bruneton 2020](https://arxiv.org/abs/2010.08735) | Real-time beams and discs from precomputed tables | Sources are infinitely far away or in the disc |

## What is added here

- Light bending through the **estimated depth of a live camera picture**, so near things bend little and
  far things a lot. We found no earlier example of this.
- Tables that give the position **anywhere along the path**, not only the final direction. Meeting a
  surface at a finite distance needs that.
- A picture that **says where its light came from**: seen now, seen earlier, or guessed.
- A depth network that runs **inside the renderer** as fragment shaders, with no second runtime.

Using depth to bend light is not new in itself. Singularity does it for a game. What is new is doing it
where depth has to be inferred, at a hand's distance, where it matters most.

## Sources

- D. Brill, R. Lindquist. Interaction energy in geometrostatics. *Phys. Rev.* 131 (1963).
- P. C. Peters. Gravitational radiation and the motion of two point masses. *Phys. Rev.* 136 (1964).
- S. Husa et al. Frequency-domain gravitational waves from nonprecessing black-hole binaries. *Phys. Rev. D* 93 (2016).
- I. Novikov, K. Thorne. Astrophysics of black holes. *Les Astres Occlus* (1973).
- L. Yang et al. [Depth Anything V2](https://arxiv.org/abs/2406.09414) (2024).
- T. Lottes. FXAA. NVIDIA (2009).
