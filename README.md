# Pocket Black Hole

Hold out your hand and a black hole sits in it. The room behind it bends the way it really would,
because the page works out how far away everything is and follows the light through it. Open your
fingers to make the hole heavier, close them to shrink it. Put one in each hand, bring them
together, and they spiral in and merge.

It runs in a browser on your own device. The camera picture never leaves it, and the page proves
that by cutting its own connection before the camera opens.

**[Try it](https://rifatsarwarcodes.github.io/pocket-black-hole/)** with a camera and a hand.

![The start page: a painted headline on the wall of an old laboratory, bent into a ring around a black hole](docs/media/start.webp)

## What is new here

Black-hole filters already exist. They warp the picture as if the whole scene were painted on one
flat wall or one far-away sphere, because a camera picture has no depth. That gets the thing you
look at most wrong: your own hand. A palm one centimetre behind the hole should hardly bend at all,
while the wall three metres behind it should wrap into a full ring.

1. **Real depth.** A small neural network, trained for this project, estimates the distance of every
   pixel. Your hand gives it a ruler: hands have a known size, so distances come out in metres.
2. **Real paths.** For every pixel the light's path around the hole is followed until it meets
   something in the room. The paths are exact solutions of Einstein's equations, looked up from
   tables in the time a phone has.
3. **The room behind you.** Near the hole you see light from the sides and from behind. The page
   remembers everything the camera has seen so far and fills the rest by guessing. The **Light
   sources** button colours the picture so you can tell which is which.

   ![The same room in grey, with a blue ring around the hole marking light from parts of the room the camera saw earlier](docs/media/sources.webp)

4. **The hole sits still in your hand.** Each picture is shown together with the hand measured in
   that same picture, so the hole does not trail behind.
5. **The last 12 seconds are always ready to save.** Both hands may be busy, so you choose the moment
   after it happened.

## How close is it?

Checked against slow, step-by-step integration of each ray through a computer-made room whose shape
is known exactly, at 1280 x 720. The error is how far from the right spot in the picture the light
was taken.

| | Typical error | Within 3 px | Same scene as a flat wall |
| --- | --- | --- | --- |
| One hole, shadow 70 mm across | 0.09 px | 97.5% | 9.8 px |
| One hole, shadow 30 mm across | 0.07 px | 99.2% | 4.0 px |
| Two holes | 0.83 px | 90.7% | 12.9 px |

On the palm itself the flat wall is wrong by 222 px, this project by 0.04 px. What remains above 3 px
is mostly light from places the camera cannot see.

That test uses perfect depth. With a real camera the depth network is the weak link:

| Error on 654 real rooms, in 1 / metres | Large network | Small network |
| --- | --- | --- |
| One flat wall, at the best possible distance | 0.160 | 0.160 |
| This project, no hand in view | 0.110 | 0.114 |
| This project, with a hand to measure by | 0.098 | 0.108 |

The rooms are the NYU Depth V2 test set, which the network never saw. The hand was played by a nearby
patch of known distance, since nobody holds up a hand in those pictures. In plain terms, distances are
off by about 20% on average. Errors are given in 1 / metres because that is what decides how far light
is moved on screen. Phones narrower than 700 pixels get the small network.

Drawing one picture at 1280 x 720 takes 4 ms with one hole and 5 ms with two on an Apple M4. On
slower devices the page traces fewer pixels to stay smooth.

## What it does not do

- The holes do not spin. A spinning hole would have a lopsided shadow.
- Two holes are treated as standing still while light passes them, which is close but not exact.
- Browsers do not say how wide a camera sees, so a typical angle is assumed. On an unusual camera
  sizes and bending are off by the same factor.
- Saving clips needs WebCodecs, which current Chrome, Edge and Safari have. Without it everything
  else still works.
- It has been tested on a Mac only, in Chrome and in WebKit, the engine of Safari, at the size of an
  iPhone. It has not been tried on a real phone yet.

It also leaves out what would really happen. A hole with a 46 mm shadow weighs as much as the
Earth, and you would not be there to look at it.

## Run it

You need [Node.js](https://nodejs.org) 24, [pnpm](https://pnpm.io) 10 and a browser with WebGL2.

```sh
pnpm install
pnpm dev        # http://localhost:5173
pnpm build      # apps/web/dist, plain files for any static host with HTTPS
pnpm check      # lint, types, unit tests
pnpm e2e        # optics, network, privacy seal, camera and clip in Chrome
```

## Find your way around

| | |
| --- | --- |
| [packages/spacetime](packages/spacetime) | Light paths, two-hole optics, mergers. No graphics. |
| [packages/lens](packages/lens) | The renderer: depth, room memory, bent light, glowing gas |
| [packages/roomsense](packages/roomsense) | Runs the depth network as fragment shaders |
| [packages/hands](packages/hands) | Finds hands in metres and lets them hold, drop and merge holes |
| [packages/heading](packages/heading) | Tells where the camera points from the picture alone |
| [packages/clip](packages/clip) | The replay buffer, the MP4 file and the sound of a merger |
| [apps/web](apps/web) | The page |
| [training](training) | How the depth network was trained |
| [bench](bench) | The exact room everything is checked against |

Further reading: [architecture](docs/architecture.md), [physics](docs/physics.md),
[privacy](docs/privacy.md), [earlier work](docs/prior-work.md) and
[why things are the way they are](docs/adr).

## Licence

[Apache 2.0](LICENSE). Other people's work used here is listed in [NOTICE](NOTICE).
