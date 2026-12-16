/**
 * The One Euro filter (Casiez, Roussel and Vogel, 2012): steady when still, quick when moving.
 * It also knows the speed, so it can say where the hand will be a moment from now.
 */
export class OneEuro {
  private readonly calm: number;
  private readonly eager: number;
  private value: number | null = null;
  private speed = 0;
  private time = 0;

  /** `calm`: cut-off in hertz when still. `eager`: how much speed opens it up. */
  constructor(calm: number, eager: number) {
    this.calm = calm;
    this.eager = eager;
  }

  update(raw: number, time: number): number {
    if (this.value === null || time - this.time > 0.5) {
      this.value = raw;
      this.speed = 0;
      this.time = time;
      return raw;
    }
    const dt = Math.max(1e-3, time - this.time);
    const mix = (cutoff: number) => 1 - Math.exp(-2 * Math.PI * cutoff * dt);
    this.speed += ((raw - this.value) / dt - this.speed) * mix(1.5);
    this.value += (raw - this.value) * mix(this.calm + this.eager * Math.abs(this.speed));
    this.time = time;
    return this.value;
  }

  at(time: number): number {
    // Never look far ahead: a hand can turn round in a tenth of a second.
    const ahead = Math.min(0.06, Math.max(0, time - this.time));
    return (this.value ?? 0) + this.speed * ahead;
  }

  reset(): void {
    this.value = null;
  }
}

/** A value that follows its target like a weight on a spring, without overshooting. */
export class Spring {
  value: number;
  private velocity = 0;
  private readonly stiffness: number;

  constructor(value: number, stiffness: number) {
    this.value = value;
    this.stiffness = stiffness;
  }

  /** Put it somewhere, at rest. */
  set(value: number): void {
    this.value = value;
    this.velocity = 0;
  }

  advance(target: number, dt: number): number {
    // Exact solution of the critically damped spring, so any step length is stable.
    const w = this.stiffness;
    const gap = this.value - target;
    const pull = this.velocity + w * gap;
    const fade = Math.exp(-w * dt);
    this.value = target + (gap + pull * dt) * fade;
    this.velocity = (this.velocity - w * pull * dt) * fade;
    return this.value;
  }
}
