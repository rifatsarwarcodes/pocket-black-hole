import { LIGHT_SPEED } from "./scale.ts";

/**
 * Two holes falling together, from first catching each other to the last ripple.
 *
 * Time is in units of the total mass. Far apart, the orbit shrinks as it loses energy to
 * gravitational waves (Peters, 1964). Once the orbit turns as fast as the final hole can ring,
 * the pair plunges, and what is left of their separation dies away the way a newly merged hole
 * settles: at the frequency and damping of its lowest mode.
 */

/** Ringing of the final hole, spin 0.686, which is what two equal holes leave behind. */
const RING_FREQUENCY = 0.5267;
const RING_DAMPING = 0.0813;
/** The pattern has two arms, so it repeats twice per turn. */
const FASTEST_TURN = RING_FREQUENCY / 2;
const PLUNGE_AT = FASTEST_TURN ** (-2 / 3);

/** Two holes closer than this many total masses can no longer be pulled apart. */
export const CAPTURE_DISTANCE = 9;

/** Share of the mass that leaves as gravitational waves (Husa and others, 2016; no spin). */
export function radiatedShare(eta: number): number {
  return 0.0559745 * eta + 0.580951 * eta ** 2 - 0.960673 * eta ** 3 + 3.35241 * eta ** 4;
}

/** Time left before two holes at rest-frame separation r meet, in total masses. */
export function timeToMerge(r: number, eta: number): number {
  return (5 / (256 * eta)) * r ** 4;
}

export class Merger {
  readonly total: number;
  readonly eta: number;
  /** Share of the total held by the first hole. */
  readonly share: number;
  /** Separation in total masses. */
  separation: number;
  phase = 0;
  /** Total masses of time that have passed. */
  time = 0;
  private shrink = 0;
  private lost = 0;

  constructor(massA: number, massB: number, distance: number) {
    this.total = massA + massB;
    this.share = massA / this.total;
    this.eta = this.share * (1 - this.share);
    this.separation = Math.min(distance / this.total, CAPTURE_DISTANCE);
  }

  get plunging(): boolean {
    return this.shrink > 0;
  }

  /** Nothing left to see: the hole is round to better than a hundredth of its size. */
  get settled(): boolean {
    return this.separation < 0.1;
  }

  /** Turns per total mass of time, in radians. */
  get turnRate(): number {
    return this.plunging ? FASTEST_TURN : this.separation ** -1.5;
  }

  /** Mass of both holes now, as a share of what they started with. */
  get remaining(): number {
    return 1 - this.lost;
  }

  /** Size of the gravitational wave, 1 at its loudest for equal holes. */
  get loudness(): number {
    const speed = this.separation * this.turnRate;
    return (4 * this.eta * speed * speed) / (PLUNGE_AT * FASTEST_TURN) ** 2;
  }

  /** The wave itself: what a detector would draw, and what the speaker plays. */
  get strain(): number {
    return this.loudness * Math.cos(2 * this.phase);
  }

  advance(duration: number): void {
    const all = radiatedShare(this.eta);
    let left = duration;
    while (left > 0) {
      const dt = Math.min(left, 0.25);
      left -= dt;
      this.time += dt;
      this.phase += this.turnRate * dt;
      if (this.plunging) {
        // Ease from the speed of the fall to the damping of the ringing.
        this.shrink += (RING_DAMPING / 2 - this.shrink) * (1 - Math.exp(-dt / 10));
        this.separation *= Math.exp(-this.shrink * dt);
        this.lost += (all - this.lost) * (1 - Math.exp(-dt / 10));
      } else {
        const r = this.separation;
        this.separation = Math.max(0, r ** 4 - (256 / 5) * this.eta * dt) ** 0.25;
        // Energy already lost to the orbit, which is about η / 2r of the total.
        this.lost = Math.min(
          all,
          Math.max(this.lost, this.eta * (0.5 / r - 0.5 / CAPTURE_DISTANCE)),
        );
        if (this.separation < PLUNGE_AT) {
          this.shrink = Math.max(RING_DAMPING / 2, ((64 / 5) * this.eta) / PLUNGE_AT ** 4);
        }
      }
    }
  }
}

/** How many times slower than nature we play it, at `pace` total masses per second. */
export function slowdown(total: number, pace: number): number {
  return LIGHT_SPEED / (total * pace);
}
