# Architecture

One page, no server. Everything after the camera happens on the graphics chip, in one WebGL2
context, so a picture is never copied back to the processor to be looked at.

```
camera ──picture──┬─────────────────────────────► Lens ──► screen ──► Recorder (last 12 s)
                  │                                 ▲
                  ├─ 512 px copy ─► tracker worker ─┤ hands: 21 joints each, in metres
                  │                 (MediaPipe)     │
                  ├─ 96 px copy ──► Heading ────────┤ how far the camera has turned
                  │                                 │
                  └─ 256 px copy ─► RoomSense ──────┘ inverse depth, and where people are
```

## One picture, step by step

1. A camera picture arrives. A small copy goes to the hand tracker in a worker. The picture waits for
   the answer, at most 50 ms, so that picture and hands shown together were measured together. If the
   tracker is slower, the hands are predicted from their last movement instead.
2. `hands` turns the joints into metres, and works out where a hole would float and how open the hand
   is. `Holders` decides who holds which hole.
3. `Lens.look` learns from the picture:
   - RoomSense runs, all at once or spread over up to four pictures on slow devices;
   - the *ruler* fits its unknown scale to the size of the hand and to a far wall;
   - depth is sharpened along the edges of the picture, smoothed over time, and the bones of the hand
     are drawn into it, because the hand is what you look at;
   - everything that is not a person is stored in the *room memory*, a map of all directions.
4. `Lens.draw` runs on every screen refresh, not only on every camera picture. Each pixel follows its
   ray until it meets the camera's surface, or else the remembered room.
5. `Lens.present` colours the picture, smooths hard edges and shows it. The recorder takes a copy at
   30 pictures a second.

## Packages

Dependencies point one way only: `apps/web` uses everything, `lens` uses `gl`, `roomsense` and
`spacetime`, `hands` uses `spacetime`. `spacetime`, `heading` and the tracker know nothing about
graphics and are tested without a browser.

| Package | Promise it keeps |
| --- | --- |
| `spacetime` | Physics only. Every table it makes is checked against direct integration. |
| `gl` | A thin layer over WebGL2. Nothing in it knows about black holes. |
| `roomsense` | Same numbers as PyTorch. The app stores 16-bit floats, which shifts them by about half a percent of their range. |
| `lens` | Given a picture, hands and holes, draws the bent room. Holds all graphics state. |
| `hands` | Given joints, says who holds what. Holds no graphics state. |
| `heading` | Given small grey pictures, says how the camera turned. |
| `clip` | Given a canvas, can always return the last seconds as a file. |

## Staying smooth

`Quality` watches how long pictures take and changes how many pixels are traced, between all of them
and 40% of them along each side. The depth network is spread over more pictures at the same time. The
size of the screen never changes, so this shows only as a softer picture.

The shaders never loop more than 26 steps per ray. The trick that allows so few is that the path is
known in advance: a table gives the exact position at any point along it, so steps are spent on
looking for the room and not on following the curve.

## What is tested

| | |
| --- | --- |
| Unit tests | Orbits, tables, medium, mergers, hand pose, holding rules, heading, clip buffer, quality |
| `e2e/optics` | The shader against exact integration through a known room |
| `e2e/network` | The shader network against PyTorch, exactly in 32 bits and closely in the 16 the app uses |
| `e2e/pictures` | Nothing by itself: it draws stills for a person to look at, kept with every run on GitHub |
| `e2e/app` | Merging two holes, the privacy seal, hands holding holes, a clip that plays smoothly |

Everything except holding holes also runs without a graphics chip, which is how it runs on GitHub.
