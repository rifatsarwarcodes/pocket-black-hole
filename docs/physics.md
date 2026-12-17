# Physics

Masses are lengths (G = c = 1). A hole of mass *M* has its horizon at 2*M* and a shadow 2√27 *M*
≈ 10.4 *M* across. What the page calls a hole's size is its shadow, because that is what you see.
A shadow of 15 mm means *M* ≈ 1.4 mm, close to one third of the Earth.

## One hole: exact paths, any point at once

The paths of light around a hole that does not spin lie in a plane and obey

    (du/dφ)² = 1/b² − u² (1 − 2Mu),    u = 1/r

Stepping along this is slow and adds up errors. Instead, a 96 x 192 table stores how far the path has
swung compared with a straight line, for every closest approach and every point along the way. A ray's
exact position anywhere costs one texture read. A second table covers rays that fall in.

The finite distances matter. The usual formula for the deflection angle holds for a source and a
camera infinitely far away; here the palm is centimetres behind the hole.

Positions use isotropic coordinates, in which space around the hole is flat apart from a stretch that
is the same in all directions. That is what lets a bent path be compared with an ordinary depth map.

### Why depth matters

For a distant ring the size is θ² ≈ 4M · D_ls / (D_l · D_s), where D_ls is the distance from the hole to
what lies behind it. For a palm 1 cm behind the hole this is tiny, for a wall it is not. Treating both as
equally far away puts light from the palm hundreds of pixels from where it belongs.

## Two holes: light in glass

Two holes at one instant, at rest, have an exact solution (Brill and Lindquist, 1963). With
q = Σ mᵢ / 2ρᵢ, light moves as if space were flat and filled with glass of index

    n = (1 + q)³ / (1 − q)

For one hole this is Schwarzschild again, with no approximation. For two it assumes the holes stand
still while the light goes by. Real holes close to merging move at up to half the speed of light, so in
the last moments the picture is a fair likeness and not a prediction.

## Merging

- The holes spiral in by Peters' formula (1964) for the energy carried off by gravitational waves.
- Closer than 9 *M* they can no longer be pulled apart. Once the orbit turns as fast as the new hole can
  ring they plunge, and the rest dies away with that hole's natural tone, Mω = 0.5267 − 0.0813 i (spin 0.69).
- Equal masses lose 4.84% of their mass as waves, less for unequal ones (Husa et al., 2016).
- The sound follows the same curve as the waves. The true pitch of holes this small is far above
  hearing, so time is slowed down until it can be seen and heard. The page says by how much.

## Glowing gas

A thin disc after Novikov and Thorne, from the innermost stable orbit at 6 *M* outwards. Its colour and
brightness include the Doppler effect and the gravitational redshift, so the side coming towards you is
brighter. It is an ornament: a hole held in a room would have no such disc.

## Known errors

| | |
| --- | --- |
| No spin | A real merged hole would spin fast and its shadow would be flattened on one side. |
| Light takes no time | Bent light is slightly older than direct light. At this size, by nanoseconds. |
| Assumed angle of view | Browsers do not report it. |
| Estimated depth | See the README for how large this error is. |
| No self-image of you from behind | What the camera has never seen is guessed, and marked as such. |
