import { massOfShadow, type Vec3 } from "@pocket/spacetime";
import { OneEuro, Spring } from "./filter.ts";
import { openness } from "./grip.ts";
import { add, type HandPose } from "./pose.ts";

/** Radius of the dark disc, in metres, for a hand that is barely and fully open. */
export const SMALLEST = 0.009;
export const LARGEST = 0.042;

/** Fingers closer together than this put the hole out; wider than the second bring it back. */
const CLOSED = 0.06;
const OPENED = 0.2;

/** How long the hole waits for a hand that has gone missing before it fades, in seconds. */
const PATIENCE = 0.35;

/** One hand, and the black hole it holds. */
export class Holder {
  private readonly axes = [new OneEuro(1.6, 14), new OneEuro(1.6, 14), new OneEuro(0.9, 6)];
  private readonly lean = [new OneEuro(1.2, 1.5), new OneEuro(1.2, 1.5), new OneEuro(1.2, 1.5)];
  private readonly grip = new OneEuro(2.5, 1.5);
  private readonly radius = new Spring(0, 11);
  private holding = false;
  private seen = Number.NEGATIVE_INFINITY;
  private ended = false;

  /** Take in a pose measured at `time` (seconds). */
  update(pose: HandPose, time: number): void {
    if (time - this.seen > 0.6) this.restart();
    this.seen = time;
    const open = this.grip.update(openness(pose.joints), time);
    if (open < CLOSED) this.holding = false;
    else if (open > OPENED) this.holding = true;
    for (let i = 0; i < 3; i++) this.lean[i].update(pose.normal[i], time);
    // Floating clear of the skin: a bigger hole needs more room.
    const lift = 0.03 + this.goal * 1.05;
    const at = add(pose.palm, pose.normal, lift);
    for (let i = 0; i < 3; i++) this.axes[i].update(at[i], time);
  }

  advance(time: number, dt: number): void {
    if (time - this.seen > PATIENCE) this.holding = false;
    this.radius.advance(this.holding ? this.goal : 0, dt);
    this.ended = !this.holding && this.radius.value < 2e-4;
  }

  /** Radius of the dark disc the hand is asking for, in metres. */
  private get goal(): number {
    const open = Math.min(1, Math.max(0, this.grip.at(this.seen)));
    return SMALLEST + (LARGEST - SMALLEST) * open ** 1.3;
  }

  get shadow(): number {
    return Math.max(0, this.radius.value);
  }

  get mass(): number {
    return massOfShadow(this.shadow);
  }

  /** The hole has shrunk away and the hand can be forgotten. */
  get empty(): boolean {
    return this.ended;
  }

  /** True while a hand is in view, whether or not it holds anything. */
  present(time: number): boolean {
    return time - this.seen < PATIENCE;
  }

  at(time: number): Vec3 {
    return [this.axes[0].at(time), this.axes[1].at(time), Math.max(0.12, this.axes[2].at(time))];
  }

  /** Direction out of the palm, which is also the axis the glowing gas turns about. */
  get axis(): Vec3 {
    const v = this.lean.map((f) => f.at(this.seen));
    const l = Math.hypot(...v) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }

  /** Let go at once, as when a merger takes the hole away. */
  drop(): void {
    this.radius.value = 0;
    this.holding = false;
  }

  private restart(): void {
    for (const f of [...this.axes, ...this.lean, this.grip]) f.reset();
  }
}

/**
 * Keeps each tracked hand with its own holder. The tracker may list hands in any order and
 * swap them, so match by distance, not by position in the list.
 */
export class Holders {
  readonly items: Holder[] = [];

  update(poses: readonly HandPose[], time: number): void {
    const free = new Set(this.items);
    const waiting = [...poses];
    const pairs = waiting.flatMap((pose) =>
      this.items.map((holder) => {
        const at = holder.at(time);
        return { pose, holder, gap: Math.hypot(...at.map((v, i) => v - pose.palm[i])) };
      }),
    );
    pairs.sort((a, b) => a.gap - b.gap);
    const placed = new Set<HandPose>();
    for (const { pose, holder, gap } of pairs) {
      if (gap > 0.3 || placed.has(pose) || !free.has(holder)) continue;
      holder.update(pose, time);
      placed.add(pose);
      free.delete(holder);
    }
    for (const pose of waiting) {
      if (placed.has(pose) || this.items.length >= 2) continue;
      const holder = new Holder();
      holder.update(pose, time);
      this.items.push(holder);
    }
  }

  advance(time: number, dt: number): void {
    for (const h of this.items) h.advance(time, dt);
    for (let i = this.items.length - 1; i >= 0; i--) {
      if (this.items[i].empty && !this.items[i].present(time)) this.items.splice(i, 1);
    }
  }
}
