import { massOfShadow, type Vec3 } from "@pocket/spacetime";
import { Spring } from "./filter.ts";
import { type Carrier, LARGEST, SMALLEST } from "./holder.ts";

/** A black hole moved by mouse or finger, for when there is no camera or no hand in view. */
export class Floating implements Carrier {
  private readonly place: Spring[];
  private readonly radius = new Spring(0, 9);
  private target: Vec3;
  private wanted: number;
  readonly axis: Vec3 = [0.2, -0.93, -0.31];

  constructor(at: Vec3, shadow: number) {
    this.target = at;
    this.wanted = shadow;
    this.place = at.map((v) => new Spring(v, 12));
  }

  moveTo(at: Vec3): void {
    this.target = at;
  }

  grow(shadow: number): void {
    this.wanted = shadow;
  }

  resize(factor: number): void {
    this.wanted = Math.min(LARGEST * 1.3, Math.max(SMALLEST, this.wanted * factor));
  }

  advance(dt: number): void {
    this.place.forEach((s, i) => {
      s.advance(this.target[i], dt);
    });
    this.radius.advance(this.wanted, dt);
  }

  at(): Vec3 {
    const [x, y, z] = this.place.map((s) => s.value);
    return [x, y, z];
  }

  get shadow(): number {
    return Math.max(0, this.radius.value);
  }

  get mass(): number {
    return massOfShadow(this.shadow);
  }

  drop(): void {
    this.radius.set(0);
    this.wanted = 0;
  }

  take(shadow: number, from: Vec3): void {
    this.radius.set(shadow);
    this.wanted = shadow;
    this.place.forEach((s, i) => {
      s.set(from[i]);
    });
  }
}
