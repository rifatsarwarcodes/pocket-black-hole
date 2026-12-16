import { massOfShadow, type Vec3 } from "@pocket/spacetime";
import { OneEuro, Spring } from "./filter.ts";
import { openness } from "./grip.ts";
import { add, type HandPose, unit } from "./pose.ts";

/** Radius of the dark disc, in metres, for a hand that is barely and fully open. */
export const SMALLEST = 0.009;
export const LARGEST = 0.042;

/** Fingers closer together than this put the hole out; wider than the second bring it back. */
const CLOSED = 0.06;
const OPENED = 0.2;

/** How long the hole waits for a hand that has gone missing before it fades, in seconds. */
const PATIENCE = 0.35;

/** Anything that carries a black hole around: a hand, or a finger on the screen. */
export interface Carrier {
  at(time: number): Vec3;
  /** Radius of the dark disc, in metres. */
  readonly shadow: number;
  readonly mass: number;
  /** Axis the glowing gas turns about. */
  readonly axis: Vec3;
  /** Give up the hole. The carrier stays empty-handed until it lets go and starts over. */
  drop(): void;
  /** Take over a hole of this size that is now at `from`. */
  take(shadow: number, from: Vec3, time: number): void;
}

/** The way up in the room, for a camera that is held roughly level. */
const UP: Vec3 = [0, -1, 0];

/** One hand, and the black hole it holds. */
export class Holder implements Carrier {
  private readonly axes = [new OneEuro(1.6, 14), new OneEuro(1.6, 14), new OneEuro(0.9, 6)];
  private readonly lean = [new OneEuro(1.2, 1.5), new OneEuro(1.2, 1.5), new OneEuro(1.2, 1.5)];
  private readonly grip = new OneEuro(2.5, 1.5);
  private readonly radius = new Spring(0, 11);
  private holding = false;
  /** Its hole has gone into another one. Close the hand and open it again for a new one. */
  private spent = false;
  private limit = LARGEST;
  /** How far the hole still is from where the hand wants it. */
  private readonly drift = [new Spring(0, 7), new Spring(0, 7), new Spring(0, 7)];
  private seen = Number.NEGATIVE_INFINITY;
  private ended = false;

  /** Take in a pose measured at `time` (seconds). */
  update(pose: HandPose, time: number): void {
    if (time - this.seen > 0.6) this.restart();
    this.seen = time;
    const open = this.grip.update(openness(pose.joints), time);
    if (open < CLOSED) {
      this.holding = false;
      this.spent = false;
      this.limit = LARGEST;
    } else if (open > OPENED && !this.spent) this.holding = true;
    for (let i = 0; i < 3; i++) this.lean[i].update(pose.normal[i], time);
    // Floating clear of the skin: a bigger hole needs more room.
    const lift = 0.03 + this.goal * 1.05;
    const at = add(pose.palm, pose.normal, lift);
    for (let i = 0; i < 3; i++) this.axes[i].update(at[i], time);
  }

  advance(time: number, dt: number): void {
    if (time - this.seen > PATIENCE) this.holding = false;
    this.radius.advance(this.holding ? this.goal : 0, dt);
    for (const d of this.drift) d.advance(0, dt);
    this.ended = !this.holding && this.radius.value < 2e-4;
  }

  /** Radius of the dark disc the hand is asking for, in metres. */
  private get goal(): number {
    const open = Math.min(1, Math.max(0, this.grip.at(this.seen)));
    return SMALLEST + (this.limit - SMALLEST) * open ** 1.3;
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
    const [x, y, z] = this.axes.map((f, i) => f.at(time) + this.drift[i].value);
    return [x, y, Math.max(0.12, z)];
  }

  /** Mostly upright, and tipped the way the palm faces, so tilting the hand tilts the gas. */
  get axis(): Vec3 {
    return unit(add(UP, this.lean.map((f) => f.at(this.seen)) as never as Vec3, 0.55));
  }

  drop(): void {
    this.radius.set(0);
    this.holding = false;
    this.spent = true;
  }

  take(shadow: number, from: Vec3, time: number): void {
    const open = Math.min(1, Math.max(0.3, this.grip.at(this.seen)));
    this.spent = false;
    this.holding = true;
    this.radius.set(shadow);
    // The same grip that now holds this hole goes on holding exactly this much.
    this.limit = SMALLEST + (shadow - SMALLEST) / open ** 1.3;
    const at = this.at(time);
    this.drift.forEach((d, i) => {
      d.set(d.value + from[i] - at[i]);
    });
  }

  private restart(): void {
    for (const f of [...this.axes, ...this.lean, this.grip]) f.reset();
    for (const d of this.drift) d.set(0);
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
